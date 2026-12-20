# 自定义上行 TopicHandler

厂商按 datas 风格自建私有 topic + 走自己的 Java 处理链路。机制:`TopicHandlerFactory`(`thinglinks-mqs/.../uplink/handler/factory`)启动时 Spring 自动发现所有 `TopicHandler` Bean,按各自 `topicPattern()` **Java 正则**完整匹配 topic(不是 MQTT 通配语义,`+` / `#` 在这里没有特殊含义),按 `order()` 升序**首个命中即路由**;无匹配走 `DefaultHandler`(它自己不声明正则)。内置 handler 都是 `^/([^/]+)/devices/([^/]+)/<后缀>$` 形式、`order` 都是默认 100。

## 接口契约

`com.mqttsnet.thinglinks.mqs.uplink.handler.TopicHandler`:
- `void handle(UplinkMessageEventSource source)` —— 业务逻辑。
- `String topicPattern()` —— 完整匹配(`Matcher.matches()`)的 topic 正则;默认返回 null,null/空表示不参与匹配(兜底用)。
- `int order()` —— 匹配优先级,**数值越小越先匹配**,默认 100;多个正则可能命中同一 topic 时用它定先后。

`UplinkMessageEventSource`(`thinglinks-mqs-entity`,`com.mqttsnet.thinglinks.entity.uplink.source`)getter:`getTopic()`、`getQos()`、`getPayloadBytes()`(byte[])、`getPayload()`(Base64)、`getPayloadHex()`、`getDeviceCacheVO()`(上行链路已透传)。经规则脚本转换后的消息源只有新 topic / payload,`payloadHex` 为空。

## 接入 3 步(不改工厂)

1. `implements TopicHandler`(或继承 `AbstractMessageHandler` 复用 `resolveDeviceCache` / TD 子表结构缓存等);
2. `topicPattern()` 返回 `^...$` 正则;
3. `@Service` 声明 Bean → 自动注册。

## 示例(私有 topic → 复用 datas 落库:TDengine + 影子)

```java
package com.mqttsnet.thinglinks.mqs.uplink.handler;

import java.nio.charset.StandardCharsets;
import java.util.HashMap; import java.util.List; import java.util.Map;
import com.alibaba.fastjson2.JSON; import com.alibaba.fastjson2.JSONObject;
import com.mqttsnet.thinglinks.cache.helper.LinkCacheDataHelper;
import com.mqttsnet.thinglinks.cache.vo.device.DeviceCacheVO;
import com.mqttsnet.thinglinks.entity.uplink.source.UplinkMessageEventSource;
import com.mqttsnet.thinglinks.mqs.service.DeviceDataProcessingService;
import com.mqttsnet.thinglinks.protocol.vo.param.TopoDeviceDataReportParam;
import lombok.RequiredArgsConstructor; import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

@Slf4j @Service @RequiredArgsConstructor
public class VendorReportHandlerExample implements TopicHandler {

    private final LinkCacheDataHelper linkCacheDataHelper;
    private final DeviceDataProcessingService deviceDataProcessingService;

    @Override public String topicPattern() { return "^/vendorx/devices/[^/]+/report$"; }

    @Override public void handle(UplinkMessageEventSource source) {
        String topic = source.getTopic();
        String raw = new String(source.getPayloadBytes(), StandardCharsets.UTF_8);
        String[] seg = topic.split("/");
        String deviceId = seg.length > 3 ? seg[3] : null;
        DeviceCacheVO device = source.getDeviceCacheVO() != null
            ? source.getDeviceCacheVO()
            : linkCacheDataHelper.getDeviceCacheVO(deviceId).orElse(null);
        if (device == null) { log.warn("设备未命中缓存,跳过 {}", deviceId); return; }
        JSONObject body;
        try {
            body = JSON.parseObject(raw);
        } catch (Exception e) {
            log.warn("报文不是 JSON,跳过 deviceId={} err={}", deviceId, e.getMessage()); // 坏报文:记日志后丢弃
            return;
        }
        Map<String, Object> data = new HashMap<>();
        data.put("battery", body.getInteger("b"));
        data.put("brightness", body.getInteger("bri"));
        data.values().removeIf(v -> v == null);
        String std = JSON.toJSONString(Map.of("devices", List.of(Map.of(
            "deviceId", device.getDeviceIdentification(),
            "services", List.of(Map.of(
                "serviceCode", "default_attributes_controls",
                "data", data, "eventTime", System.currentTimeMillis()))))));
        TopoDeviceDataReportParam param = JSON.parseObject(std, TopoDeviceDataReportParam.class);
        // 写库失败会抛 IllegalStateException:不要吞,外抛后该条记录进 <topic>.DLT(与 DeviceDatasHandler 一致)
        deviceDataProcessingService.processDeviceDataReport(param);
    }
}
```

## 要点

- `topicPattern()` 用 `^...$` 且尽量**互不重叠**(按 `order()` 升序首个命中即路由;启动日志 `[TopicHandlerFactory] registered N topic handler(s)`);
- 异常分两类处理(与 `DeviceDatasHandler` 一致):**报文 / 设备问题**(格式不对、设备不在缓存、解密后为空)记 warn 后 `return`;**落库失败**(`processDeviceDataReport` 抛出)要**外抛** —— 流水线判 FAILED,`AbstractProtocolKafkaInboundConsumer` 把这条记录直接投到 `<源 topic>.DLT` 后照常提交位点(只有 DLT 也写不进去时才整批退回容器重试);吞掉异常则既不进 DLT 也不报错,数据静默丢失;
- 落库可复用 `processDeviceDataReport`(白嫖 TDengine + 影子,前提:该版本已发布、服务已启用),或走完全自定义存储。待合入的 `cloud-security-batch` 分支起签名改为 `processDeviceDataReport(reporter, param)`,`reporter` 传 topic 对应的设备缓存,载荷里不属于它(自身或其子设备)的条目会被丢弃。
- 平台信封参考 `DeviceDatasHandler`:先 `protocolMessageAdapter.validateProtocolData`,再 `decryptMessage` 解密后解析,校验规则见 `protocol-envelope.md`。

## 与规则脚本的关系

上行先过规则脚本前置转换(只对 MQTT / WebSocket 渠道);**未命中转换则原样透传**到此按原 topic 正则匹配 → 老用户自定义 handler 零改动继续可用。**同一 topic 勿同时配「规则脚本 + 自定义 handler」**(转换会改写 topic 致 handler 不命中,二选一)。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)与开源版 `thinglinks`(`feature/202612_v1.5`)mqs 代码一致。

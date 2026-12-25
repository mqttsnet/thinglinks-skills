# 上行链路、TopicHandler 与扩展点

> 官网:[设备消息链路](https://thinglinks.mqttsnet.com/develop/business/iot/device-message.md)、[Topic 列表](https://thinglinks.mqttsnet.com/develop/mqtt/topics.md)、[自定义 Topic](https://thinglinks.mqttsnet.com/develop/mqtt/custom-topic.md)、[Kafka 主题](https://thinglinks.mqttsnet.com/develop/reference/kafka-topic.md)。本篇只写官网没有的代码细节。

bus 代码在 `thinglinks-mqs/thinglinks-mqs-biz-bus`,SPI 在 `thinglinks-mqs-entity`(`com.mqttsnet.thinglinks.bus.{adapter,stage,hook,route}`)。运行时是**新 bus 桥接到老 `DevicePublishProcessor`**。

## 类链路

```
*KafkaInboundConsumer → BusPipelineDispatcher.dispatch
 → 边缘适配器 canonicalize(mqs/bus/protocol,{Mqtt|Tcp|Ws}{…}EdgeAdapter,@TopicRoute)
 → DeviceCacheEnricher(PRE,100;只读缓存,miss 只 warn)
 → DeviceBizDispatchStage(CORE,200;bus↔biz 唯一桥)
 → DeviceEventDispatcher(beforeDispatch:连接状态 HLC CAS → 落 device_action(排除 PUBLISH)
      → 第一个 supports() 的 DeviceEventProcessor → afterDispatch)
 → DevicePublishProcessor → InboundScriptTransformer.resolveEventSource → TopicHandlerFactory → handler
   (商业版 handler 第一步:UplinkMessageVerifier.open 确认发送方 → 验签 → 解密)
 → POST(异步):DeviceEventRelayStage(100)发 RAW 设备事件
```

- `DeviceEventProcessor` 只有 `DevicePublishProcessor`、`DevicePingProcessor`,CONNECT / CLOSE 等只走钩子和落库。心跳动作商业版每 10 分钟记一条,开源版每次都记。
- 商业版的 MQTT 分两个消费者,消费组相同:`MqttKafkaInboundConsumer` 只管设备数据(线程池 `mqsMqttExecutor`,128 个线程),`MqttStatusKafkaInboundConsumer` 管上下线、订阅和心跳(`mqsMqttStatusExecutor`,32 个线程),大量重连不会拖慢数据。不要另起消费组,否则会从头消费历史消息。
- 商业版更新在线状态失败会存进 Redis,每 10 秒重试(`DeviceConnectStatusSyncer`);没有 clientId 的发布事件是平台自己经 `/pub` 发的,由 `PlatformPublishInterceptor` 丢掉。
- `bus/inbound/kafka/audit/*AuditConsumer` 只打日志,商业版的 BifroMQ 4.x 插件不再产生这几类消息;商业版另有 `bus/inbound/kafka/broker/`,处理命令回执、连接诊断、运行指标。
- 路由没注册看日志 `[bus.route.miss]`。TCP 只有 mqs 消费侧。

## 失败语义与两个坑

- `AbstractProtocolKafkaInboundConsumer` 整批并行处理。失败记录直投 `.DLT` 后整批照常提交;只有 DLT 写不进去才抛 `BatchListenerFailedException`,从失败记录起重放;整批等待超时(`BATCH_AWAIT_TIMEOUT_MS`)也整批重试。所以同分区可能乱序,CORE 写入要幂等。
- `thinglinks.mqs.bridge.enabled=false`(`MqsBridgeProperties`,默认 true)会让 RAW **和** THING_MODEL 事件都不发,场景联动也一起停,不只是数据桥接。
- ⚠️ **DISTED 丢消息(开源版 1.5.0)**:BifroMQ 3.3.5 一次分发带多条消息时,事件采集插件只有一条进 Kafka,其余静默丢失。「高并发下偶发丢数据、mqs 无报错」先想这条,见 [`bifromq-plugin` 的 event-collector](../../../bifromq-plugin/references/v3/event-collector.md)。
- **重复上行(商业版)**:插件每条消息单独一条记录,`InboundDuplicateFilter` 按 traceId 去重 10 分钟,处理成功才登记,日志 `[bus.kafka.consume] 跳过重复消息`。设备没收到确认、重连后重发的 traceId 不同,仍会存两条。

## TopicHandler

`TopicHandlerFactory` 自动收集 Bean,按 `order()`(默认 100,小者先)取第一个 `topicPattern()` **Java 正则全匹配**的(`+` / `#` 没有通配含义;null / 空不参与),无匹配走 `DefaultHandler`(只告警)。内置正则形如 `^/([^/]+)/devices/([^/]+)/…$`:

| topic 后缀 | handler |
| --- | --- |
| `datas` | `DeviceDatasHandler` |
| `commandResponse` | `CommandResponseHandler` |
| `topo/{add,update,delete,query,secretKey,timeSyncRequest}` | 子设备增删改查、SecretKey、TimeSync |
| `topo/ota{Pull,Report,ReadResponse,CommandResponse}` | OTA 各 handler |
| `model/query`、`chatgpt/request` | `ModelQueryHandler`、`ChatgptRequestHandler` |

- `UplinkMessageEventSource`(`thinglinks-mqs-entity`):`getTopic` / `getQos` / `getPayloadBytes` / `getPayload`(Base64)/ `getDeviceCacheVO`(发送方)。商业版没有 `getPayloadHex`;开源版 1.5.0 有,经脚本转换后为空。
- **异常分两类**(照 `DeviceDatasHandler`):报文 / 设备问题记录后 `return`;落库失败要**外抛**,记录才进 DLT,吞掉就静默丢数据。
- 复用落库:组 `TopoDeviceDataReportParam` 调 `DeviceDataProcessingService.processDeviceDataReport`(见 [device-data.md](device-data.md))。商业版要传 `reporter`(上报设备的缓存),不属于它的条目会被丢弃。
- **同一 topic 不要既配规则脚本又写 handler**:转换会改写 topic,handler 不命中。脚本未命中则原样透传(见 [rule-script.md](rule-script.md))。

### 商业版 handler 的写法

- 第一步 `uplinkMessageVerifier.open(source, 场景名)`,从 `UplinkRequest` 取设备和解密后的 `dataBody`,用 `reply(request, 响应后缀, body)` 应答。发送方以连接身份为准,topic 里只能是它自己或它的子设备。
- 不通过就丢弃,不进 DLT:日志 `[uplink] rejected … reason=`,设备动作里记一条失败的 PUBLISH(同设备同原因 60 秒一条),原因见 `UplinkRejectReason`。
- 产品 `securityPolicy`(`ProtocolSecurityPolicy`):0 兼容;1 加密方式要与设备一致并带签名;2 签名还要是 v2,下行也随之用 v2。报文头声明 `signVersion=2` 的一律按 v2 校验,时间偏差不超过 5 分钟。
- `/datas`:属性值不合法只丢这个属性(`PROPERTY_INVALID`);写入了子设备的数据就刷新它的心跳和在线状态(`SubDevicePresenceRefresher`,每台一分钟最多一次)。
- `chatgpt/request` 配了 `thinglinks.openai.apiKey` 才启用。

## 扩展点补充

官网有扩展点选型表和示例。

- 非 PUBLISH 的新动作类型用 `DeviceEventProcessor`(`event/processor/`,一个 actionType 一个,不改 dispatcher)。
- 富化只读缓存(`DeviceEventEnricher`);POST 线程池是 CallerRunsPolicy,Stage 里别做重活(照 `DeviceEventRelayStage` 只提交构建器)。
- 入库后的处理照 `DataReportDeviceEventPostProcessor`(`mqs/bridge/outbound`)。
- 改这些要跨仓同步:
  - `DeviceActionTypeEnum`(商业版在 `thinglinks-common` `common.enums`)→ BifroMQ 插件的事件类型(开源版 `EventTypeEnum`,商业版 `event/PlatformEventCollector`)、字典 SQL、rule 规则 JSON、`thinglinks-mqs/README.md` 第 7 节;
  - `BridgeMessageEnvelope` 字段 → `DeviceEventRelayStage.toEnvelope`(RAW)/ `DataReportDeviceEventPostProcessor`(THING_MODEL)/ rule 端 `BridgeRuleMatcher`、`RuleTriggerEventConsumer`。

---

> 📌 **最后核对**:2026-12-25,商业版 `e791790da`(1.0.9)与开源版 `fa656ad7`(1.5.0);DISTED 一条沿用 2026-12-24 的核对;官网比对 2026-12-22。

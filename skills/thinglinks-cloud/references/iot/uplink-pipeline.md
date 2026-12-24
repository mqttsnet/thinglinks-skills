# 上行链路、TopicHandler 与扩展点

> 官网:[设备消息链路](https://thinglinks.mqttsnet.com/develop/business/iot/device-message.md)、[Topic 列表](https://thinglinks.mqttsnet.com/develop/mqtt/topics.md)、[自定义 Topic](https://thinglinks.mqttsnet.com/develop/mqtt/custom-topic.md)、[Kafka 主题](https://thinglinks.mqttsnet.com/develop/reference/kafka-topic.md)。本篇只写官网没有的代码细节。

bus 代码在 `thinglinks-mqs/thinglinks-mqs-biz-bus`,SPI 在 `thinglinks-mqs-entity`(`com.mqttsnet.thinglinks.bus.{adapter,stage,hook,route}`)。运行时是**新 bus 桥接到老 `DevicePublishProcessor`**。

## 类链路

```
*KafkaInboundConsumer → BusPipelineDispatcher.dispatch
 → 边缘适配器 canonicalize(mqs/bus/protocol,{Mqtt|Tcp|Ws}{…}EdgeAdapter,@TopicRoute)
 → DeviceCacheEnricher(PRE,100;只读缓存,miss 只 warn)
 → DeviceBizDispatchStage(CORE,200;bus↔biz 唯一桥,PUBLISH 计上行)
 → DeviceEventDispatcher(beforeDispatch:连接状态 HLC CAS → 落 device_action(只排除 PUBLISH)
      → 第一个 supports() 的 DeviceEventProcessor → afterDispatch)
 → DevicePublishProcessor → InboundScriptTransformer.resolveEventSource → TopicHandlerFactory → handler
 → POST(异步):DeviceEventRelayStage(100)发 RAW 设备事件;DistributionResultStage(300)只计 DISPATCH_ERROR
```

- `DeviceEventProcessor` 现有只有 `DevicePublishProcessor`、`DevicePingProcessor`,CONNECT / CLOSE 等只走钩子和落库。
- 会话开始 / 结束、未授权客户端由 `bus/inbound/kafka/audit/*AuditConsumer` 只打日志,不进管道;商业版的 BifroMQ 4.x 插件不再产生这三类消息。
- 商业版另有 `bus/inbound/kafka/broker/`:`CommandReceiptConsumer`(命令回执)、`ConnectionDiagnosticConsumer`(连接诊断)、`MqttMetricsConsumer`(运行指标)。
- 路由没注册看日志 `[bus.route.miss]`。TCP 只有 mqs 消费侧。
- `BridgeRelayStage`、`AlarmRealtimeRelayStage`、`MetricStage` 已删除;告警是场景联动动作,指标走 Micrometer(`BusConstants.Metric`)。

## 失败语义与两个坑

- `AbstractProtocolKafkaInboundConsumer` 整批并行处理。失败记录直投 `.DLT` 后整批照常提交;只有 DLT 写不进去才抛 `BatchListenerFailedException`,从失败记录起重放;整批等待超时(`BATCH_AWAIT_TIMEOUT_MS`)也整批重试。所以同分区可能乱序,CORE 写入要幂等。
- `thinglinks.mqs.bridge.enabled=false`(`MqsBridgeProperties`,默认 true)会让 RAW **和** THING_MODEL 事件都不发,场景联动也一起停,不只是数据桥接。
- ⚠️ **DISTED 丢消息(开源版 1.5.0)**:BifroMQ 3.3.5 一次分发带多条消息时,事件采集插件只有一条进 Kafka,其余静默丢失。「高并发下偶发丢数据、mqs 无报错」先想这条,见 [`bifromq-plugin` 的 event-collector](../../../bifromq-plugin/references/v3/event-collector.md)。
- **重复上行(商业版)**:插件每条消息单独一条记录,`InboundDuplicateFilter` 按 traceId 去重,日志 `[bus.kafka.consume] 跳过重复消息`。设备没收到确认、重连后重发的 traceId 不同,仍会存两条。

## TopicHandler

`TopicHandlerFactory`(`thinglinks-mqs/.../uplink/handler/factory`)自动收集 Bean,按 `order()`(默认 100,小者先)取第一个 `topicPattern()` **Java 正则全匹配**的(`+` / `#` 没有通配含义;null / 空不参与),无匹配走 `DefaultHandler`(只告警)。内置正则形如 `^/([^/]+)/devices/([^/]+)/…$`:

| topic 后缀 | handler |
| --- | --- |
| `datas` | `DeviceDatasHandler` |
| `commandResponse` | `CommandResponseHandler` |
| `topo/{add,update,delete,query,secretKey,timeSyncRequest}` | 子设备增删改查、SecretKey、TimeSync |
| `topo/ota{Pull,Report,ReadResponse,CommandResponse}` | OTA 各 handler |
| `model/query`、`chatgpt/request` | `ModelQueryHandler`、`ChatgptRequestHandler` |

- `UplinkMessageEventSource`(`thinglinks-mqs-entity`,`entity.uplink.source`):`getTopic` / `getQos` / `getPayloadBytes` / `getPayload`(Base64)/ `getPayloadHex` / `getDeviceCacheVO`。经脚本转换后只有新 topic / payload,`payloadHex` 为空;商业版的 MQTT 上行也没有 `payloadHex`。
- 取设备优先 `source.getDeviceCacheVO()`;`AbstractMessageHandler.resolveDeviceCache` 已封装回退。
- **异常分两类**(照 `DeviceDatasHandler`):报文 / 设备问题记 warn 后 `return`;落库失败要**外抛**,记录才进 DLT,吞掉就静默丢数据。
- 复用落库:组 `TopoDeviceDataReportParam` 调 `DeviceDataProcessingService.processDeviceDataReport`(见 [device-data.md](device-data.md)),参数以所在仓源码为准;带 `reporter` 的签名要传 topic 对应的设备缓存,不属于它的条目会被丢弃。
- **同一 topic 不要既配规则脚本又写 handler**:转换会改写 topic,handler 不命中。脚本未命中则原样透传(脚本绑定见 `rule-script.md`)。

## 扩展点补充

官网有扩展点选型表和示例。另外注意:

- 非 PUBLISH 的新动作类型用 `DeviceEventProcessor`(`event/processor/`,一个 actionType 一个,不改 dispatcher)。
- 只读缓存做富化(`DeviceEventEnricher`);POST 线程池是 CallerRunsPolicy,Stage 里别做重活(照 `DeviceEventRelayStage` 只提交构建器)。
- 后置处理器默认实现 `DataReportDeviceEventPostProcessor`(`mqs/event/report`),异常日志 `[DataReportPostProcessor] … failed (non-blocking)`。
- 改这些要跨仓同步:
  - `DeviceActionTypeEnum` → BifroMQ 插件的事件类型(开源版 `EventTypeEnum`,商业版 `event/PlatformEventCollector`)、字典 SQL、rule 规则 JSON、mqs README 第 7 节;
  - `BridgeMessageEnvelope` 字段 → `DeviceEventRelayStage.toEnvelope`(RAW)/ `DataReportDeviceEventPostProcessor`(THING_MODEL)/ rule 端 `BridgeRuleMatcher`、`RuleTriggerEventConsumer`。

更多见 `thinglinks-mqs/README.md`。

---

> 📌 **最后核对**:2026-12-24(DISTED、去重、落库入口、broker 消费者),其余代码核对 2026-12-19;官网比对 2026-12-22。

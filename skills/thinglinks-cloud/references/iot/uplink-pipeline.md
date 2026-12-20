# 上行链路(bus 管道)

新老两套并存,**运行时 = 新 bus 桥接到老 DevicePublishProcessor**。bus 代码在 `thinglinks-mqs/thinglinks-mqs-biz-bus`,SPI 接口在 `thinglinks-mqs-entity`(`com.mqttsnet.thinglinks.bus.*`)。

## 全链路(MQTT/WS)

```
设备 PUBLISH
 → broker(BifroMQ;插件开启 ACL 时做发布鉴权)
 → 事件采集插件把分发完成事件 DISTED 写进 Kafka `mqtt.distribution.completed.topic`(body 带完整 PUBLISH 报文);WebSocket 上行由 `thinglinks-broker` 的 WS 端点直接投 `KafkaTopicConstant.WEBSOCKET_DISTRIBUTION_COMPLETED`
 → *KafkaInboundConsumer                   (mqs,@KafkaListener;适配器按 @TopicRoute 选)
 → BusPipelineDispatcher.dispatch(sourceTopic, rawSource)   PRE → CORE →(异步)POST
 → 边缘适配器 canonicalize                 (MqttDeviceDataEdgeAdapter → DeviceProtocolEvent)
 → PRE:DeviceCacheEnricher(order 100)    只读缓存富化 deviceCache / 租户并切库,miss 只 warn
 → DeviceBizDispatchStage (CORE,order 200)
 → DeviceEventDispatcher.dispatch          (beforeDispatch 钩子:连接状态 HLC CAS → 落 device_action(只排除 PUBLISH,PING 也落)→ 按 actionType 选唯一 DeviceEventProcessor → afterDispatch 钩子)
 → DevicePublishProcessor.process
      ├─ InboundScriptTransformer.resolveEventSource   ← 规则脚本前置转换(未命中=原样透传)
      └─ TopicHandlerFactory.findMatchingHandler(topic) → handler.handle(source)
 → DeviceDatasHandler → DeviceDataProcessingService → 时序库批量写(影子即最新值)→ 成功后 THING_MODEL 设备事件(`DataReportDeviceEventPostProcessor`)
 → POST(异步):DeviceEventRelayStage → RAW 设备事件 → Kafka thinglinks-device-event(桥接 / 场景联动)
```

**失败语义**(`AbstractProtocolKafkaInboundConsumer`):整批记录并行交线程池处理;PRE / CORE 抛异常 → 流水线 FAILED、**不触发 POST**,这条记录**直接投 `<source-topic>.DLT`**,投成功就算消化,整批照常提交位点;只有 DLT 也写不进去时才抛 `BatchListenerFailedException` 让容器重试(从失败记录起重放)。所以同分区可能乱序、DLT 故障时批次后缀会重放,CORE 写入要幂等;整批等待超时(`BATCH_AWAIT_TIMEOUT_MS`)也会整批退回重试。

**两个容易忽略的开关 / 缺陷**:
- `thinglinks.mqs.bridge.enabled`(`MqsBridgeProperties`,默认 `true`)关掉后,RAW **和** THING_MODEL 设备事件都不再发出 —— 依赖 `thinglinks-device-event` 的场景联动也一起停,不只是数据桥接(见 `data-bridge.md`)。
- **DISTED 丢消息(待合入)**:BifroMQ 一次分发带多条消息时,当前事件采集插件并发写同一个 Map,同一批只剩一条进 Kafka,其余上行静默丢失;修复在 `bifromq-plugin-pro` `hotfix/2026.12-bifromq-auth-disted` / 开源 `fix/bifromq-auth-disted`(按消息逐条上报),见 `bifromq-plugin` skill。高并发下「上行偶发丢数据、mqs 无报错」先想到这一条。

## 三相阶段(StagePhaseEnum)

| Phase | 语义 | 失败 |
| --- | --- | --- |
| PRE | 同步串行(富化 `DeviceEventEnricher` + 准入 `DeviceEventInterceptor`) | 失败**终止**主链路 |
| CORE | 同步串行(主链路必跑) | 失败**终止** |
| POST | 异步并发(旁路投递) | best-effort,不阻断 |

`DeviceEventStageRegistry` 启动时自动扫描所有 `DeviceEventStage` Bean,按 phase 分组、order 升序。准入用 `DeviceEventInterceptor`(`bus/hook`):`beforeCanonicalize` / `afterCanonicalize`,抛 `DeviceEventDropException` 终止。

## 现有 Stage(实测,两版一致)

| Stage | Phase | Order | 作用 |
| --- | --- | --- | --- |
| `DeviceCacheEnricher`(`DeviceEventEnricher`,非 Stage) | PRE | 100 | 只读缓存富化 appId/deviceId/productId/tenantId 进 event + ctx,切库;不做 DB 回源 |
| `DeviceBizDispatchStage` | CORE | 200 | **bus↔biz 唯一桥**:装配 `CommonDeviceEvent` 委派 `DeviceEventDispatcher`;PUBLISH 计上行 |
| `DeviceEventRelayStage` | POST | 100 | RAW 设备事件 → `BridgeOutboundPublisher` → Kafka `thinglinks-device-event`;`thinglinks.mqs.bridge.enabled=false` 时 `supports()` 直接短路 |
| `DistributionResultStage` | POST | 300 | 只处理 DISPATCH_ERROR(下行投设备失败)计数;DISTED 不在这里,它按 PUBLISH 主数据走 `MqttDeviceDataEdgeAdapter` |

MQTT 消费者组 `MqttKafkaInboundConsumer` 订阅连接 / 断开 / 踢下线 / 订阅确认 / 分发错误 / 分发完成 / PING 这些 BifroMQ 事件 topic。会话开始 / 结束、未授权客户端另由 `bus/inbound/kafka/audit/*AuditConsumer`(独立消费组)只打审计日志,失败也照常提交位点,不进管道。

> 旧的 `BridgeRelayStage`(RocketMQ)、`AlarmRealtimeRelayStage`、`MetricStage` 已删除;告警是场景联动的动作(见 `scene-linkage.md`),指标走 Micrometer(`BusConstants.Metric`)。

## 协议边缘适配器(ProtocolEdgeAdapter)

`AbstractProtocolEdgeAdapter`(entity)/ `AbstractKafkaEdgeAdapter`(bus,Kafka 消费端)。实现(`mqs/bus/protocol`):MQTT `DeviceData` / `Lifecycle` / `ControlAck` / `Distribution`,TCP 同四类,WS `DeviceData` / `Lifecycle` / `Distribution`(类名 `{Mqtt|Tcp|Ws}{…}EdgeAdapter`)。`@TopicRoute` 决定 Kafka topic → 适配器路由;路由未注册时看 `[bus.route.miss]`。TCP 只有 mqs 消费侧,接入端尚未在本仓落地。

## 绑定变量组装(ScriptBindingAssembler)

`assemble(deviceVO, productVO, productModel, topic, body, bodyHex, ...)` → 注入 originTopic/originBody/originBodyHex/clientId/deviceIdentification/productIdentification + device.* + product.* + productModel + config.*;`log`(ScriptLogCollector)由 rule 注入。运行时脚本**只在设备有绑定版本时命中**(桶按 `渠道 + 产品 + boundProductVersionNo`);`productModel` 按绑定版本解析(空才回退 `previousFullVersionNo ?: activeVersionNo`)→ `LinkCacheDataHelper.resolveProductModelByVersionNo`。

> 阶段顺序/类名随版本演进 —— 改链路前核对 `com.mqttsnet.thinglinks.bus.*` / `mqs.bus.*` 与 `thinglinks-mqs/README.md` 第 2、4、9 节。扩展见 `extension-points.md`。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)与开源版 `thinglinks`(`feature/202612_v1.5`)mqs 代码一致;DISTED 缺陷对照 `bifromq-plugin-pro` `hotfix/2026.12-bifromq-auth-disted`(`21963af`,待合入)。

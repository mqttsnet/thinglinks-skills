# 数据桥接(出站 Sink · 入站订阅源 · 执行轨迹)

> 官网:[桥接规则](https://thinglinks.mqttsnet.com/guide/bridge-rule.md)、[数据源管理](https://thinglinks.mqttsnet.com/guide/data-source.md)、[订阅源](https://thinglinks.mqttsnet.com/guide/subscription.md)、[实现与连接器扩展](https://thinglinks.mqttsnet.com/develop/business/iot/data-bridge.md)。本篇只写官网没有的代码细节。

代码在 `thinglinks-rule`,连接器在 util,见 [starters-catalog](../../../thinglinks-util/references/starters-catalog.md) 的 databridge SPI。

## 代码分工

| 位置 | 类 |
| --- | --- |
| rule-biz `bridge/` | `BridgeRuleMatcher` / `BridgeMatchStrategyChain` / `SinkDispatcher` / `BridgeTraceBuilder` |
| rule-biz-bridge | `BridgeDeviceEventConsumer`、`SubscriptionSourceLifecycleManager` |
| mqs | 出站 `BridgeOutboundPublisher`(池 `mqsBridgeOutboundExecutor`,DiscardOldest,at-most-once);入站 `BridgeIngressKafkaConsumer` |

- 开关:mqs `thinglinks.mqs.bridge.enabled`(可热改;关了场景联动也停,入站回灌直接 ACK 丢弃);rule `thinglinks.rule.bridge.enabled`(改了要重启);util `thinglinks.databridge.enabled`。
- `source_type` 按 util `ConnectorType.valueOf` 校验;entity 里的 `BridgeSourceTypeEnum` 是旧清单,不参与校验。

## 配置表与缓存

- `rule_data_source`:`direction` 10 出站 / 20 入站 / 30 双向;`connection_json` + `credential_json` 加密(`EncryptTypeHandler`);接口返回时凭证要脱敏(商业版 1.0.9 见 `DataSourceSecrets`)。
- `rule_data_bridge`:`match_config_json` 明文、`action_config_json` 加密。规则值 → 数据源默认 → qos 1、限流 0、重试 3、退避 1000(`BridgeRetryPolicyResolver`)。入站字段 `subscriptionSourceIds` / `messageFilter` 没有运行期读取方。
- `rule_subscription_source`:`last_consume_offset` 每分钟最多回写一次,只作观测。
- 规则缓存:Redis hash `rule:{tenantId}:data_bridge_rule:id:obj:{appId}:{direction}`,field = `rule_code`,**没有 TTL**,只靠 `BridgeRuleChangedEventListener` 整桶重建。改了 `app_id` 旧桶不重建,删桶后回源。
- 新建一律禁用。订阅源修改后强制禁用,数据源和桥接规则修改不重置启用(controller 接口描述写「自动重置」,以代码为准)。

## 匹配与投递

匹配链顺序 `BridgeMatchOrder` 100→600;`match_config_json` 为空 = 全放行,解析失败 = 不命中并打 error。

| 策略 | 代码事实 |
| --- | --- |
| `TopicMatchStrategy` | 没有 topic 的生命周期事件直接放行 |
| `DeviceFilterStrategy` | `deviceIdentifications` 含 `all` / `*` = 不限设备(开发分支;开源版 1.4.0 / 商业版 1.0.8 一条都匹配不上,清空该项)。`tagsAny` / `groupIds` 未实现,配了即 MISS |
| `PayloadFilterStrategy` | 只实现 `SPEL`(`SimpleEvaluationContext`);`JSON_PATH` / `GROOVY` 配了即 MISS |
| `TimeWindowStrategy` | 「最近 60 秒内有触发点」 |

- 限流:开发分支用 `TokenBucket`(容量 = QPS,新建即满),本地缓存 key `tenantId:ruleId`,按 JVM 计;QPS 变化时取用处重建,数据源默认值改完下一条生效。开源版 1.4.0 / 商业版 1.0.8 用 Guava `RateLimiter`,重建后同时到达的数据大多被丢,限流建议填 0。
- 重试在 `ruleDefaultExecutor` 线程上同步 sleep;整批超过 45s 会回到 Kafka 重投,已发出的再发一次。轨迹唯一键只防重复落库,不防重复发送。
- `qos`、`timeout_ms` 只解析,不传给 Sink。
- 出站连接按 `tenantId-dsId` 缓存(空闲 30 分钟淘汰),删数据源时却按 `data_source_code` 关连接,两边 key 不一致。
- 转换脚本在 `action_config_json.transformScript`:`{"type":"GROOVY","scriptId":…,"failurePolicy":"DROP|FORWARD"}`(缺省 DROP)。**控制台没有这块表单**,只能直接写 JSON。返回值经 `String.valueOf` 成为 body;按 ID 读库,不看脚本启停;商业版受类型白名单约束,见 [rule-script.md](rule-script.md)「执行位置与沙箱」。

开发分支另修了两项:「数据形态」下拉字典 `BRIDGE_PAYLOAD_KIND` 进了 1.0.9 / 1.5.0 数据脚本;锁定 okio-jvm 版本(之前 HTTP 转发和文件存储请求会 `NoSuchMethodError`)。

## 入站

`KafkaSource` / `MqttSource` / `HttpSource` → `handleSourceMessage`(`mapping_json` 只映射 body 顶层,必须出 `tenantId`,网关的 `TenantId` 头只用来查订阅源)→ Kafka `thinglinks-bridge-ingress`(broker 确认后才推进外部位点)→ mqs 按 `target_handler` 分流。官网写明控制台配不通 Kafka / MQTT 源。

| `target_handler` | 去向 |
| --- | --- |
| `MQTT_FORWARD`(缺省) | 当设备 PUBLISH 调 `DevicePublishProcessor.process`;缺 topic 只 warn 跳过;不产生 RAW 事件 |
| `RAW_INSERT` | link `saveDeviceAction`(`action_type=BRIDGE_INBOUND`,message 截 4000 字) |
| `RULE_TRIGGER` | rule `triggerRulePolicy`;需顶层 `triggerRuleIdentification` 或 `triggerRuleId`;失败不重投 |

- **HTTP 入站验签**:数据源必须在 `credential_json` 配 `secretKey`,平台据此校验 `X-Signature = hex(HMAC_SHA256(X-Timestamp + body))`,±5 分钟。
- 启停经 Redis 频道 `bridge:subscription:changed` 广播。开源版 1.5.0 每个 rule 节点各起一份,MQTT 源默认 clientId = 固定前缀 + sourceCode,多副本会互踢;商业版见下一条。
- 重启后的恢复:商业版 1.0.9 由 `SubscriptionSourceLifecycleManager` 定时对账,逐个企业恢复,并用租约(`SubscriptionLease`)保证同一订阅源只由一个实例订阅;开源版 1.5.0 只恢复 `thinglinks.bridge.bootstrap.tenant-ids`(默认 `1`)里的企业。

## 轨迹与清理

- 表 `rule_bridge_execution_trace` / `_step`;只有命中规则的事件(及测试发送、死信重放)有轨迹,`matchesEnvelopeWithTrace` 无调用方。异步池 `ruleBridgeLogExecutor`(DiscardOldest)。
- `GET /detail/{traceId}?ruleId=`(同一 traceId 命中多规则时带 ruleId);`POST /replay/{traceId}` 只收状态 `03`,重放记录的触发来源记成 `DEVICE_DATA`。测试发送 `POST /dataBridge/testSink/{id}`。MCP `get_data_bridge_traces`。
- 清理任务 `bridgeTraceCleanupJobHandler` 见官网桥接日志页。数据源健康检查只有内部接口 `/inner/ruleOpen/runBridgeHealthCheck`,**没有 JobHandler**。

## 官网排查表之外

| 现象 | 先看 |
| --- | --- |
| 「未知的 sourceType」「未注册 Sink 实现」 | 类型名或驱动依赖 |
| HTTP 入站「订阅源回调未注册」 | 未启用、非 HTTP 数据源、本节点没拉起,或 handler 内部抛错:日志 `[SubscriptionSourceLifecycle] forward failed` / `[HttpSource] handler threw` |
| 入站没落库 | mqs `[BridgeIngressConsumer]`、`thinglinks-bridge-ingress.DLT` |
| `thinglinks-device-event.DLT` | 只收缺 `tenantId` 或匹配阶段异常;投递失败只留在轨迹里 |

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19,官网比对 2026-12-22;设备「全部」、`TokenBucket`、字典脚本当日对照两版开发分支(`aa55f55ab`、`31d305fb2`、`d7214b7f1`)。`thinglinks-rule/README.md` 第 3 节的「查 trace 看 MISS 原因」「订阅源支持 RocketMQ 等」「表名 `data_bridge_rule`」与代码不符。

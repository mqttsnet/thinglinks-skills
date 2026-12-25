# 数据桥接(出站 Sink · 入站订阅源 · 执行轨迹)

> 官网:[桥接规则](https://thinglinks.mqttsnet.com/guide/bridge-rule.md)、[数据源管理](https://thinglinks.mqttsnet.com/guide/data-source.md)、[订阅源](https://thinglinks.mqttsnet.com/guide/subscription.md)、[实现与连接器扩展](https://thinglinks.mqttsnet.com/develop/business/iot/data-bridge.md)。本篇只写官网没有的代码细节。

代码在 `thinglinks-rule`,连接器在 util,见 [starters-catalog](../../../thinglinks-util/references/starters-catalog.md) 的 databridge SPI。商业版 1.0.9 重写了投递、重试和订阅源;开源版 1.5.0 是旧实现,差异在[文末](#开源版-150-的差异)。没标版本的两版一致。

## 代码分工

| 位置 | 类 |
| --- | --- |
| rule-biz `bridge/` | `BridgeRuleMatcher` / `BridgeMatchStrategyChain` / `SinkDispatcher` / `BridgeRetryQueue` / `BridgeScriptTransformer` / `DataSourceProbe` / `BridgeTraceBuilder` |
| rule-biz-bridge | `BridgeDeviceEventConsumer`、`BridgeRetryWorker`、`SubscriptionSourceLifecycleManager`、`SubscriptionMessageForwarder` |
| mqs | 出站 `BridgeOutboundPublisher`(池 `mqsBridgeOutboundExecutor`,DiscardOldest,at-most-once);入站 `BridgeIngressKafkaConsumer` |

- 开关:mqs `thinglinks.mqs.bridge.enabled`(可热改;关了场景联动也停,入站回灌直接 ACK 丢弃);rule `thinglinks.rule.bridge.enabled`(改了要重启);util `thinglinks.databridge.enabled`。
- `source_type` 按 util `ConnectorType.valueOf` 校验,entity 的 `BridgeSourceTypeEnum` 是旧清单,不参与。

## 配置表与缓存

- `rule_data_source`:`direction` 10 出站 / 20 入站 / 30 双向;`connection_json` + `credential_json` 加密(`EncryptTypeHandler`)。商业版列表不返回连接参数和凭证,详情以 `******` 代替(`DataSourceSecrets`),改了连接地址要重填密码。
- `rule_data_bridge`:`match_config_json` 明文、`action_config_json` 加密。策略取值:规则值 → 数据源默认 → 限流 0、重试 3、退避 1000、超时 5000(商业版限制在 500–10000);`qos` 只解析,不传给 Sink。商业版规则只能是出站,接收用订阅源;`app_id` = `*` 表示全部应用场景。
- 规则缓存:Redis hash `rule:{tenantId}:data_bridge_rule:id:obj:{appId}:{direction}`,由 `BridgeRuleChangedEventListener` 整桶重建,商业版另有 10 分钟过期兜底。
- 新建一律禁用。订阅源修改后强制禁用,数据源和桥接规则修改不重置启用。
- 商业版的 HTTP / WebHook / InfluxDB 目标不能是本机、链路本地等地址(`HttpTargetPolicy`,要放开就自定义这个 Bean);JDBC 地址只接受固定的参数(`JdbcUrlGuard`),报「连接地址不支持参数」就去掉它。

## 匹配与投递(商业版)

- `payloadKinds` 为空**只匹配 RAW**。要物模型数据必须选 `THING_MODEL`。
- `TopicMatchStrategy`:没有 topic 的生命周期事件直接放行。`DeviceFilterStrategy`:`all` / `*` = 不限;`tagsAny` / `groupIds` 不支持,配了即 MISS。
- `PayloadFilterStrategy`:`JSON_PATH`(`$.路径 运算符 值`,物模型可写 `$.properties.服务.属性`)和 `SPEL`;`GROOVY` 即 MISS。
- `TimeWindowStrategy`:星期 + 时段;旧的 `cronExpr` 只表示「最近 60 秒内有触发点」。
- 订阅源写入的数据默认不推送,要开 `includeIngress`,且不会发回来源数据源。

投递(`SinkDispatcher`,线程池 `ruleBridgeSendExecutor`):限流 → 精简 / 拆分 → 脚本 → 发送。

- **失败重试**:进 Redis 队列 `bridge_retry`,`BridgeRetryWorker` 按退避(每次翻倍,最长 60 秒)取出再发,不占消费线程。对方明确拒绝(4xx,除 408 / 429;SQL 语法、约束错误)不重试。每个数据源最多积压 5000 条、等 30 分钟,放弃后有死信数据源就发死信。
- 同一数据源连续失败 5 次暂停 30 秒起步(最长 5 分钟),按节点计(`DataSourceGate`)。限流是令牌桶(`TokenBucket`),也按节点计,超出直接丢弃。
- **接收方可能收到重复数据**,用请求头 `X-Thinglinks-MessageId` 去重,重试和重放时不变。
- 转换脚本 `action_config_json.transformScript`:`{"type":"GROOVY","scriptId":…,"failurePolicy":"DROP|FORWARD"}`(缺省 DROP)。按 ID 读库,不看脚本启停,缓存 60 秒;返回 `[drop: true]` 丢弃。可用类见 [rule-script.md](rule-script.md)「执行位置与沙箱」。
- PostgreSQL 驱动已带;Kingbase、MongoDB、InfluxDB、Pulsar 等要自己加依赖。可用类型看 `GET /dataSource/availableTypes`。

## 入站(商业版)

`KafkaSource` / `MqttSource` / `HttpSource` → `SubscriptionMessageForwarder` → Kafka `thinglinks-bridge-ingress`(broker 确认后才推进外部位点)→ mqs 按 `target_handler` 分流。`mapping_json` 只映射 body 顶层;企业固定是订阅源所属的企业。

| `target_handler` | 去向 |
| --- | --- |
| `MQTT_FORWARD`(缺省) | 当设备 PUBLISH 调 `DevicePublishProcessor.process`,要有目标 topic;不产生 RAW 事件 |
| `RAW_INSERT` | link `saveDeviceAction`(`action_type=BRIDGE_INBOUND`,message 截 4000 字) |
| `RULE_TRIGGER` | rule `triggerRulePolicy`;需顶层 `triggerRuleIdentification` 或 `triggerRuleId`;失败不重投 |

- **多节点**:每个节点每 60 秒对账一次(所有企业),启停和改配置经 Redis 频道 `bridge:subscription:changed` 立即通知。Kafka 源各节点共用消费组;MQTT 源用租约(`SubscriptionLease`,60 秒)只让一个节点订阅。没启动的原因看订阅源列表的运行状态。
- **HTTP 入站验签**:数据源必须在 `credential_json` 配 `secretKey`,平台校验 `X-Signature = hex(HMAC_SHA256(X-Timestamp + body))`,±5 分钟。同一签名 10 分钟内再发,返回成功但不写入。
- 「已接收」只表示进了 Kafka;mqs 没写入(设备不存在、主题不支持等)会回写,日志变成失败并带原因。

## 轨迹与清理

- 表 `rule_bridge_execution_trace` / `_step`,状态 00 成功 / 01 失败 / 02 已丢弃 / 03 死信 / 04 重试中。异步池 `ruleBridgeLogExecutor`(DiscardOldest)。
- **没命中就没有轨迹**,用 `GET /dataBridge/tryMatch/{id}?deviceIdentification=`,拿设备最近的数据逐项说明哪个条件不满足(企业至少有一条启用的规则才会留数据)。
- 测试发送 `POST /dataBridge/testSink/{id}`(样例)、`testSinkWithLatest/{id}`(设备最近数据):真的写进目标,不限流不重试。重放 `replayById/{id}`,收 01 / 03 / 04。MCP `get_data_bridge_traces`。
- `bridgeHealthCheckJobHandler`(5 分钟)查数据源健康,并把丢失的「重试中」改成失败;`bridgeTraceCleanupJobHandler` 清理。两个任务商业版调度库已预置。

## 官网排查表之外

| 现象 | 先看 |
| --- | --- |
| 「缺少对应的驱动」(开源版「未注册 Sink 实现」) | 驱动依赖 |
| 入站没落库 | 按订阅源查桥接日志;再看 `thinglinks-bridge-ingress.DLT` |
| `thinglinks-device-event.DLT` | 只收缺 `tenantId` 或匹配阶段异常;投递失败只留在轨迹里 |

## 开源版 1.5.0 的差异

- 重试在消费线程上同步 sleep,整批超过 45 秒会回到 Kafka 重投,已发出的再发一次;`timeout_ms` 不生效;没有熔断、消息编号和 04 状态。
- `JSON_PATH` 即 MISS;`timeWindow` 只有 `cronExpr`;没有试匹配,重放只收 03。
- 控制台没有转换脚本表单,也配不出 Kafka / MQTT 源;关系数据库类 Sink 写不进去(建连接池报空指针,控制台存成字符串的 `columnMapping` 也解析不了),PostgreSQL 连驱动都没带。
- 改规则的 `app_id` 旧桶不重建,要删桶;删数据源时连接标识对不上,旧连接等空闲 30 分钟才释放。
- 订阅源每个节点各起一份(MQTT 会互踢),重启只恢复 `thinglinks.bridge.bootstrap.tenant-ids`(默认 `1`)里的企业;`mapping_json` 要映射出 `tenantId`(填订阅源所属企业)。健康检查没有 JobHandler。

商业版 1.0.8、开源版 1.4.0 及更早:设备选「全部」一条都匹配不上(清空该项),限流会误丢数据(填 0)。

---

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。`thinglinks-rule/README.md` 第 3 节没跟上代码,不要照它排查。

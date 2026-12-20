# 数据桥接 / 规则集成(出站 Sink · 入站订阅源 · 执行轨迹)

`thinglinks-rule` 的数据桥接:把设备事件推给第三方系统(出站),或把第三方数据灌回平台(入站)。控制台的数据源 / 桥接规则 / 订阅源 / 桥接日志四页(前端 `views/iot/rule/integration/` 下 `datasource` / `bridge` / `subscription` / `log`)对应本篇。与场景联动共用同一个设备事件 topic,但消费组、开关、排查手段都不同(联动见 `scene-linkage.md`)。两版桥接代码一致;商业版的差异只在服务端口要求网关 / 内部签名。

## 分工:cloud 管规则,util 管连接

| 层 | 位置 | 负责 |
| --- | --- | --- |
| util `thinglinks-databridge-starter` | `com.mqttsnet.basic.databridge.*` | `Sink` / `Source` / `Serializer` SPI、`ConnectorRegistry`、`ConnectionPoolManager`、各协议实现(17 个 Sink,Source 只有 HTTP / KAFKA / MQTT)。细节见 [databridge-starter](../../../thinglinks-util/references/databridge-starter.md) |
| rule-biz `bridge/` | `BridgeRuleMatcher` / `BridgeMatchStrategyChain` / `SinkDispatcher` / `BridgeTraceBuilder` | 匹配、限流、Groovy 转换、重试、死信、执行轨迹 |
| rule-biz-bridge | `BridgeDeviceEventConsumer`、`SubscriptionSourceLifecycleManager` | Kafka 消费;订阅源启停 |
| mqs | `DeviceEventRelayStage` / `DataReportDeviceEventPostProcessor` → `BridgeOutboundPublisher`;`BridgeIngressKafkaConsumer` | 出站投递;入站回灌 |

`source_type` 按 util `ConnectorType.valueOf` 校验(17 种:KAFKA / REDIS / ROCKETMQ / RABBITMQ / MYSQL / HTTP / WEBHOOK / MQTT / TDENGINE / CLICKHOUSE / INFLUXDB / IOTDB / POSTGRESQL / MONGODB / PULSAR / DM / KINGBASE)。entity 里的 `BridgeSourceTypeEnum` 只列了前 8 种,是旧清单,不参与校验。

## 三张配置表(租户库)

| 表 / 实体 | 关键字段 | 要点 |
| --- | --- | --- |
| `rule_data_source` / `DataSource` | `direction`(10 出站 / 20 入站 / 30 双向)、`source_type`、`connection_json` + `credential_json`(`EncryptTypeHandler` 加密)、`default_*` 流控重试、`default_dead_letter_data_source_id`、`health_status` | 列表接口抹掉两段 JSON,详情接口返回明文 |
| `rule_data_bridge` / `DataBridge` | `app_id`、`direction`、`data_source_id`、`match_config_json`(明文,热路径要读)、`action_config_json`(加密)、`qos` / `rate_limit_qps` / `retry_*` / `dead_letter_data_source_id`、`priority` | 规则字段为空时回落数据源默认值,再回落 qos 1、限流 0(不限)、重试 3 次、退避 1000ms(`BridgeRetryPolicyResolver`) |
| `rule_subscription_source` / `SubscriptionSource` | `data_source_id`(方向须 20 / 30)、`target_handler`、`mapping_json`、`target_topic_template`、`last_consume_offset`(每分钟最多回写一次,只作观测) | 入站专用 |

启停与删除(`*ServiceImpl`):三类新建一律禁用;数据源启用前后端再测一次连接;规则 / 订阅源启用要求数据源已启用;**订阅源修改后强制禁用,数据源和桥接规则修改不会重置启用**(controller 的接口描述写「自动重置为 false」,以代码为准);启用中的规则 / 订阅源不能删;数据源被规则、死信配置或订阅源引用时不能删。`rule_data_bridge` 的入站方向(20)字段(`subscriptionSourceIds` / `messageFilter`)目前没有运行期读取方,入站只看订阅源。

## 出站链路

```
mqs ─┬ POST DeviceEventRelayStage            → RAW(每个事件,含 CONNECT / PING 等生命周期)
     └ 写库成功后 DataReportDeviceEventPostProcessor → THING_MODEL(ProductResultVO JSON:产品 + 服务 + 属性值)
        ▼ BridgeOutboundPublisher(池 mqsBridgeOutboundExecutor,DiscardOldest,at-most-once)
   Kafka thinglinks-device-event(key = deviceIdentification)
        ▼ BridgeDeviceEventConsumer(组 CID_THINGLINKS_DEVICE_EVENT_BRIDGE)
   BridgeRuleMatcher.matchOutbound → SinkDispatcher.dispatch(命中规则按 priority 升序,缺省 100)
```

- **开关**:mqs `thinglinks.mqs.bridge.enabled`(`MQS_BRIDGE_ENABLED`,可热改;关掉后 RAW / THING_MODEL 都不发,场景联动也跟着停,入站回灌直接 ACK 丢弃);rule `thinglinks.rule.bridge.enabled`(`THINGLINKS_RULE_BRIDGE_ENABLED`,监听容器 `autoStartup`,改了要重启);util `thinglinks.databridge.enabled`。
- **RAW 的 body 是接入端事件整包**(`envelope.rawMessage`,即上游 Kafka 原报文;MQTT 时设备报文在其中的 `payload` 字段,Base64);要解析好的属性值,规则里声明 `payloadKinds: ["THING_MODEL"]`。`payloadKinds` 缺省只吃 RAW。
- **规则按 (租户, `app_id`, 方向) 分桶**:Redis hash `rule:{tenantId}:data_bridge_rule:id:obj:{appId}:{direction}`,field = `rule_code`,**没有 TTL**,只靠增删改事件(`BridgeRuleChangedEventListener`)整桶重建。规则的「应用场景」`app_id` 必须等于设备的 `app_id`,否则永远不命中。

匹配策略链(`BridgeMatchOrder` 100→600,字段为空即不约束,任一 MISS 即短路;`match_config_json` 为空 = 全放行,解析失败 = 不命中并打 error):

| 策略 | 配置 | 实现情况 |
| --- | --- | --- |
| `ProductMatchStrategy` / `ActionTypeMatchStrategy` | `productIdentifications` / `actionTypes`,支持 `*` / `all` | 不配 `actionTypes` 会把上下线、心跳等事件一起推给下游 |
| `TopicMatchStrategy` | `topicPatterns`:MQTT 通配 + `${device_identification}` 等占位符(替换为 `+`) | 没有 topic 的生命周期事件直接放行 |
| `DeviceFilterStrategy` | `deviceFilter.deviceIdentifications` | `tagsAny` / `groupIds`(设备分组见 `device-product-admin.md`)**未实现,配了即 MISS** |
| `PayloadFilterStrategy` | `payloadFilter {type, expression}` | 只实现 `SPEL`(`SimpleEvaluationContext`,根对象与 `#payload` 都是 `rawMessage` 字符串);`JSON_PATH` / `GROOVY` **配了即 MISS** |
| `TimeWindowStrategy` | `timeWindow.cronExpr`(Spring cron) | 语义是「最近 60 秒内有触发点」,用服务器时区 |

控制台表单可以选设备标签、`JSON_PATH`、`GROOVY`,后端都是 fail-closed —— 选了等于规则不再命中。

`SinkDispatcher.dispatch` 的顺序:取数据源(Redis `data_source` 缓存,回源 DB)→ 未启用 / 不存在则失败 → 规则级限流(Guava,本地 Caffeine,key `tenantId:ruleId`;**按 JVM 计,N 个副本总放行量约为 N × QPS**;命中即丢弃)→ Groovy 转换 → `Sink.send` + 指数退避重试(`base << attempt`,单次上限 60s,在 `ruleDefaultExecutor` 工作线程上同步 sleep)→ 仍失败且配了死信数据源则投一次死信。发给下游的 body = `rawMessage` 原字节,元数据走 `X-Thinglinks-Trace` / `-Tenant` / `-AppId` / `-Product` / `-Device` / `-ClientId` / `-Action` / `-Protocol` / `-Topic` 头,routingKey = 设备标识。规则 / 数据源上的 `qos`、`timeout_ms` 只被解析,没有传给 Sink(超时以 `connection_json` 里各协议自己的字段为准,核对对应 Sink)。

转换脚本写在 `action_config_json.transformScript`:`{"type":"GROOVY","scriptId":…,"failurePolicy":"DROP|FORWARD"}`(缺省 DROP,失败即丢弃)。控制台没有这块表单,只能直接写 JSON。注入变量 `envelope` / `payload`(原文字符串)/ `tenantId` / `productId` / `deviceId` / `topic` / `actionType`;**返回值经 `String.valueOf` 成为新 body**,要返回 `JSON.toJSONString(...)`,返回 Map 会变成 `{k=v}`,返回 null 保持原文。脚本每次按 ID 读库,不看脚本启停状态;商业版同样受 Groovy 类型白名单约束(可用类与报错见 `rule-script.md`「执行位置与沙箱」),每次投递都现编译一次。

## 入站链路

```
外部 Kafka / MQTT(KafkaSource / MqttSource)  或  POST /rule/anyUser/bridge/ingress/{sourceCode}(HttpSource)
   ▼ SubscriptionSourceLifecycleManager.handleSourceMessage:mapping_json 映射 → BridgeMessageEnvelope(actionType=INBOUND)
   ▼ Kafka thinglinks-bridge-ingress(key = deviceIdentification,缺省 sourceCode;broker 确认后才推进外部位点)
   ▼ mqs BridgeIngressKafkaConsumer(组 CID_THINGLINKS_BRIDGE_INGRESS)按 targetHandler 分流
```

| `target_handler` | 去向 | 必需字段 |
| --- | --- | --- |
| `MQTT_FORWARD`(缺省) | 伪装成设备 PUBLISH 调 `DevicePublishProcessor.process`:规则脚本前置转换 → `TopicHandler` → 落库;不计上行、不产生 RAW 事件 | topic(没有就 warn 后跳过) |
| `RAW_INSERT` | link `saveDeviceAction` 写 `device_action`(`action_type=BRIDGE_INBOUND`,message 截 4000 字) | deviceIdentification |
| `RULE_TRIGGER` | rule `triggerRulePolicy`(按规则标识直接执行一次联动,见 `scene-linkage.md`);失败不重投 | body 顶层 `triggerRuleIdentification` 或 `triggerRuleId` |

- `mapping_json` 是 `[{"sourceField":"…","targetField":"…"}]`,只映射 body **顶层**字段;**必须映射出 `tenantId`**,否则转发失败(HTTP 入站也一样,网关的 `TenantId` 头只用来查订阅源)。`target_topic_template` 支持 `${device_identification}` / `${product_identification}` / `${app_id}` 等占位符,不配则用 Kafka key / MQTT topic / HTTP 的 sourceCode。
- HTTP 入站走网关 `anyUser`(要 `TenantId` 头,不要令牌);数据源 `credential_json` 配了 `secretKey` 时校验 `X-Signature = hex(HMAC_SHA256(X-Timestamp + body))`,时间窗 ±5 分钟,未配则不验签。
- `MQTT_FORWARD` 的数据落库成功后,THING_MODEL 后置处理器照常发事件(代码不区分来源)—— 会进场景联动和声明了 THING_MODEL 的出站规则,出站目标又是入站来源时要防回环。
- 启动恢复只扫 `thinglinks.bridge.bootstrap.tenant-ids`(默认 `1`,Nacos 模板里没有这项):**其它租户的已启用订阅源在 rule 重启后不会自动拉起**,要么配上租户列表,要么重新启用一次。启停经 Redis 频道 `bridge:subscription:changed` 广播到所有 rule 节点,每个节点都起一份;MQTT 源默认 clientId 是固定前缀 + sourceCode,多副本时同名连接互踢(核对 `MqttSource`)。

## 执行轨迹(桥接日志)

- 表 `rule_bridge_execution_trace`(唯一键 `(trace_id, bridge_rule_id)`,Kafka 重投时重复落库被拦,只打 info)+ `rule_bridge_execution_step`(`step_no` 排序)。整体状态 `00` 成功 / `01` 失败 / `02` 部分(限流丢弃、转换失败 DROP)/ `03` 死信;步骤 `INGEST → RULE_MATCH → RATE_LIMIT → TRANSFORM → SINK_SEND(每次重试一条)→ DEAD_LETTER`,`status` `00` / `01` / `02`(跳过)。
- **只有命中规则的事件才有轨迹**(外加测试发送 `TEST_SINK`、死信重放)。未命中的事件不写任何记录,`matchesEnvelopeWithTrace` 目前无人调用;入站链路也不写轨迹。异步落库走 `ruleBridgeLogExecutor`(DiscardOldest),高峰时轨迹可能丢。摘要截 4096 字,`source_payload_summary` 存完整原文。
- 查询:`POST /bridgeExecutionTrace/page`、`/stats`、`GET /detail/{traceId}?ruleId=`(同一 traceId 命中多规则时带 ruleId);`POST /replay/{traceId}` 只接受 `03` 死信记录,重走完整 `SinkDispatcher`(重放记录的触发来源记成 `DEVICE_DATA`)。测试发送 `POST /dataBridge/testSink/{id}`,请求体就是样例信封,同样写轨迹。MCP 只读工具 `get_data_bridge_traces`(`RuleOpenInnerFacade.listBridgeTracesByNorthbound`)。
- 清理:`bridgeTraceCleanupJobHandler`(执行器 `thinglinks-iot-executor`)**要人工在调度中心建**,参数 `{"retentionDays":N}`,缺省 90,允许 7–3650,遍历全部租户、支持分片广播,先删 step 再删 trace(见 `../system/job-scheduling.md`)。数据源健康检查只有内部接口 `/inner/ruleOpen/runBridgeHealthCheck`,**没有对应 JobHandler**;`health_status` 平时只在手动「测试连接」时更新。

## 常见失败

| 现象 | 先看 |
| --- | --- |
| 下游一条都没收到,桥接日志也是空的 | 两个开关;Kafka 组 `CID_THINGLINKS_DEVICE_EVENT_BRIDGE` lag;规则 `app_id` 与设备是否一致;`payloadKinds`;用了未实现的过滤类型;`actionTypes` 字面量是否已改名(历史配置不会自动迁移) |
| 规则改了 / 停了还在按老配置发 | Redis 桶没刷新(改了 `app_id` 时旧桶不会被重建),删除对应桶 key 后会回源 |
| 改了数据源地址或凭证不生效 | 出站连接按 `tenantId-dsId` 缓存在 util 连接池,空闲 30 分钟才淘汰,数据源变更事件只刷新 Redis;删数据源时按 `data_source_code` 关连接,与出站 key 不一致。要立即生效就重启 rule |
| 轨迹 `01`,步骤 `SINK_SEND` 失败 | `error_msg` 是下游原始错误(util `SinkErrors.causeChain`);「未知的 sourceType」「未注册 Sink 实现」= 类型或 starter 问题 |
| 下游重复收到同一条 | 下游长期失败时每条命中消息都在 `ruleDefaultExecutor` 上同步重试,整批等待超过 45s 会让整批回到 Kafka 重投,已发出的会再发一次;轨迹唯一键只拦重复落库,不拦重复发送 |
| 只有失败没有死信 / 不能重放 | 没配死信数据源时状态是 `01`,重放只接受 `03` |
| HTTP 入站返回「订阅源回调未注册」 | 未启用、非 HTTP 数据源、本节点没拉起(重启后租户不在 `tenant-ids`),**或者 handler 内部抛错**(缺 `tenantId` 映射、发 Kafka 失败),看 rule 日志 `[SubscriptionSourceLifecycle] forward failed` / `[HttpSource] handler threw` |
| 入站数据没落库 | mqs `[BridgeIngressConsumer]` 日志;`MQTT_FORWARD` 缺 topic 或 topic 不匹配任何 handler;报文不是平台信封且没配前置转换脚本(见 `rule-script.md`);`thinglinks-bridge-ingress.DLT` |

`thinglinks-device-event.DLT` 只收信封坏(缺 `tenantId`)或匹配阶段异常的记录;`SinkDispatcher` 内部吞掉所有异常,投递失败只留在轨迹里。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)rule / mqs / support / common 与 `thinglinks-util-pro` 的 `thinglinks-databridge-starter`;开源版 `thinglinks`(`feature/202612_v1.5`)桥接相关代码与商业版一致。`thinglinks-rule/README.md` 第 3 节中「查 trace 看 MISS 原因」「订阅源支持 RocketMQ / RabbitMQ / Redis / MySQL」「表名 `data_bridge_rule`」与代码不符,以本篇为准。

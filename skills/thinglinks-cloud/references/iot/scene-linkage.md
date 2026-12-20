# 场景联动(规则引擎实时触发 · 五道闸 · 执行日志)

`thinglinks-rule` 的场景联动:设备事件到达即评估,不再靠「XXL-Job 轮询 + 数据收集池」。告警是联动的一种动作(`ALERT`),没有独立的告警 topic;告警规则、渠道、记录与通知发送见 [rule-alarm.md](rule-alarm.md),外推数据见 [data-bridge.md](data-bridge.md)。完整说明在 `thinglinks-rule/README.md` 第 4、5、10 节;本篇给结论和排查顺序。两版一致(开源版 README 的升级脚本路径指向 `V1.5.0__apply_schema.sql`)。

## 链路

```
mqs ─┬ POST  DeviceEventRelayStage            → RAW 形态(每次上报 / 生命周期事件各一条)
     └ 写库成功后 DataReportDeviceEventPostProcessor → THING_MODEL 形态(物模型匹配后的结构化数据)
        ▼ Kafka thinglinks-device-event(key = deviceIdentification,单设备分区有序)
rule ─┬ CID_THINGLINKS_DEVICE_EVENT_BRIDGE        → 数据桥接(BridgeDeviceEventConsumer)
      └ CID_THINGLINKS_DEVICE_EVENT_RULE_TRIGGER  → 场景联动(RuleTriggerEventConsumer)
```

| 事件 | `RuleTriggerEventConsumer` 怎么处理 |
| --- | --- |
| `PUBLISH` + `THING_MODEL` | 该产品 / 设备有属性条件规则时才维护设备最新快照(`DeviceLatestSnapshotService`,TTL 24h)→ 按本次上报属性反查**设备属性触发**规则 → 逐条评估(左值取本条消息内的值) |
| `PUBLISH` + `RAW` | 走**设备动作触发**(条件「动作 == 数据上行 PUBLISH」),不做属性评估 |
| 生命周期(CONNECT / DISCONNECT / …) | 设备动作触发,取值用 link 维护的设备动作池 |

- 开关两头都有:mqs `thinglinks.mqs.bridge.enabled`(默认 true,关了 RAW 与 THING_MODEL **都不发**,联动跟着停);rule `thinglinks.rule.trigger.enabled`(消费者 `autoStartup`)。
- 单条规则评估失败**不抛出**(抛了会 MQ 重投、重放动作),只能靠执行日志排查。
- 另外两个入口不经设备事件:数据桥接入站订阅源的 `RULE_TRIGGER`(按规则标识直接执行一次,`triggerRulePolicy`);`MQTT_FORWARD` 入站数据落库后照常产生 THING_MODEL 事件,也会进联动(见 `data-bridge.md`)。
- `TIMING_TRIGGER` 的规则由 `RuleTimingJobSynchronizer` 在规则 / 条件增删改时自动在调度中心重建任务(先删后建);属性值读 `DeviceLatestSnapshotService` 快照。

## 触发索引(事件 → 候选规则)

`RuleTriggerIndexService`(读)+ `RuleConditionIndexLoader`(桶 miss 时回源):

- 桶:产品桶(条件设备 = `all`)、设备桶、**属性桶** `…:property:{类型}:{产品}:{all|设备}:{serviceCode.propertyCode}`、**跨设备兜底桶** `…:cross:{类型}:{产品}`。候选 = 本次上报属性对应的属性桶 ∪ 兜底桶;属性集合为空时退回产品桶 ∪ 设备桶。
- 回源用 `rule_condition` 的 `conditionScheme LIKE product` 粗筛 + 内存精确匹配,只在桶 miss 时发生。
- **一致性是纯 TTL**,规则增删改不主动失效任何缓存(`RuleTriggerCacheKeys`):
  - 哪些规则是候选:Redis 索引桶 `INDEX_BUCKET_TTL` = **5 分钟** + 进程内缓存 `thinglinks.rule.trigger.index-local-cache-seconds`(`RuleTriggerProperties`,默认 30 秒,置 0 只走 Redis,可热改);
  - 规则内容:Redis 详情 `DETAILS_TTL` = 60 秒 + 编译产物 L1 `RuleServiceImpl.COMPILED_RULE_CACHE_TTL_MS` = 10 秒。
  - 所以**新建规则、改触发产品 / 设备 / 属性**最长约 5.5 分钟才开始触发;只改阈值、动作约 70 秒。等不及就删该产品的 `rule_trigger_index:bucket:*` 桶,并把本地缓存临时置 0。
- `conditionScheme` 一律经 `RuleConditionSchemeParser` 解析(直接 `JSON.parseArray` 会把坏 scheme 解析成空壳条件,不报错也不触发)。`"all"` 是字面量,不展开成设备清单。

## 条件类型(`ConditionTypeEnum` → `service/execution/policy/`)

| 值 | 类型 | 策略 |
| --- | --- | --- |
| 0 | `DEVICE_PROPERTIES_TRIGGER` 设备属性 | `DevicePropertiesPolicy`(唯一强类型 `conditionScheme`) |
| 1 | `TIMING_TRIGGER` 定时 | `TimingTriggerPolicy` |
| 2 | `DEVICE_ACTION_TRIGGER` 设备动作 | `DeviceActionTriggerPolicy` |
| 3 | `CUSTOM_API_TRIGGER` 自定义 API | **无实现**:保存时按 `SUPPORTED_COLLECTION` 拒绝;存量数据运行期跳过该条件并记 error |

属性条件保存时还会过 `RuleConditionThingModelValidator`:属性在物模型里不存在、阈值不是该属性的数据类型、阈值落在量程外,都直接拒绝(量程来自 link 侧必填的 `min`/`max`,见 `thing-model.md`);拿不到物模型时放行。

## 五道闸(求值顺序:防抖 → 持续时长 → 边沿 → 冷却 → 动作;另有生效窗口)

| 闸 | 类 | 要点 |
| --- | --- | --- |
| 防抖 | `AntiShakeCounterService` | 窗口 T 秒内 ≥ count 次才放行,放行后计数清零;未配置零 Redis 操作 |
| 持续时长 | `ConditionDurationService` | 条件组 `durationSeconds`:整组连续成立 N 秒才算成立,中断从头计;配了必须有组 uuid。Redis 故障按**未达标**处理 |
| 边沿 | `ConditionEdgeStateService` | 条件级 `triggerMode`:`LEVEL`(默认,成立即放行)/ `EDGE`(只在「不成立 → 成立」放行一次,回落后重新武装);配在 `anti_shake_scheme`,与防抖开关解耦。Redis 故障按**上次不成立**处理(宁可多报) |
| 冷却 | `ActionCooldownService` | 动作最小间隔:`appointContent.cooldownSeconds` → 回落 `frequency` → 再回落 **60s**;key 按 (规则, 条件, 设备),事件路径与定时路径共用 |
| 生效窗口 | `RuleEffectiveWindowChecker` | `effectiveType=1` 按周几 + 时段;解析失败放行;用**服务端时区** |

边沿与冷却不是二选一:值在阈值附近抖动会反复跨越边沿,仍要冷却兜住。告警类规则建议 `EDGE`,一次异常一条告警;**只有 `EDGE` 的下降沿会自动结单**(`RuleAlarmRecoveryService.resolveOnRecovery`,见 `rule-alarm.md`),`LEVEL` 模式的告警只能人工处理。边沿状态 TTL 24h,设备静默超过 24h 后下一次成立会再触发一次。

## 动作(`RuleActionTypeEnum`)

| 值 | 动作 | 落到哪 |
| --- | --- | --- |
| 0 | `COMMAND` 命令下发 | 经 link / broker 下发;下游 `R` 业务失败(如设备离线)也记失败 |
| 1 | `ALERT` 告警 | `RuleAlarmRecordService.triggerDeviceAlarm` → 先写 `rule_alarm_record` 再按告警渠道(钉钉 / 企业微信 / 飞书 / 站内信)下发;渠道、模板与失败原因见 `rule-alarm.md` |
| 2 | `FORWARD` 数据转发 | **未实现**,监听器显式报错(日志 `FORWARD action is not implemented yet`)—— 外推数据用数据桥接(`data-bridge.md`) |

动作结果以监听器是否抛异常为准,写入 `rule_action_execution_log.result`。`rule_alarm_record` 只证明触发过,**不证明通知送达**。

## 执行日志

- 三张表 `rule_execution_log` / `rule_condition_execution_log` / `rule_action_execution_log`,`start_time` / `end_time` 是 **`datetime(3)`** 毫秒精度(商业版升级脚本 `docs/db/mysql/1.0.9/tenant-schema.sql` 第 3 节,开源版 `V1.5.0__apply_schema.sql`;改列精度要重建表,大表挑窗口)。
- **只落「真的发生了什么」**:`ExecutionLogBuffer.hasOutcome()` = 执行了动作或评估异常;未命中的评估一行不写(判据写死在 `ExecutionLogEventPublisher.flushBuffer`,没有开关)。
- 顺序看 `extendParams.seq`(规则级固定 0),不要按主键或时间戳排;异步入库池满了丢最老的,日志可丢但不反压主链路。
- 评估过程日志是 DEBUG;线上唯一的 INFO 是动作真正执行时的 `[RuleAction] executed`。
- 清理任务**要人工在调度中心建**(执行器 `thinglinks-iot-executor`,`RuleJob`):`sceneExecutionLogCleanupJobHandler`(桥接轨迹对应 `bridgeTraceCleanupJobHandler`,见 `data-bridge.md`),参数 `{"retentionDays":N}`,缺省 90,只允许 7–3650,按分片遍历全部租户,建议每天凌晨。

## 排查:「规则为什么没触发」

1. mqs 有没有发事件:`thinglinks.mqs.bridge.enabled`;设备数据有没有写库成功(THING_MODEL 只在写库成功后发,见 `device-data.md`)。
2. rule 有没有收到:`thinglinks.rule.trigger.enabled`、消费组 `CID_THINGLINKS_DEVICE_EVENT_RULE_TRIGGER` 的 lag。
3. 刚建 / 刚改的规则:最长约 5.5 分钟(见上「触发索引」);排查时删索引桶并把 `index-local-cache-seconds` 临时置 0。
4. 五道闸:生效窗口、防抖没攒够、持续时长没稳住、边沿模式下仍处于「已成立」、冷却窗口内。
5. 条件属性这次上报没带值:事件内值只含本次报文命中的服务与属性,**跨报文的多属性 AND 不会成立**。
6. 查不到执行日志 ≠ 规则没跑 —— 未命中本来就不落库;要看过程只能临时改 `flushBuffer` 判据并重新发布。
7. 动作记成功但设备没反应:`COMMAND` 看下发记录 / 响应记录(见 `downlink-command.md`)。告警没收到:先看动作执行日志里 ALERT 那一步(告警规则不存在会让动作失败、不写记录),再按 `rule-alarm.md` 的排查顺序查 —— 有 `rule_alarm_record` 也不代表发出去了。

端点(经网关 `/rule`):`/rule` · `/ruleCondition` · `/ruleConditionAction` · `/ruleExecutionLog`;告警相关(`/ruleAlarm*`、`/ruleNotification`、`/ruleDashboardStats`)见 `rule-alarm.md`。`/ruleInstance`(`rule_instance`,带 `flowId` / `flowData`)只有增删改查,运行时不读,只被看板计数。MCP 只读 `RuleMcpFacade` → `/inner/mcp/rule/*`(`listRules` / `listRuleConditions` / `listAlarmRecords` / `getRuleTriggerStats`)。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`,`934bcfd17` / `5dbe03196` / `192182f8d`)与开源版 `thinglinks`(`feature/202612_v1.5`)rule / mqs / support 代码一致。`RuleTriggerEventConsumer` 类注释与 README 写「PUBLISH + RAW 跳过」,实际代码把它路由到设备动作触发,以代码为准。

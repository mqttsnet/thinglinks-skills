# 场景联动(实时触发 · 条件求值 · 执行日志)

> 官网:[场景联动](https://thinglinks.mqttsnet.com/guide/linkage.md)、[规则引擎执行机制](https://thinglinks.mqttsnet.com/develop/business/iot/rule-engine.md)、[扩展触发条件与动作](https://thinglinks.mqttsnet.com/develop/business/iot/rule-extension.md)。本篇只写官网没有的代码细节。

代码在 `thinglinks-rule`(README 第 4 节没跟上商业版,以代码为准)。告警动作之后的事见 [rule-alarm.md](rule-alarm.md),外推数据见 [data-bridge.md](data-bridge.md)。

⚠️ **两版差别大**:商业版 1.0.9 的求值与动作是重写过的(`service/execution/evaluation/`、`RuleActionExecutor`);开源版 1.5.0 是旧实现,差异集中在[文末](#开源版-150-的差异)。没标版本的两版一致。

## 链路

```
mqs ─┬ POST  DeviceEventRelayStage            → RAW(每次上报 / 生命周期事件各一条)
     └ 写库成功后 DataReportDeviceEventPostProcessor → THING_MODEL
        ▼ Kafka thinglinks-device-event(key = deviceIdentification)
rule ─┬ CID_THINGLINKS_DEVICE_EVENT_BRIDGE        → BridgeDeviceEventConsumer
      └ CID_THINGLINKS_DEVICE_EVENT_RULE_TRIGGER  → RuleTriggerEventConsumer
```

- `PUBLISH + THING_MODEL` 走设备属性触发;`PUBLISH + RAW` 和生命周期事件走设备动作触发(类注释写「RAW 跳过」,以代码为准)。
- 开关:mqs `thinglinks.mqs.bridge.enabled`(关了 RAW 与 THING_MODEL 都不发);rule `thinglinks.rule.trigger.enabled`(消费者 `autoStartup`)。
- 不经设备事件的入口:订阅源 `RULE_TRIGGER`(`triggerRulePolicy`)。`MQTT_FORWARD` 入站数据落库后照常进联动。
- 单条规则评估失败不抛出;但整批超过 45 秒会回到 Kafka 重投,动作可能重复执行。

## 触发索引(事件 → 候选规则)

`RuleTriggerIndexService`(读)+ `RuleConditionIndexLoader`(桶 miss 时回源,`conditionScheme LIKE product` 粗筛后内存精确匹配)。

- 桶:产品桶(条件设备 = `all`)、设备桶、属性桶 `…:property:{类型}:{产品}:{all|设备}:{serviceCode.propertyCode}`、跨设备兜底桶 `…:cross:{类型}:{产品}`。属性集合为空时退回产品桶 ∪ 设备桶。空结论写 `__empty__` 占位。
- 缓存(`RuleTriggerCacheKeys`):桶 5 分钟 + 进程内 `thinglinks.rule.trigger.index-local-cache-seconds`(默认 30,置 0 只走 Redis,可热改);规则详情 60 秒 + 编译产物 10 秒。
- **商业版保存后立即生效**:控制台用的专用接口(`/rule/updateRule`、`updateRuleStatus`、`/ruleCondition/updateRuleConditionAction` 等)会调 `LinkageRuleChangePublisher.publish`,提交后 `LinkageRuleChangedListener` 清本节点缓存,再经 Redis 频道 `linkage:rule:changed` 通知其他节点。通用增删改接口、`/ruleConditionAction` 和直接改库不会通知,只能等缓存过期;新加写入口别漏调。

## 条件求值(商业版)

条件类型 `ConditionTypeEnum`(策略在 `service/execution/policy/`):0 设备属性 · 1 定时 · 2 设备动作 · 3 自定义 API(无实现,保存拒绝)。流程统一在 `AbstractConditionPolicy.applyPolicy`:`ConditionSchemeEvaluator` 求值 → `TriggerGate` 过闸 → 动作 → `LastEvaluationService` 记结论。

- `conditionScheme` 一律经 `RuleConditionSchemeParser` 解析(直接 `JSON.parseArray` 会得到空壳条件,不报错也不触发)。`"all"` 是字面量,不展开。
- **连接符**:`logicalOperator` 是「和前一组 / 前一个条件」的关系,先与后或,组间组内同一套规则。1.0.8 的数据含义不同,由升级脚本 `tl_fix_rule_connector` 换算,不要手工搬旧 JSON。
- **三值**:条件结果是 TRUE / FALSE / UNKNOWN。取不到值、持续时长没满是 UNKNOWN;它和防抖没攒够一样,既不触发也不算恢复。
- **取值**(`PropertyValueResolver`):先看本次上报,没有再取快照(`DeviceLatestSnapshotService`,按属性合并,24 小时没报就作废)。分开上报的多属性「与」能成立;快照只在有属性或定时规则引用这台设备(或全部设备)时才写,新规则要等每个属性各报一次。
- 数值统一按 `BigDecimal` 比较;「介于 / 不介于」必须有上下限两个值,缺一个恒不成立。
- 设备动作 `ALARM`(设备告警,商业版)来自关联的摄像机,见 [video.md](../video/video.md)。
- 设备动作取本次事件的动作;条件指定的是另一台设备时才读动作池。「设备离线」不包含被新连接顶掉的 `KICKED`。
- 保存与启用校验:`RuleConditionCompletenessChecker`(填写完整)、`RuleConditionThingModelValidator`(属性存在、阈值合法且在量程内;拿不到物模型放行)、`DeviceReferenceGuard`(引用的设备和告警规则在当前员工的数据范围内)。新建规则只能是停用,配好条件和动作再启用。
- 取值方向相反:`rule.status` 1 = 启用;`rule_condition.status` 和 `anti_shake` 是 **0 = 启用**。

过闸顺序:生效窗口 → 持续时长 → 防抖 → 边沿 → 冷却。

| 闸 | 类 | 官网没写的点 |
| --- | --- | --- |
| 持续时长 | `ConditionDurationService` | 条件组 `durationSeconds`,必须带组 uuid(改 uuid 就重新计时);按服务端时间;Redis 故障按未达标 |
| 防抖 | `AntiShakeCounterService` | 只数「条件成立」的次数,中间夹正常值不清零,放行后重新计数 |
| 边沿 | `ConditionEdgeStateService` | `triggerMode`(`LEVEL` 默认 / `EDGE`)存在 `anti_shake_scheme`,不开防抖也生效;状态 24h;冷却中的上升沿会撤销标记,冷却后仍异常会补触发 |
| 冷却 | `ActionCooldownService` | `appointContent.cooldownSeconds` → `frequency` → 60s;key 按 (规则, 条件类型, 设备);定时触发不过冷却 |

启停规则或改条件会换状态版本(`RuleStateVersionService`),上面四种状态全部重来:异常期间改规则会再触发一次,改之前开的告警不再自动结单。只有 `EDGE` 恢复时自动结单(`RuleAlarmRecoveryService.resolveOnRecovery`)。

**定时触发**:`appointContent.scheduleType` = `INTERVAL`(固定间隔秒,缺省)/ `DAILY`(`scheduleTime` + `scheduleDays`)/ `CRON`(调度中心格式,至少 6 段)。`RuleTimingJobSynchronizer` 先删后建调度任务,失败不重试;从 1.0.8 升级的定时规则要停用再启用一次。可带属性条件,只能指定设备,用快照判断。

## 动作与执行日志(商业版)

- `COMMAND`(0):有一台没发出就记失败,说明里有成功 / 失败台数;`serial` 里某条全部失败,后面的不再下发。
- `ALERT`(1):见 [rule-alarm.md](rule-alarm.md)。产生记录后**同步**发布 `AlertActionEvent`(带 `AlarmDispatchResult`),二次开发监听它;监听器抛异常会把动作记成失败,耗时活要转异步。
- `FORWARD`(2):没有实现,恒失败,用数据桥接。
- 任一动作失败或评估抛错,`rule_execution_log.status` = 3;原因在动作步骤的 `remark`。
- 三张日志表时间是 `datetime(3)`;顺序看 `extendParams.seq`,不要按主键或时间戳排。
- 只有执行过动作或出错才落库(`ExecutionLogBuffer.hasOutcome()`,无开关)。
- 清理任务 `sceneExecutionLogCleanupJobHandler`(`RuleJob`),参数 `{"retentionDays":N}`,缺省 90,允许 7–3650。商业版调度库已预置并启用,开源版要人工建。

## 排查「规则没触发」(官网检查表之外)

1. 商业版先看 `GET /rule/rule/getLastEvaluation/{id}?deviceIdentification=`(详情页「最近一次评估」):`verdict` 说明卡在哪道闸,`outcomes` 是每个条件的实际值与阈值。返回空 = 24 小时内没有评估过,规则没进候选,查事件和索引。
2. `RuleTriggerEventConsumer` 调 DEBUG,持续出现 `no property rules` / `no action rules` = 索引里没有规则。唯一的 INFO 是 `[RuleAction] executed`。
3. 有 `rule_alarm_record` 只证明触发过,不证明通知送达。

端点(经网关 `/rule`):`/rule` · `/ruleCondition` · `/ruleConditionAction` · `/ruleExecutionLog`。`/ruleInstance` 是链式规则的登记,联动不读。MCP 只读:`RuleMcpFacade` → `/inner/mcp/rule/*`。

## 开源版 1.5.0 的差异

| 现象 | 原因 |
| --- | --- |
| 新规则最长约 5.5 分钟、改阈值或停用约 70 秒才生效 | 保存不清缓存,只等过期 |
| 组间「或」不起作用 | 组间恒为「与」;组的 `logicalOperator` 决定组内与 / 或,条件上的不读 |
| 「介于」恒不成立、「不介于」恒成立 | 界面只能填一个值 |
| int 属性配小数阈值恒不成立 | 转 Long 失败退回字符串 |
| 「持续 N 秒」保存不上 | `save.vue` 组装时漏了 `durationSeconds` |
| 分开上报的多属性「与」不成立 | 只看本次报文 |
| `EDGE` 误判恢复、冷却期内的上升沿漏报 | 取不到值、防抖没攒够都按不成立;先记边沿后判冷却 |
| 冷却只能用 `frequency` | DTO 没有 `cooldownSeconds` 字段 |
| 定时间隔被取整到分钟 / 小时,定时条件不判断 | `ConditionCronUtil.secondsToCron`;`TimingTriggerPolicy` 直接执行动作 |
| 命令没发出也记成功 | 只看接口返回,单台结果在 `device_command.status`;规则级 `status` 恒为已完成 |

商业版 1.0.8、开源版 1.4.0 及更早还有两个问题:设备持续上报时新规则一直不生效(读桶续期),冷却和防抖窗口不断顺延(`incr` 重设过期时间)。临时办法:目标设备停报 5 分钟,或删 `rule_trigger_index:bucket:*` 再等 30 秒。

---

> 📌 **最后核对**:2026-12-25,商业版 `298746039`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

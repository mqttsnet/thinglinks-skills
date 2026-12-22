# 场景联动(实时触发 · 五道闸 · 执行日志)

> 官网:[场景联动](https://thinglinks.mqttsnet.com/guide/linkage.md)、[规则引擎执行机制](https://thinglinks.mqttsnet.com/develop/business/iot/rule-engine.md)、[扩展触发条件与动作](https://thinglinks.mqttsnet.com/develop/business/iot/rule-extension.md)。本篇只写官网没有的代码细节。

代码在 `thinglinks-rule`(`README.md` 第 4、5、10 节)。告警动作之后的事见 [rule-alarm.md](rule-alarm.md),外推数据见 [data-bridge.md](data-bridge.md)。

## 链路

```
mqs ─┬ POST  DeviceEventRelayStage            → RAW(每次上报 / 生命周期事件各一条)
     └ 写库成功后 DataReportDeviceEventPostProcessor → THING_MODEL
        ▼ Kafka thinglinks-device-event(key = deviceIdentification)
rule ─┬ CID_THINGLINKS_DEVICE_EVENT_BRIDGE        → BridgeDeviceEventConsumer
      └ CID_THINGLINKS_DEVICE_EVENT_RULE_TRIGGER  → RuleTriggerEventConsumer
```

- `PUBLISH + THING_MODEL` 走设备属性触发;`PUBLISH + RAW` 和生命周期事件走设备动作触发(取值用 link 维护的动作池)。`RuleTriggerEventConsumer` 类注释和 README 写「RAW 跳过」,以代码为准。
- 有属性条件规则时才维护设备最新快照(`DeviceLatestSnapshotService`,TTL 24h),只给跨设备条件、无设备事件的属性条件用。
- 开关:mqs `thinglinks.mqs.bridge.enabled`(关了 RAW 与 THING_MODEL 都不发);rule `thinglinks.rule.trigger.enabled`(消费者 `autoStartup`)。
- 不经设备事件的入口:订阅源 `RULE_TRIGGER`(`triggerRulePolicy`)。`MQTT_FORWARD` 入站数据落库后照常进联动。
- 定时任务由 `RuleTimingJobSynchronizer` 在规则 / 条件增删改时先删后建。
- 单条规则评估失败不抛出(抛了会 MQ 重投、重放动作)。

## 触发索引(事件 → 候选规则)

`RuleTriggerIndexService`(读)+ `RuleConditionIndexLoader`(桶 miss 时回源,`conditionScheme LIKE product` 粗筛后内存精确匹配)。

- 桶:产品桶(条件设备 = `all`)、设备桶、属性桶 `…:property:{类型}:{产品}:{all|设备}:{serviceCode.propertyCode}`、跨设备兜底桶 `…:cross:{类型}:{产品}`。属性集合为空时退回产品桶 ∪ 设备桶。空结论写 `__empty__` 占位。
- 纯 TTL 一致,增删改不主动失效(`RuleTriggerCacheKeys`):索引桶 `INDEX_BUCKET_TTL` 5 分钟 + 进程内 `thinglinks.rule.trigger.index-local-cache-seconds`(默认 30,置 0 只走 Redis,可热改);规则详情 `DETAILS_TTL` 60 秒 + 编译产物 `COMPILED_RULE_CACHE_TTL_MS` 10 秒。
- 生效时间(开发分支):新规则最长约 **5.5 分钟**(桶 5 分钟 + 进程内 30 秒);已在桶里的规则改阈值、动作或停用再启用约 70 秒;定时触发不走索引。

### 新规则不生效、冷却不断顺延:开发分支已修复

商业版 1.0.9 / 开源版 1.5.0 开发分支已修。已发布的开源版 1.4.0、商业版 1.0.8(util 1.0.8.3)仍有这两个缺陷。官网场景联动页仍按旧行为描述。

| 缺陷 | 旧版本怎么绕过 |
| --- | --- |
| `readBucketFromRedis` 每次读桶都续期:设备上报间隔小于 5 分钟时,新建 / 新启用 / 改了触发对象的规则一直不生效 | 目标设备(「全部设备」时为该产品所有设备)停报 5 分钟以上;或删该产品的 `rule_trigger_index:bucket:*` 桶再等 30 秒。桶在 Redis,重启 rule 没用 |
| `BaseRedis.incr` 每次重设 TTL:冷却中条件再次成立就重新计时,`LEVEL` 规则持续异常只执行第一次;防抖窗口变成「相邻两次间隔不超过 T 秒」 | 告警类规则用 `EDGE` + 短冷却;需要定期重复提醒的场景在旧版本做不到 |

修复提交:商业版 cloud `84ae0b69c` 与 util `f4bbb54`(两个要一起发,只更新 cloud 时冷却和防抖仍顺延);开源版 `934c2306`、`c8b22ca1`。`incrBy` 未改。实测(2026-12-20 商业版开发环境):30 秒一报不停报,新规则启用 4 分 17 秒后首次触发,60 秒冷却下连续 5 次各隔 60 秒;防抖窗口只跑过单元测试。

## 条件与五道闸

条件类型 `ConditionTypeEnum`(策略在 `service/execution/policy/`):0 `DevicePropertiesPolicy`(唯一强类型 `conditionScheme`)· 1 `TimingTriggerPolicy`(直接执行动作,不过边沿与冷却)· 2 `DeviceActionTriggerPolicy` · 3 自定义 API(无实现,保存拒绝;存量数据运行期跳过并记 error)。

- `conditionScheme` 一律经 `RuleConditionSchemeParser` 解析(直接 `JSON.parseArray` 会得到空壳条件,不报错也不触发)。`"all"` 是字面量,不展开。
- 保存属性条件还过 `RuleConditionThingModelValidator`:属性不存在、数值阈值非法或超量程直接拒绝;拿不到物模型、阈值留空、int 填小数放行。
- 取值方向相反:`rule.status` 1 = 启用;`rule_condition.status` 和 `anti_shake` 是 **0 = 启用**。

求值顺序:防抖 → 持续时长 → 边沿 → 冷却 → 动作。

| 闸 | 类 | 官网没写的点 |
| --- | --- | --- |
| 防抖 | `AntiShakeCounterService` | 计评估次数,满次数后计数清零;未配置零 Redis 操作 |
| 持续时长 | `ConditionDurationService` | 字段是条件组 `durationSeconds`,必须带组 uuid;Redis 故障按未达标 |
| 边沿 | `ConditionEdgeStateService` | 条件级 `triggerMode`(`LEVEL` 默认 / `EDGE`),存在 `anti_shake_scheme`;状态 TTL 24h,设备静默超过 24h 后会再触发一次;先记录边沿后判冷却,冷却期内的上升沿不补发 |
| 冷却 | `ActionCooldownService` | 取 `appointContent.frequency`,缺省 60s;代码预留的 `cooldownSeconds` 在 `AppointEffectiveTimeDTO` 里没有字段,配了无效;key 按 (规则, 条件类型, 设备) |
| 生效窗口 | `RuleEffectiveWindowChecker` | `effectiveType=1` |

下降沿自动结单:`RuleAlarmRecoveryService.resolveOnRecovery`,只有 `EDGE`。

## 当前版本限制

两版开发分支仍在。操作层面的说明官网场景联动页已写,这里只给代码原因:

| 现象 | 原因 |
| --- | --- |
| 条件组之间的「或」不起作用 | 组与组恒为「与」;第 N 组前的连接符存进该组 `logicalOperator`,决定**组内**与 / 或;组内条件间的连接符后端不读 |
| 「介于 / 不介于」结果错 | 界面只给一个值,`compareBetween` 要两个:介于恒不成立,不介于恒成立 |
| int 属性阈值带小数恒不成立 | 转 Long 失败退回字符串(日志 `Data type conversion failed for value`、`Error during comparison`) |
| 「持续 N 秒」保存不上 | 前端 `save.vue` 组装条件组漏了 `durationSeconds`;接口写入的值在控制台重存后丢失 |
| `EDGE` 误判恢复、提前结单 | 防抖(count > 1)未攒够的评估按「不成立」;多属性条件本次只上报一个时同样 |
| 定时间隔被取整 | `ConditionCronUtil` |

## 动作与执行日志

- `COMMAND`(0):走 `processDeviceCommands`;记成功不代表发出,单台发送失败只写进 `device_command.status`,目标设备不在缓存时一条不发也返回成功;调用抛错 / 超时才记失败。
- `ALERT`(1):`RuleAlarmRecordService.triggerDeviceAlarm`。`FORWARD`(2):未实现,日志 `FORWARD action is not implemented yet`。
- 动作成败写 `rule_action_execution_log.result`;规则级 `rule_execution_log.status` 写死已完成。
- 三张日志表的 `start_time` / `end_time` 是 `datetime(3)`(升级脚本:商业版 `docs/db/mysql/1.0.9/tenant-schema.sql`,开源版 `V1.5.0__apply_schema.sql`;改列要重建表)。顺序看 `extendParams.seq`,不要按主键或时间戳排。
- 是否落库由 `ExecutionLogBuffer.hasOutcome()` 决定,写死在 `ExecutionLogEventPublisher.flushBuffer`,没有开关;要看未命中过程只能改代码。
- 清理任务 `sceneExecutionLogCleanupJobHandler`(`thinglinks-iot-executor` 的 `RuleJob`)要人工建,参数 `{"retentionDays":N}`,缺省 90,允许 7–3650。
- 日志:评估过程是 DEBUG(`[ActionCooldown] suppressed`);唯一的 INFO 是 `[RuleAction] executed`。

## 排查「规则没触发」(官网检查表之外)

1. `RuleTriggerEventConsumer` 调 DEBUG,持续出现 `no property rules` / `no action rules` = 索引里没有规则(旧版本见上表;该设备已有别的规则时不打这两条)。
2. 跨报文的多属性 AND 不会成立:事件内只含本次报文的值。
3. 有 `rule_alarm_record` 只证明触发过,不证明通知送达。

端点(经网关 `/rule`):`/rule` · `/ruleCondition` · `/ruleConditionAction` · `/ruleExecutionLog`。`/ruleInstance` 只有增删改查,运行时不读。MCP 只读:`RuleMcpFacade` → `/inner/mcp/rule/*`。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19/20,官网比对 2026-12-22;两处修复对照 cloud `84ae0b69c`、util `f4bbb54`、开源版 `934c2306` / `c8b22ca1`(`feature/2026.12-feature-syncCode` / `feature/202612_v1.5`)。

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
- `TIMING_TRIGGER` 的规则由 `RuleTimingJobSynchronizer` 在规则 / 条件增删改时自动在调度中心重建任务(先删后建,任务名 `【Scene linkage rule】{规则标识}`)。没有设备事件的属性条件、跨设备条件才读 `DeviceLatestSnapshotService` 快照。

## 触发索引(事件 → 候选规则)

`RuleTriggerIndexService`(读)+ `RuleConditionIndexLoader`(桶 miss 时回源):

- 桶:产品桶(条件设备 = `all`)、设备桶、**属性桶** `…:property:{类型}:{产品}:{all|设备}:{serviceCode.propertyCode}`、**跨设备兜底桶** `…:cross:{类型}:{产品}`。候选 = 本次上报属性对应的属性桶 ∪ 兜底桶;属性集合为空时退回产品桶 ∪ 设备桶。
- 回源用 `rule_condition` 的 `conditionScheme LIKE product` 粗筛 + 内存精确匹配,只在桶 miss 时发生。
- **设计上是纯 TTL 一致**,规则增删改不主动失效任何缓存(`RuleTriggerCacheKeys`);但索引桶的 TTL 会被读取续期,实际到不了期:
  - 哪些规则是候选:Redis 索引桶 `INDEX_BUCKET_TTL` = **5 分钟** + 进程内缓存 `thinglinks.rule.trigger.index-local-cache-seconds`(`RuleTriggerProperties`,默认 30 秒,置 0 只走 Redis,可热改);
  - 规则内容:Redis 详情 `DETAILS_TTL` = 60 秒 + 编译产物 L1 `RuleServiceImpl.COMPILED_RULE_CACHE_TTL_MS` = 10 秒。
  - ⚠️ **已知缺陷(商业版 1.0.8 与 1.0.9;开源版已发布的 1.4.0 与 1.5.0 开发分支)**:`readBucketFromRedis` 每次读桶后都无条件 `cachePlusOps.expire(bucketKey)`,而查库的 loader 只在 key 不存在时执行(空结论也写 `__empty__` 占位)。桶内容因此停在第一次读到时的样子,直到**连续 5 分钟没人读这个桶**。
    - 不生效:设备上报间隔小于 5 分钟时,新建 / 新启用的规则、改触发产品 / 设备 / 属性、给已有规则的设备再加规则。条件选「全部设备」时用产品桶,该产品任一设备在报都会续期;设备动作触发是同一套桶。
    - 会生效:绑定的设备(「全部设备」时为该产品所有设备)停报 5 分钟以上再恢复、设备此前没上报过、上报间隔本来就大于 5 分钟。2026-12-20 商业版开发环境实测:30 秒一报的设备持续越限 15 分钟不触发,停报到桶过期后第一条上报即触发。
    - 不想停报就删该产品的 `rule_trigger_index:bucket:*` 桶(product / device / property / cross 都删),再等进程内缓存过期(30 秒)。桶在 Redis 里,重启 rule 没用。
    - 待合入的修复:桶只在回源后设 TTL;util 的 `incr` 不再续期,冷却与防抖窗口按时结束。商业版是 `hotfix/2026.12-rule-trigger-ttl`,cloud `84ae0b69c` 与 util `f4bbb54` **两个要一起发**(只更新 cloud 时冷却和防抖窗口仍会顺延);开源版是 `fix/rule-trigger-ttl`(`934c2306`、`c8b22ca1`),基于 1.5.0 开发分支,两处主代码与商业版相同。1.4.x 没有修复分支,按上面的办法处理。修复后新规则也不是立即生效,最长约 5.5 分钟(桶 5 分钟 + 进程内缓存 30 秒)。2026-12-20 商业版开发环境用这一组实测:设备 30 秒一报、不停报,新规则启用 4 分 17 秒后首次触发,60 秒冷却下连续 5 次都隔 60 秒执行;防抖窗口没有单独实测,开源版只跑过单元测试。
  - 已在桶里的规则改阈值、动作或停用再启用约 70 秒生效(详情 60 秒 + L1 10 秒);定时触发不走索引。
- `conditionScheme` 一律经 `RuleConditionSchemeParser` 解析(直接 `JSON.parseArray` 会把坏 scheme 解析成空壳条件,不报错也不触发)。`"all"` 是字面量,不展开成设备清单。

## 条件类型(`ConditionTypeEnum` → `service/execution/policy/`)

| 值 | 类型 | 策略 |
| --- | --- | --- |
| 0 | `DEVICE_PROPERTIES_TRIGGER` 设备属性 | `DevicePropertiesPolicy`(唯一强类型 `conditionScheme`) |
| 1 | `TIMING_TRIGGER` 定时 | `TimingTriggerPolicy`:到点直接执行动作,**不判断任何条件**,也不过边沿与冷却 |
| 2 | `DEVICE_ACTION_TRIGGER` 设备动作 | `DeviceActionTriggerPolicy`;「设备离线」是组合值(DISCONNECT / CLOSE / KICKED / HEART_TIMEOUT / ERROR 任一) |
| 3 | `CUSTOM_API_TRIGGER` 自定义 API | **无实现**:保存时按 `SUPPORTED_COLLECTION` 拒绝;存量数据运行期跳过该条件并记 error |

属性条件保存时还会过 `RuleConditionThingModelValidator`:属性在物模型里不存在、数值属性的阈值不是合法数字或落在量程外,都直接拒绝(量程来自 link 侧必填的 `min`/`max`,见 `thing-model.md`);拿不到物模型、阈值留空、int 属性填小数都放行。

查库注意取值方向相反:`rule.status` 是 1 = 启用,`rule_condition.status` 和 `anti_shake` 是 **0 = 启用**。

## 五道闸(求值顺序:防抖 → 持续时长 → 边沿 → 冷却 → 动作;另有生效窗口)

| 闸 | 类 | 要点 |
| --- | --- | --- |
| 防抖 | `AntiShakeCounterService` | 累计满 count 次评估才取值比较一次(取首条或末条),之后计数清零。计的是**评估次数,不是条件成立次数**;计数键每次 `incr` 都续期,实际窗口是「相邻两次间隔不超过 T 秒」。未配置零 Redis 操作 |
| 持续时长 | `ConditionDurationService` | 条件组 `durationSeconds`:整组连续成立 N 秒才算成立,中断从头计;配了必须有组 uuid。Redis 故障按**未达标**处理。**控制台目前存不进这个字段**(见「当前版本限制」) |
| 边沿 | `ConditionEdgeStateService` | 条件级 `triggerMode`:`LEVEL`(默认,成立即放行)/ `EDGE`(只在「不成立 → 成立」放行一次,回落后重新武装);配在 `anti_shake_scheme`,与防抖开关解耦。Redis 故障按**上次不成立**处理(宁可多报) |
| 冷却 | `ActionCooldownService` | 动作最小间隔取 `appointContent.frequency`(控制台「执行频率/动作冷却」),缺省 **60s**;代码预留的 `cooldownSeconds` 在当前 util 的 `AppointEffectiveTimeDTO` 里没有字段,配了不起作用。key 按 (规则, 条件类型, 设备)。**冷却中条件再次成立会重新计时**(见「当前版本限制」) |
| 生效窗口 | `RuleEffectiveWindowChecker` | `effectiveType=1` 按周几 + 时段,可跨天(星期按当前时刻判断,周五 22:00 到周六 06:00 要同时勾周六);解析失败放行;用**服务端时区** |

边沿与冷却不是二选一:值在阈值附近抖动会反复跨越边沿,仍要冷却兜住。告警类规则建议 `EDGE`,一次异常一条告警;**只有 `EDGE` 的下降沿会自动结单**(`RuleAlarmRecoveryService.resolveOnRecovery`,见 `rule-alarm.md`),`LEVEL` 模式的告警只能人工处理。边沿状态 TTL 24h,设备静默超过 24h 后下一次成立会再触发一次。边沿先记录、冷却后判断:冷却期内的上升沿被跳过,**不会补发**。

## 当前版本限制(商业版 1.0.9 / 开源版 1.5.0 开发分支,两版 rule / condition-starter / 联动页面代码相同)

新规则不生效见上「触发索引」。标「实测」的在 2026-12-20 商业版开发环境跑过,其余只有代码依据:

- **冷却不断顺延**(实测;开源版 1.4.0 依赖的 util 1.0.8.3 同样如此):`BaseRedis.incr` 每次都重设 TTL。`LEVEL` 模式下上报间隔小于冷却时间时,异常持续多久都只执行第一次,不会按冷却间隔重复提醒(实测冷却 60 秒、连续越限 4 分 20 秒,全程被压住)。
- **条件组之间的「或」不起作用**:组与组恒为「与」;界面上第 N 组前面的连接符存进第 N 组的 `logicalOperator`,决定的是**该组内部**用与还是或;组内条件之间的连接符后端不读。要表达「或」就建两条规则。
- **「介于 / 不介于」不能用**:界面只给一个参数值,`compareBetween` 要两个,介于恒不成立、不介于恒成立。区间用「大于等于」加「小于等于」两个条件。
- **int 属性的阈值必须是整数**:`28.5` 能保存,比较时转 Long 失败退回字符串,等于和大小比较恒不成立(日志 `Data type conversion failed for value`、`Error during comparison`)。decimal 不受影响。
- **「持续 N 秒」保存不上**:前端 `save.vue` 组装条件组时漏了 `durationSeconds`;接口写入的值,在控制台重新保存后也会丢。
- **`EDGE` 会误判恢复**:搭配防抖(count > 1)时,未攒够次数的评估按「不成立」处理;多属性条件只上报其中一个属性时同样如此。结果是告警提前自动结单、随后重复告警。`EDGE` 规则不要开防抖,也不要依赖跨报文的多属性。
- **定时间隔向下取整**(`ConditionCronUtil`):90 秒变每 1 分钟,5400 秒变每 1 小时,45 秒变每分钟的 0 秒和 45 秒。只填能整除的值;300 秒实测准点。
- **离线告警有延迟**(实测):设备突然断电、TCP 没关闭时,保活 90 秒的设备约 3.5 分钟后才产生 CLOSE 事件;正常断开立即触发。

## 动作(`RuleActionTypeEnum`)

| 值 | 动作 | 落到哪 |
| --- | --- | --- |
| 0 | `COMMAND` 命令下发 | 走普通命令链路(`processDeviceCommands`),`serial` / `parallel` 都是顺序逐条发、不看前一条结果。**记成功不代表发出去了**:单台发送失败只写进 `device_command.status`,目标设备不在缓存时一条不发也返回成功;调用本身抛错 / 超时才记失败 |
| 1 | `ALERT` 告警 | `RuleAlarmRecordService.triggerDeviceAlarm` → 先写 `rule_alarm_record` 再按告警渠道(钉钉 / 企业微信 / 飞书 / 站内信)下发;渠道、模板与失败原因见 `rule-alarm.md` |
| 2 | `FORWARD` 数据转发 | **未实现**,监听器显式报错(日志 `FORWARD action is not implemented yet`)—— 外推数据用数据桥接(`data-bridge.md`) |

动作结果以监听器是否抛异常为准,写入 `rule_action_execution_log.result`;规则级 `rule_execution_log.status` 写死为已完成,不反映动作成败。`rule_alarm_record` 只证明触发过,**不证明通知送达**。

## 执行日志

- 三张表 `rule_execution_log` / `rule_condition_execution_log` / `rule_action_execution_log`,`start_time` / `end_time` 是 **`datetime(3)`** 毫秒精度(商业版升级脚本 `docs/db/mysql/1.0.9/tenant-schema.sql` 第 3 节,开源版 `V1.5.0__apply_schema.sql`;改列精度要重建表,大表挑窗口)。
- **只落「真的发生了什么」**:`ExecutionLogBuffer.hasOutcome()` = 执行了动作或评估异常;未命中的评估一行不写(判据写死在 `ExecutionLogEventPublisher.flushBuffer`,没有开关)。
- 顺序看 `extendParams.seq`(规则级固定 0),不要按主键或时间戳排;异步入库池满了丢最老的,日志可丢但不反压主链路。
- 评估过程日志是 DEBUG;线上唯一的 INFO 是动作真正执行时的 `[RuleAction] executed`。
- 清理任务**要人工在调度中心建**(执行器 `thinglinks-iot-executor`,`RuleJob`):`sceneExecutionLogCleanupJobHandler`(桥接轨迹对应 `bridgeTraceCleanupJobHandler`,见 `data-bridge.md`),参数 `{"retentionDays":N}`,缺省 90,只允许 7–3650,按分片遍历全部租户,建议每天凌晨。

## 排查:「规则为什么没触发」

1. mqs 有没有发事件:`thinglinks.mqs.bridge.enabled`;设备数据有没有写库成功(THING_MODEL 只在写库成功后发,见 `device-data.md`)。
2. rule 有没有收到:`thinglinks.rule.trigger.enabled`、消费组 `CID_THINGLINKS_DEVICE_EVENT_RULE_TRIGGER` 的 lag。
3. 新建 / 新启用的规则、设备又一直在上报:先按「触发索引」的已知缺陷处理(停报 5 分钟以上或删索引桶)。确认办法:把 `RuleTriggerEventConsumer` 调到 DEBUG,持续出现 `no property rules` / `no action rules` 就是索引里没有规则(该设备已有别的规则时不会打这两条,直接按缺陷处理)。
4. 五道闸:生效窗口、防抖没攒够、持续时长没稳住、边沿模式下仍处于「已成立」、冷却窗口内(DEBUG `[ActionCooldown] suppressed`);再对一遍「当前版本限制」里的条件写法。
5. 条件属性这次上报没带值:事件内值只含本次报文命中的服务与属性,**跨报文的多属性 AND 不会成立**。
6. 查不到执行日志 ≠ 规则没跑 —— 未命中本来就不落库;要看过程只能临时改 `flushBuffer` 判据并重新发布。
7. 动作记成功但设备没反应:`COMMAND` 看下发记录 / 响应记录(见 `downlink-command.md`)。告警没收到:先看动作执行日志里 ALERT 那一步(告警规则不存在会让动作失败、不写记录),再按 `rule-alarm.md` 的排查顺序查 —— 有 `rule_alarm_record` 也不代表发出去了。

端点(经网关 `/rule`):`/rule` · `/ruleCondition` · `/ruleConditionAction` · `/ruleExecutionLog`;告警相关(`/ruleAlarm*`、`/ruleNotification`、`/ruleDashboardStats`)见 `rule-alarm.md`。`/ruleInstance`(`rule_instance`,带 `flowId` / `flowData`)只有增删改查,运行时不读,只被看板计数。MCP 只读 `RuleMcpFacade` → `/inner/mcp/rule/*`(`listRules` / `listRuleConditions` / `listAlarmRecords` / `getRuleTriggerStats`)。

---

> 📌 **最后核对**:2026-12-20,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode` `2faf2f0bb`)与开源版 `thinglinks`(`feature/202612_v1.5` `824e1c78`)rule / mqs / link 命令代码一致(rule 只差插件安装 `PluginInfoServiceImpl`);util 对照 `thinglinks-util-pro` `200b9e1` 的 cache / condition / tds starter,前端对照 `thinglinks-web-pro` `a5d4937a`。触发索引与计数 TTL 另对照开源版 `v1.4.0`、商业版 cloud 与 util 的 `1.0.8`。实测来自文档站 2026-12-20 商业版开发环境。`RuleTriggerEventConsumer` 类注释与 README 写「PUBLISH + RAW 跳过」,实际代码把它路由到设备动作触发,以代码为准。

# 告警与通知(告警规则 · 渠道 · 告警记录 · 自动结单)

规则**怎么触发**、什么时候执行 `ALERT` 动作见 [scene-linkage.md](scene-linkage.md);本篇写动作执行之后的事:告警规则与渠道怎么配、告警记录怎么落、通知怎么发、记录怎么流转,以及「告警没收到」怎么查。代码在 `thinglinks-rule`(`service/alarm/`、`alarm/controller/`),发送能力借 `thinglinks-base` 的消息模块。两版代码一致(含 base 消息发送)。

## 数据模型

| 表 / 类 | 是什么 | 要点 |
| --- | --- | --- |
| `rule_alarm` / `RuleAlarm` | 告警规则 | `alarm_identification` 由服务端雪花生成(入参值会被覆盖);`alarm_scene` / `level` 是字典码(`RULE_ALARM_SCENE` / `RULE_ALARM_LEVEL`);`alarm_channel_ids` 逗号分隔的渠道 id;`status` 启用状态 |
| `rule_alarm_channel` / `RuleAlarmChannel` | 告警渠道 | `channel_type`(下表)+ `channel_config`(JSON)+ `status`(`AlarmChannelStatusEnum`:0 停用 / 1 启用) |
| `rule_alarm_record` / `RuleAlarmRecord` | 告警记录 | `handled_status`(0 待处理 / 1 处理中 / 2 已解决)、`occurred_time`、处理 / 解决时间与备注、`content_data`(渲染后的文案)。**没有设备字段**,设备信息只在文案里 |
| `RuleNotificationController` | 通知模板变量 / 预览 | 只有接口,没有 `rule_notification` 表;通知真正落在 base 的 `extend_msg` / `extend_notice` |

## 渠道(`AlarmChannelTypeEnum`)

保存 / 修改渠道时 `RuleAlarmChannelServiceImpl.normalizeAndValidateChannelConfig` 校验 `channel_config`:

| 值 | 渠道 | `channel_config` 必填 | 发送方式 | 接收人类型 |
| --- | --- | --- | --- | --- |
| 0 | 钉钉 | `token`、`secret` | base 模板 `DINGTALK_ALARM`,`msgType=MARKDOWN` | `PHONE`(@ 手机号)/ `ALL` |
| 1 | 企业微信 | `token` | base 模板 `WECHAT_ALARM`,`MARKDOWN` | 同上 |
| 2 | 飞书 | `token`、`appId`、`appSecret` | base 模板 `FS_ALARM`,`TEXT` | 同上 |
| 3 | 站内信 | 可空,规整为 `remindMode`(01 待办 / 02 预警(默认)/ 03 提醒)、`target`(01 页面(默认)/ 02 弹窗 / 03 新窗口)、`autoRead`、`url`、`recipientList`(员工 id) | `MsgFacade.publish`,作者「规则引擎」 | `EMPLOYEE` |

三个机器人模板是平台级 `def_msg_template` 行(开源版基线 `docs/db/mysql/default/baseline/thinglinks_ds_c_defaults.sql` 预置,商业版仓内只有升级脚本,核对默认库);base 先查租户库同 code 模板再回落默认库。机器人消息类型是 rule 侧写死的,通知模板里的 `format` 不会改变它。

## ALERT 动作 → 记录 → 通知(`RuleAlarmRecordServiceImpl.triggerDeviceAlarm`)

1. `RuleConditionActionEventListener.onAlertActionEvent` 用 `RuleNotificationTemplateService.parseActionConfig` 解析动作内容:v2 是 `RuleAlarmActionConfigDTO`(`alarmIdentification`、全局 `recipients`、按渠道的 `channelTemplates`);旧格式 `{alarmIdentification, atPhone, contentData}` 自动升级(`atPhone` 拆成 `PHONE` 接收人);整段解析不了就把原文当 `contentData`。
2. 按 `alarmIdentification` 取告警规则,**取不到直接抛异常 → 动作记失败**。**不看 `rule_alarm.status`**:停用告警规则拦不住通知,要停就停联动规则或渠道。
3. 选渠道:`alarm_channel_ids` 对应的渠道里取 `status=1` 的;动作配了 `channelTemplates` 时只留其中启用的渠道类型。`alarm_channel_ids` 为空时查询不带 id 条件,会取到**租户下全部渠道**(创建接口不强校验该字段,修改接口才要求非空)。
4. 逐渠道渲染:有同类型的启用模板用它,否则用默认模板(标题 `【告警】${alarm.name}`);接收人取「渠道模板 `recipients`」,为空再取动作全局 `recipients`。单渠道渲染失败只记 `Failed to render alarm notification`。
5. **先写记录**:`rule_alarm_record` 一条,`PENDING`,`content_data` = 第一条渲染结果,`remark` 固定为 `Alarm triggered and notification sent.`(不代表真的发出);`created_by` / `created_org_id` 取自告警规则,数据范围按告警规则的所属机构。
6. 有条件维度时把记录 id 记进 Redis(`rule_alarm_open_record`,key = 规则:条件类型:设备,TTL 24h 与边沿状态相同),供恢复时结单。
7. 逐渠道发送,单个失败只记 `Failed to send alarm notification`,**不重试、不回写记录**:
   - 机器人:没有任何 `PHONE` / `ALL` 接收人且没勾 @所有人 → 跳过(`Skip alarm robot notification because recipient list is empty`);否则 `MsgFacade.sendByTemplate`(cloud 走 base `/inner/extendMsg/sendByTemplate`),base 写 `extend_msg` 后在事务提交后**异步**调用对应策略(`DingtalkSmsMsgStrategyImpl` 等)。
   - 站内信:动作里的 `EMPLOYEE` 接收人优先,没有再用渠道 `recipientList`;都空则跳过(`Skip site alarm notification ...`)。base 按员工 id 写 `extend_notice` 并 WebSocket 推送,员工 id 必须是数字。

整个过程在联动消费线程里同步执行(Spring 事件,无 `@Async`),耗时计入动作耗时;告警层**没有去重 / 抑制**,每执行一次 ALERT 就新开一条记录,防刷靠联动的边沿与冷却(见 scene-linkage「五道闸」)。

## 通知模板与变量

- `GET /ruleNotification/variables` 列变量,`POST /ruleNotification/preview` 用样例值预览;占位符 `${key}`,未知 key 原样保留。
- 变量:`rule.name / identification / executionId`、`alarm.name / identification / scene / level`、`product.name / identification`、`device.name / identification`、`trigger.time / actionType / payloadKind / rawMessage`、`link.ruleUrl / executionLogUrl`,另有 `tenant.id`。设备 / 产品名称从 link 缓存补。
- **运行时变量以预览样例为底**(`buildRuntimeVariables` 从 `defaultPreviewVariables()` 开始):取不到的值会显示样例,如设备名 `测试普通设备01`、产品名 `全志F135水晶球`。定时触发(没有设备事件)、手工触发、设备缓存 miss 时都会出现;模板里慎用 `device.*`。
- 链接拼 `thinglinks.console-url`(Nacos `thinglinks-rule-server.yml`:`${THINGLINKS_CONSOLE_URL:}`),不配就是相对路径 `/#/engine/linkage/save?id=...`,群机器人里点不开;`link.executionLogUrl` 目前与规则详情地址相同。

## 记录处理与自动结单

- 人工:`PUT /ruleAlarmRecord/handleOrSolveAlarmRecord`(`id`、`handledStatus`、`handleNotes` 必填)。1 写 `handled_time` / `handling_notes`;2 写 `resolved_time` / `resolution_notes`;传 0 不改字段;传 0/1/2 以外的值会空指针。没有强制的状态先后顺序。
- 自动(`RuleAlarmRecoveryService`):**只有 `EDGE` 模式**的下降沿(条件从成立变不成立,如设备重新上线)才结单,由 `DevicePropertiesPolicy` / `DeviceActionTriggerPolicy.applyEdgeGate` 调用;写 `RESOLVED` 与备注「触发条件已恢复，系统自动结单」,已是 `RESOLVED` 的不覆盖。按 (规则, 条件, 设备) 记 id,不会误结同一告警规则下其它设备的告警。`LEVEL` 模式、定时触发、手工触发都不会自动结单。`EDGE` 搭配防抖(count > 1)或跨报文的多属性条件会误判恢复、提前结单(见 scene-linkage「当前版本限制」);Redis 记不下或 24h 过期只是失去自动结单,记录留给人工处理。
- 没有告警记录清理任务(iot 执行器只有执行日志与桥接轨迹两个清理 Handler,见 [job-scheduling.md](../system/job-scheduling.md));`rule_alarm_record` 基线只有主键索引,大表按时间窗查询会慢,加索引前核对当前 DDL。

## 入口

| 入口 | 用途 |
| --- | --- |
| `/ruleAlarm`、`/ruleAlarmChannel`、`/ruleAlarmRecord`(经网关 `/rule`) | 增删改查 + 分页,分页分别开数据范围 `rule_alarm` / `rule_alarm_channel` / `rule_alarm_record`;删除渠道不检查是否被引用 |
| `POST /ruleAlarmRecord/triggerDeviceAlarmNotification` | 手工触发(旧参数 `DeviceAlarmNotificationRequestParam`:`alarmIdentification` / `atPhone` / `contentData`),没有规则上下文 |
| `GET /ruleDashboardStats/assetSummary` | 规则 / 实例 / 插件 / 脚本 / 告警规则 / 告警记录总数 + 最近 30 条待处理或处理中记录(租户全量,不走数据范围);`/bridgeSummary` 是桥接统计 |
| MCP `get_alarm_records` → `RuleMcpFacade.listAlarmRecords` → `/inner/mcp/rule/listAlarmRecords` | 只读,`days` 默认 7 / 上限 90,`limit` 默认 20 / 上限 100,场景 / 等级 / 状态回显中文;北向同款 `/inner/ruleOpen/listAlarmRecordsByNorthbound` |

## 排查「告警没收到」

1. 看执行日志的动作步骤(见 scene-linkage「执行日志」):ALERT 失败 = 动作抛了异常,常见是告警规则被删 / `alarmIdentification` 为空 / `alarm_channel_ids` 有非数字;步骤输出里的 `alarm` 摘要给出解析到的告警标识、接收人数、渠道模板数。没有 ALERT 步骤 = 规则没走到动作,回 scene-linkage 查触发。
2. 动作成功就一定有 `rule_alarm_record`(先写记录后发送)。按 `alarm_identification` + `occurred_time` 查;记录里没有设备列,按设备找只能搜 `content_data`。
3. 有记录没消息:rule 日志找 `Skip alarm robot notification` / `Skip site alarm notification` / `Failed to send alarm notification`;再看渠道 `status`、动作 `channelTemplates` 是否把该渠道类型排除了、渠道是否已删除、机器人有没有配 `PHONE` 接收人或 @所有人。
4. rule 侧调用成功但群里没有:base 侧异步发送,结果不回传。查租户库 `extend_msg`(`template_code` = `DINGTALK_ALARM` 等,`status` WAITING / SUCCESS / FAIL)与 `extend_interface_logging`(`status` 01 初始化 / 02 成功 / 03 失败,`error_msg`);站内信查 `extend_notice`。
5. 文案里是样例设备名、链接点不开:见上「通知模板与变量」。
6. 告警刷屏:告警层不去重,给联动条件配 `EDGE` + 冷却;要恢复后自动结单也必须用 `EDGE`。反过来,`LEVEL` + 冷却**不会**在异常持续期间定期重复提醒:冷却每次命中都重新计时(商业版 1.0.8 与 1.0.9 / 开源版 1.4.0 与 1.5.0 开发分支,修复待合入)。

---

> 📌 **最后核对**:2026-12-19(误判恢复与冷却顺延两处 2026-12-20 对照 cloud `2faf2f0bb`、util-pro `200b9e1`、开源版 `824e1c78`;`EDGE` 自动结单在同日商业版开发环境实测),商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)rule / base 消息模块 / thinglinks-ai 告警工具,与开源版 `thinglinks`(`feature/202612_v1.5`)`thinglinks-cloud` 逐文件比对一致;机器人模板种子取自开源版基线 SQL。

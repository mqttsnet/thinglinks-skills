# 告警与通知(告警规则 · 渠道 · 记录 · 自动结单)

> 官网:[告警规则与记录](https://thinglinks.mqttsnet.com/guide/alarm.md)、[告警渠道](https://thinglinks.mqttsnet.com/guide/alarm-channels.md)、[告警机制与渠道扩展](https://thinglinks.mqttsnet.com/develop/business/iot/alarm.md)。本篇只写官网没有的代码细节。

触发侧见 [scene-linkage.md](scene-linkage.md)。代码在 `thinglinks-rule`(`service/alarm/`、`alarm/controller/`),发送借 `thinglinks-base` 消息模块。

## 表与类

| 表 | 要点 |
| --- | --- |
| `rule_alarm` | `alarm_identification` 服务端雪花生成(入参被覆盖);`alarm_scene` / `level` 是字典码 `RULE_ALARM_SCENE` / `RULE_ALARM_LEVEL`;`alarm_channel_ids` 逗号分隔 |
| `rule_alarm_channel` | `channel_type`(`AlarmChannelTypeEnum`:0 钉钉 / 1 企业微信 / 2 飞书 / 3 站内信)+ `channel_config` JSON + `status`(0 停用 / 1 启用) |
| `rule_alarm_record` | `handled_status`、`content_data`(渲染后的文案);没有设备字段;基线只有主键索引 |
| 通知 | 没有 `rule_notification` 表;落在 base 的 `extend_msg` / `extend_notice` |

- `channel_config` 由 `RuleAlarmChannelServiceImpl.normalizeAndValidateChannelConfig` 校验:钉钉 `token`+`secret`;企业微信 `token`;飞书 `token`+`appId`+`appSecret`;站内信可空,规整为 `remindMode`(缺省 02)、`target`(缺省 01)、`autoRead`、`url`、`recipientList`(员工 id)。
- 机器人模板是 `def_msg_template` 的 `DINGTALK_ALARM` / `WECHAT_ALARM`(MARKDOWN)、`FS_ALARM`(TEXT);消息类型由 rule 写死,通知模板的 `format` 改不了。base 先查租户库同 code 模板,再回落默认库。开源版基线 `thinglinks_ds_c_defaults.sql` 预置;商业版仓内只有升级脚本。

## ALERT 动作内部(`RuleAlarmRecordServiceImpl.triggerDeviceAlarm`)

- 入口 `RuleConditionActionEventListener.onAlertActionEvent` → `RuleNotificationTemplateService.parseActionConfig`:v2 是 `RuleAlarmActionConfigDTO`;旧格式 `{alarmIdentification, atPhone, contentData}` 自动升级;整段解析不了则原文当 `contentData`。
- 按 `alarmIdentification` 取不到告警规则 → 抛异常,动作记失败,不写记录。
- **`alarm_channel_ids` 为空时查询不带 id 条件,会发到租户下全部启用渠道**(创建接口不强校验,修改接口才要求非空)。
- 接收人:渠道模板 `recipients` 优先,空则取动作全局 `recipients`。机器人没有 `PHONE` 接收人且没勾 @所有人 → 跳过;站内信动作里的 `EMPLOYEE` 优先,再取渠道 `recipientList`。
- 记录的 `created_by` / `created_org_id` 取自告警规则,数据范围按告警规则所属机构。
- 整个过程在联动消费线程同步执行,耗时计入动作耗时;告警层不去重。

## 通知变量

- `GET /ruleNotification/variables`、`POST /ruleNotification/preview`。
- **取不到值时显示预览样例,不是保留占位符**:`buildRuntimeVariables` 以 `defaultPreviewVariables()` 打底,定时 / 手工触发、设备缓存 miss 时会出现 `测试普通设备01`、`全志F135水晶球` 这类假名。只有未知 key 原样保留。
- 链接前缀 `thinglinks.console-url`(`THINGLINKS_CONSOLE_URL`),不配就是相对路径,群里点不开;`link.executionLogUrl` 目前与规则详情地址相同。

## 记录处理与自动结单

- `PUT /ruleAlarmRecord/handleOrSolveAlarmRecord`:`handledStatus` 传 0 不改字段,传 0/1/2 以外会空指针;没有强制状态顺序。
- 有条件维度时记录 id 进 Redis `rule_alarm_open_record`(key = 规则:条件类型:设备,TTL 24h),`RuleAlarmRecoveryService` 据此只结本设备的单。只有 `EDGE` 下降沿会结;过期或写入失败只是失去自动结单。
- 没有告警记录清理任务(见 [job-scheduling.md](../system/job-scheduling.md))。
- `LEVEL` + 冷却:开发分支上异常持续期间每个冷却周期新开一条记录并重发;开源版 1.4.0 / 商业版 1.0.8 冷却不断顺延,只告一次(见 [scene-linkage.md](scene-linkage.md)「触发索引」)。

## 其他入口

`/ruleAlarm`、`/ruleAlarmChannel`、`/ruleAlarmRecord`(经网关 `/rule`,分页各开数据范围;删渠道不查引用)· `POST /ruleAlarmRecord/triggerDeviceAlarmNotification` 手工触发(无规则上下文)· `GET /ruleDashboardStats/assetSummary`(租户全量,不走数据范围)· MCP `get_alarm_records` → `/inner/mcp/rule/listAlarmRecords`。

## 排查「告警没收到」

1. 执行日志的 ALERT 步骤失败:告警规则被删、`alarmIdentification` 为空、`alarm_channel_ids` 有非数字。步骤输出的 `alarm` 摘要给出接收人数和渠道模板数。
2. 有记录没消息,rule 日志:`Skip alarm robot notification` / `Skip site alarm notification` / `Failed to render alarm notification` / `Failed to send alarm notification`(不重试、不回写记录)。
3. rule 侧成功但群里没有:base 异步发送。查租户库 `extend_msg`(`template_code`,`status` WAITING / SUCCESS / FAIL)和 `extend_interface_logging`(`status` 01 / 02 / 03,`error_msg`);站内信查 `extend_notice`。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19/20,官网比对 2026-12-22;空渠道与变量打底两处当日对照商业版 `feature/2026.12-feature-syncCode` 复查。

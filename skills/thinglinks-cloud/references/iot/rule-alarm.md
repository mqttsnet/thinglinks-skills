# 告警与通知(告警规则 · 渠道 · 记录 · 自动结单)

> 官网:[告警规则与记录](https://thinglinks.mqttsnet.com/guide/alarm.md)、[告警渠道](https://thinglinks.mqttsnet.com/guide/alarm-channels.md)、[告警机制与渠道扩展](https://thinglinks.mqttsnet.com/develop/business/iot/alarm.md)。本篇只写官网没有的代码细节。

触发侧见 [scene-linkage.md](scene-linkage.md)。代码在 `thinglinks-rule`(`service/alarm/`、`alarm/controller/`),发送借 `thinglinks-base` 的 `msg/`。商业版指 1.0.9,开源版指 1.5.0,没标的两版一致。

## 表与类

| 表 | 要点 |
| --- | --- |
| `rule_alarm` | `alarm_identification` 服务端雪花生成(入参被覆盖);`alarm_scene` / `level` 是字典码 `RULE_ALARM_SCENE` / `RULE_ALARM_LEVEL`;`alarm_channel_ids` 逗号分隔 |
| `rule_alarm_channel` | `channel_type`(`AlarmChannelTypeEnum`:0 钉钉 / 1 企业微信 / 2 飞书 / 3 站内信 / 4 WebHook(商业版))+ `channel_config` JSON + `status`(0 停用 / 1 启用) |
| `rule_alarm_record` | `handled_status`、`content_data`(渲染后的文案)。商业版另有触发时的规则、设备、产品、`alarm_level` 字段和设备 + 时间索引,`remark` 写各渠道结果;开源版没有 |
| 通知 | 没有 `rule_notification` 表;落在 base 的 `extend_msg` / `extend_notice` |

- `channel_config` 由 `RuleAlarmChannelServiceImpl.normalizeAndValidateChannelConfig` 校验:钉钉 `token`+`secret`;企业微信 `token`;飞书 `token`+`appId`+`appSecret`;WebHook `url`+`secretKey`;站内信可空,规整为 `remindMode`(缺省 02)、`target`(缺省 01)、`autoRead`、`url`、`recipientList`(员工 id)。
- 商业版 `channel_config` 加密保存,接口返回时密钥是 `******`(`JsonSecrets`),编辑时原样提交会换回已保存的值。
- 机器人模板是 `def_msg_template` 的 `DINGTALK_ALARM` / `WECHAT_ALARM`(MARKDOWN)、`FS_ALARM`(TEXT);消息类型由 rule 写死,通知模板的 `format` 改不了。base 先查租户库同 code 模板,再回落默认库。开源版基线脚本预置;商业版仓内没有初始数据。

## ALERT 动作内部(`RuleAlarmRecordServiceImpl.triggerDeviceAlarm`)

- `RuleNotificationTemplateService.parseActionConfig`:v2 是 `RuleAlarmActionConfigDTO`;旧格式 `{alarmIdentification, atPhone, contentData}` 自动升级;整段解析不了则原文当 `contentData`。
- 告警规则已删除 → 动作记失败,不写记录。**已停用** → 商业版不写记录不通知,动作仍记成功(说明写「已停用」);开源版照常告警。
- **`alarm_channel_ids` 为空时查询不带 id 条件,会用上租户下全部渠道**(动作里选了渠道类型时只限这些类型;创建接口不强校验,修改接口才要求非空)。
- 接收人:渠道模板 `recipients` 优先,空则取动作全局 `recipients`。机器人要有 `PHONE` / `ALL` 或勾 @所有人;站内信先取动作里的 `EMPLOYEE`,再取渠道 `recipientList`。
- 渠道停用算跳过;缺接收人、配置不全、消息服务没接受:商业版记动作失败(`AlarmDispatchResult`),开源版只打日志。
- 记录的 `created_by` / `created_org_id` 取自告警规则(数据范围用)。全程在联动消费线程同步执行;不去重。

## WebHook 渠道(商业版)

给工单等系统用,由 rule 直接推(`AlarmWebhookNotifier`),不经 base,没有接收人和消息模板。

- 触发和解决各推一次,`event` = `TRIGGERED` / `RESOLVED`,`alarmRecordId` 相同;人工处理和 `EDGE` 自动结单都会推解决。字段见 `AlarmWebhookMessageDTO`。
- 签名和数据桥接的 WebHook 相同:`X-Signature = hex(HMAC_SHA256(密钥, X-Timestamp + 请求体))`;目标地址的限制也相同。
- 后台推送,单次超时 5 秒,失败后隔 5 秒、30 秒各重试一次,再失败写进告警记录的 `remark`(日志 `[alarm-webhook]`)。**动作结果里先记成功**,推没推到看 `remark`。同时最多推 500 条,超出的丢弃并记 error。

## 通知变量

- `GET /ruleNotification/variables`、`POST /ruleNotification/preview`。未知 key 原样保留。
- 取不到值:商业版显示 `-`;开源版用预览样例,定时触发、设备缓存 miss 时会出现 `测试普通设备01` 这类假名。
- 商业版多出 `trigger.conditions`(成立的条件和当时的值)、`trigger.propertyName` / `currentValue` / `threshold` 等。
- 链接前缀 `thinglinks.console-url`(`THINGLINKS_CONSOLE_URL`),不配就是相对路径,群里点不开;`link.executionLogUrl` 与规则详情地址相同。

## 记录处理与自动结单

- `PUT /ruleAlarmRecord/handleOrSolveAlarmRecord`:商业版状态只能往前走,先提交的为准,冲突返回 `103002001` / `103002002`;开源版没有顺序要求,传 0/1/2 以外会空指针。
- 商业版按编号查看、处理、删除都过 `RuleAlarmRecordAccessGuard`(数据范围)。其他服务按设备查告警用 `RuleAlarmRecordInnerFacade`,它不查归属,调用方要先确认。
- 记录 id 进 Redis `rule_alarm_open_record`(TTL 24h),`RuleAlarmRecoveryService` 据此只结本设备的单。只有 `EDGE` 恢复会结;超过 24 小时或期间改过规则的要人工处理。
- `LEVEL` 模式异常持续期间,每个冷却周期新开一条记录并重发。没有告警记录清理任务(见 [job-scheduling.md](../system/job-scheduling.md))。

## 其他入口

`/ruleAlarm`、`/ruleAlarmChannel`、`/ruleAlarmRecord`(经网关 `/rule`,分页各开数据范围;删渠道不查引用;开源版删告警规则后,它的历史记录打不开)· `POST /ruleAlarmRecord/triggerDeviceAlarmNotification` 手工触发(商业版可带 `deviceIdentification`)· `GET /ruleDashboardStats/assetSummary` · MCP `get_alarm_records` → `/inner/mcp/rule/listAlarmRecords`。

## 排查「告警没收到」

1. ALERT 步骤失败:告警规则被删、`alarmIdentification` 为空、`alarm_channel_ids` 有非数字。
2. 有记录没消息:商业版看记录或步骤的 `remark`(写明每个渠道的结果);开源版看 rule 日志 `Skip alarm robot notification` / `Skip site alarm notification` / `Failed to render alarm notification` / `Failed to send alarm notification`。都不重试。
3. 「已发送」只表示 base 接受了,机器人是异步发的。查租户库 `extend_msg`(`template_code`,`status` WAITING / SUCCESS / FAIL;商业版 `biz_id` = 告警记录 id)和 `extend_interface_logging`(`status` 01 / 02 / 03;平台拒绝看 `result`,异常看 `error_msg`);站内信查 `extend_notice`。开源版企业微信不看返回码,恒记 SUCCESS。

---

> 📌 **最后核对**:2026-12-25,商业版 `298746039`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

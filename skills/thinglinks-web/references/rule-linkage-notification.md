# 场景联动详情页与通知编辑器

> 官网:[场景联动](https://thinglinks.mqttsnet.com/guide/linkage.md)、[告警规则与告警记录](https://thinglinks.mqttsnet.com/guide/alarm.md)、[告警渠道](https://thinglinks.mqttsnet.com/guide/alarm-channels.md)。本篇只写官网没有的代码细节。

目录 `src/views/iot/rule/engine/linkage/`。

## 详情页 `save.vue`

- 列表「查看」带 `query.type=handleView`,默认只读;`readonlyMode = !editable` 经 `:disabled` 传给 `conditionSelect / ConditionByStatus / actionSelect / debounceSetting`。子组件只读时要**隐藏**新增删除入口,不只是置灰。
- 退出编辑重新拉详情;子组件在 `onMounted` 初始化,靠 `spinning` 整块重建来重置,新增子组件要保证重建后回到服务端数据。

## 条件存储与已知问题

官网已写明这些现象:持续时长、页面底部「说明」保存不上,「或」连接和「介于」不可用。对应代码:

- 持续时长:`components/condition/conditionSelect.vue` 的条件组 `durationSeconds`(后端 `DevicePropertiesConditionGroupDTO`),`save.vue#handleSaveRuleConditionAction` 组装条件组时**没带这个字段**。
- 触发模式:`debounceSetting.vue` → `antiShakeScheme.triggerMode`(`LEVEL` / `EDGE`),缺省 `LEVEL`。
- 连接符:`selectConnect` 把第 N 组前的连接符写进**第 N 组自己**的 `logicalOperator`,后端用它判断组内与 / 或,组间恒为与;组内 `selectConnectChildren` 后端不读。
- 参数值只有一个输入框,「介于」需要两个 `rightParams`。
- 改这两个文件前先看 [scene-linkage.md](../../thinglinks-cloud/references/iot/scene-linkage.md) 的当前版本限制。文案在三语 `iot/link/engine/executionLog.ts`。

## 通知编辑器 `components/modal/TriggerAlarm.vue`

它编辑联动的告警动作,不是告警渠道管理页。

| 渠道 | `channelType` | 默认格式 |
| --- | ---: | --- |
| 钉钉 | `0` | `MARKDOWN` |
| 企业微信 | `1` | `MARKDOWN` |
| 飞书 | `2` | `TEXT` |
| 站内信 | `3` | `NOTICE` |

- `notificationTemplates/`:`types.ts`(渠道编号)、各渠道模板、`index.ts`(预设)、`variables.ts`(兜底变量)、`notificationConfig.mjs`(校验)。新增渠道还要改 `DEFAULT_CHANNELS`、三语文案和测试,模板正文不要散落在组件里。
- 接收人类型 `PHONE / EMPLOYEE / ALL`;`template.recipients` 非空时覆盖全局 `recipients`。
- 校验只走 `getNotificationValidationErrorKey`,只查启用渠道:至少一个渠道;站内信须有 `EMPLOYEE`;机器人渠道未开 `atAll` 时须有 `PHONE` 或 `ALL`;标题和内容非空白。不要在「下一步」「提交」各写一套。
- 预设存 `titleTemplateKey / contentTemplateKey`,取语言包原始消息,`${alarm.name}` 一类占位符不能交给 i18n 插值。
- 变量取 `GET /rule/ruleNotification/variables`,失败或空用兜底;未知编码展示服务端文案;插入用服务端的 `placeholder`,不从 label 反推。
- 预览 `POST /rule/ruleNotification/preview`(`alarmIdentification, recipients, channelTemplates, sampleVariables?`),结果按 `channels[].channelType` 匹配;失败要清空旧预览。
- 提交对象带 `version: 2`、`alarmIdentification`、`alarmName`、`recipients`、`channelTemplates`(含 `enabled`),以及兼容字段 `atPhone`(PHONE/ALL 逗号串)、`contentData`(首个启用模板正文)。编辑旧动作缺新结构时:从 `atPhone` 恢复接收人,用 `contentData` 初始化并只启用钉钉。兼容期不要删这两个字段。
- 测试:`pnpm test:notification`。

> 📌 **最后核对**:2026-12-22,`save.vue` 两版内容一致、`durationSeconds` 仍未提交;其余代码核对 2026-12-19/20(web-pro `a5d4937a`、开源版 `824e1c78`),官网比对 2026-12-22。

# 场景联动详情页与通知编辑器

> 官网:[场景联动](https://thinglinks.mqttsnet.com/guide/linkage.md)、[告警规则与告警记录](https://thinglinks.mqttsnet.com/guide/alarm.md)、[告警渠道](https://thinglinks.mqttsnet.com/guide/alarm-channels.md)。本篇只写官网没有的代码细节。

目录 `src/views/iot/rule/engine/linkage/`。以商业版 1.0.9 为准。

## 详情页 `save.vue`

- 列表「查看」带 `query.type=handleView`,默认只读;没有 `rule:engine:linkage:add` / `edit` 权限时固定只读。`readonlyMode` 经 `:disabled` 传给子组件,只读时要**隐藏**新增删除入口,不只是置灰。
- 退出编辑重新拉详情;子组件在 `onMounted` 初始化,靠 `spinning` 整块重建来重置,新增子组件要保证重建后回到服务端数据。

## 条件与触发设置

- 条件结构只在 `components/condition/conditionScheme.ts` 定义:`newCondition / newGroup`、`findIncomplete`(保存前检查)、`toScheme`(提交格式)。加字段要改 `toScheme`,漏了会静默丢失。组的 `uuid` 编辑时不能变,后端按它计持续时长。
- `logicalOperator` 是和**前一个**组 / 条件的关系。「介于」是两个 `rightParams`(下限、上限)。
- `TriggerSetting.vue` 的内容单独放 `triggerSetting` 提交:定时传执行时间,其他只传 `cooldownSeconds`。不要提交整段 `appointContent`(生效时间归 `Edit.vue`,后端会合并)。
- 触发模式在 `debounceSetting.vue` → `antiShakeScheme.triggerMode`(`LEVEL` / `EDGE`),缺省 `LEVEL`。
- `LastEvaluation.vue` 显示最近一次为什么没触发(`getLastEvaluation`)。
- 后端规则见 [scene-linkage.md](../../thinglinks-cloud/references/iot/scene-linkage.md)。文案在三语 `iot/link/engine/{linkage,executionLog}.ts`。
- **开源版 1.5.0** 没有这三个文件:持续时长和「说明」保存不上(`save.vue` 组装时漏了字段),「介于」只有一个输入框,组间「或」后端不认。

## 通知编辑器 `components/modal/TriggerAlarm.vue`

它编辑联动的告警动作,不是告警渠道管理页。

| 渠道 | `channelType` | 默认格式 |
| --- | ---: | --- |
| 钉钉 | `0` | `MARKDOWN` |
| 企业微信 | `1` | `MARKDOWN` |
| 飞书 | `2` | `TEXT` |
| 站内信 | `3` | `NOTICE` |

- `notificationTemplates/`:`types.ts`(渠道编号)、各渠道模板、`index.ts`(预设)、`variables.ts`(兜底变量)、`notificationConfig.mjs`(校验)。新增渠道还要改 `DEFAULT_CHANNELS`、三语文案和测试,模板正文不要散落在组件里。
- 接收人类型 `PHONE / EMPLOYEE / ALL`;`template.recipients` 非空时覆盖全局 `recipients`。开源版选员工只能填 ID。
- 校验只走 `getNotificationValidationErrorKey`,只查启用渠道:至少一个渠道;站内信须有 `EMPLOYEE`(商业版渠道自己设了接收人时可不选);机器人渠道未开 `atAll` 时须有 `PHONE` 或 `ALL`;商业版的 WebHook(`channelType` 4)不要接收人;标题和内容非空白。不要在「下一步」「提交」各写一套。
- 预设存 `titleTemplateKey / contentTemplateKey`,取语言包原始消息,`${alarm.name}` 一类占位符不能交给 i18n 插值。
- 变量取 `GET /rule/ruleNotification/variables`,失败或空用兜底;未知编码展示服务端文案;插入用服务端的 `placeholder`,不从 label 反推。
- 预览 `POST /rule/ruleNotification/preview`(`alarmIdentification, recipients, channelTemplates, sampleVariables?`,样例值来自 `save.vue` 的 `provide('linkagePreviewSource')`),结果按 `channels[].channelType` 匹配;失败要清空旧预览。
- 提交对象带 `version: 2`、`alarmIdentification`、`alarmName`、`recipients`、`channelTemplates`(含 `enabled`),以及兼容字段 `atPhone`(PHONE/ALL 逗号串)、`contentData`(首个启用模板正文)。编辑旧动作缺新结构时:从 `atPhone` 恢复接收人,用 `contentData` 初始化并只启用钉钉。兼容期不要删这两个字段。
- 测试:`pnpm test:notification`。

> 📌 **最后核对**:2026-12-25,商业版 web `7ad7a5a6`、cloud `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

# 场景联动详情页与通知编辑器

## 详情页 `save.vue`：只读 / 编辑态

`src/views/iot/rule/engine/linkage/save.vue` 同时承担详情和编排。列表的「查看」入口带 `query.type=handleView`，页面默认以只读态打开；头部的「进入编辑」/「退出编辑」切换 `editable`，`readonlyMode = !editable`；底部保存栏只在编辑态出现。

- 只读态通过 `:disabled="readonlyMode"` 传给 `conditionSelect` / `ConditionByStatus` / `actionSelect` / `debounceSetting` 等子组件；子组件要**隐藏**新增 / 删除入口(`v-if="!disabled"`)，并禁用下拉，不能只把按钮置灰。
- 退出编辑会先确认，再重新拉取详情、丢弃未保存的本地改动；子组件在 `onMounted` 初始化，依赖 `spinning` 整块重建来重置。新增子组件时要保证重建后能回到服务端数据。

## 条件组持续时长与触发模式

| 配置 | 前端位置 | 存储字段 | 语义 |
| --- | --- | --- | --- |
| 持续时长 | `components/condition/conditionSelect.vue`(属性条件组，每组一个 0–86400 秒输入框) | 条件组 `durationSeconds`(后端 `DevicePropertiesConditionGroupDTO`) | 本组条件整体成立并持续这么久才算成立；空或 0 表示不要求持续。按时间判定，与防抖「窗口内 N 次」无关。⚠️ **目前保存不上**：`save.vue` 的 `handleSaveRuleConditionAction` 组装条件组时没带这个字段 |
| 触发模式 | `components/condition/debounceSetting.vue`(`v-model:triggerMode`) | `antiShakeScheme.triggerMode`(后端 `AntiShakeSchemePolicyDTO`) | `LEVEL` 持续触发：条件成立就执行，仍受冷却间隔限制；`EDGE` 跳变触发：只在「不成立 → 成立」时执行一次，条件恢复后重新武装。告警类规则建议用 `EDGE` |

存量规则没有这两个字段：读取时 `triggerMode` 缺省按 `LEVEL`，`durationSeconds` 留空，保持历史行为。文案在三语言 `iot/link/engine/executionLog.ts`(`durationTip` / `triggerModeTip` 等)。设备状态条件(`ConditionByStatus`)没有持续时长。

### 条件编辑器与后端语义不一致的地方

商业版 1.0.9 / 开源版 1.5.0 的页面代码相同，改 `conditionSelect.vue` / `save.vue` 前先看后端语义(cloud `scene-linkage.md`「当前版本限制」)：

- 第 N 组前面的连接符由 `selectConnect` 写进**第 N 组自己**的 `logicalOperator`，后端拿它判断该组内部用与还是或；组与组之间后端恒为「与」。组内条件之间的连接符(`selectConnectChildren`)后端不读。
- 参数值固定一个输入框，「介于 / 不介于」需要两个 `rightParams`，目前配不出来。
- 页面底部的「说明」不在提交体里，保存后丢失。

## 通知编辑器

入口：`src/views/iot/rule/engine/linkage/components/modal/TriggerAlarm.vue`。它编辑场景联动的告警动作，不是 `views/iot/rule/alarm` 下的告警渠道管理页。

> 告警渠道页 `views/iot/rule/alarm/channel/channel.data.tsx` 的接收人列表只对站内信渠道必填，用 `dynamicRules` 按 `channelType` 动态挂载。原因是 `show` 只是 v-show，隐藏的字段仍会参与校验，写死在 `rules` 里会让其它渠道保存时静默失败。

### 稳定模型

| 渠道 | `channelType` | 默认格式 |
| --- | ---: | --- |
| 钉钉 | `0` | `MARKDOWN` |
| 企业微信 | `1` | `MARKDOWN` |
| 飞书 | `2` | `TEXT` |
| 站内信 | `3` | `NOTICE` |

类型和预设集中在 `notificationTemplates/`：`types.ts` 定义渠道编号，`dingTalk.ts` / `enterpriseWechat.ts` / `feishu.ts` / `siteMessage.ts` 定义模板，`index.ts` 汇总预设、默认模板和创建函数，`variables.ts` 放兜底变量，`notificationConfig.mjs` 放校验。新增渠道时同步修改渠道常量、`TriggerAlarm.vue` 里的 `DEFAULT_CHANNELS`、预设/默认映射、三语言文案、校验与测试；不要在 `TriggerAlarm.vue` 里散落模板正文。

### 接收人与校验

接收人类型：`PHONE`、`EMPLOYEE`、`ALL`。`template.recipients` 非空时覆盖全局 `recipients`，否则继承全局列表。

`notificationConfig.mjs#getNotificationValidationErrorKey` 是统一校验入口：

1. 至少启用一个渠道；
2. 站内信必须有 `EMPLOYEE`；
3. 钉钉、企业微信、飞书未开启 `atAll` 时必须有 `PHONE` 或 `ALL`；
4. 每个启用渠道的 `titleTemplate` / `contentTemplate` 都不能是空白字符。

只校验启用渠道。不要在组件的“下一步”“提交”分支各复制一套规则。

### 预设、变量与 i18n

- 预设保存 `titleTemplateKey` / `contentTemplateKey`，通过当前语言的原始消息解析；`${alarm.name}` 一类占位符必须原样保留，不能交给 i18n 插值器消费。
- 变量优先请求 `GET /rule/ruleNotification/variables`，失败或空列表时使用 `FALLBACK_NOTIFICATION_VARIABLE_GROUPS`。
- 已知 `groupCode` / variable key 映射到稳定三语言 key；未知编码继续展示服务端 `groupName` / `label` / `description`，保证后端先扩展时前端仍可用。
- 插入模板时使用服务端给出的 `placeholder`，不要从 label 反推 `${...}`。

### 预览与提交

预览调用 `POST /rule/ruleNotification/preview`：

```ts
{
  alarmIdentification,
  recipients,
  channelTemplates: enabledTemplates,
  sampleVariables?,
}
```

渲染结果在 `channels[]` 中按 `channelType` 匹配当前预览。API 失败要清空旧预览，不能继续显示上一次结果。

提交给父级的动作对象保留兼容字段：

- `version: 2`、`alarmIdentification`、`alarmName`；
- 新结构 `recipients` + `channelTemplates`，模板包含明确的 `enabled`；
- 兼容字段 `atPhone`(PHONE/ALL 逗号串)与 `contentData`(首个启用模板正文)。

编辑已有动作时优先读取新结构；缺少 `recipients` 时从 `atPhone` 恢复 PHONE 接收人，缺少 `channelTemplates` 时用 `contentData` 初始化默认模板并只启用钉钉。不要在仍需兼容旧数据时删除这些字段。

### 验证

```bash
pnpm test:notification
pnpm product:test
pnpm exec eslint --fix \
  src/views/iot/rule/engine/linkage/components/modal/TriggerAlarm.vue \
  src/views/iot/rule/engine/linkage/components/modal/notificationTemplates
```

测试至少覆盖：无渠道、机器人接收人、站内信员工、渠道级覆盖、空模板、已知/未知变量和 `${...}` 占位符保留。

---

> 📌 核对基线：2026-12-19(持续时长与「语义不一致」一节 2026-12-20 对照 web-pro `a5d4937a`、开源版 `824e1c78`)，商业版 `thinglinks-web-pro`(`feature/2026.12-feature-syncCode`，1.0.9)；开源版 `thinglinks/thinglinks-web`(`feature/202612_v1.5`)抽查。

# UI 组件:陷阱与 IoT 共享组件

> 官网:[常用组件](https://thinglinks.mqttsnet.com/develop/frontend/components.md)、[列表与表单](https://thinglinks.mqttsnet.com/develop/frontend/list-form.md)、[公共组件开发](https://thinglinks.mqttsnet.com/develop/frontend/shared-components.md)、[图表、地图与实时数据](https://thinglinks.mqttsnet.com/develop/frontend/charts-map.md)。本篇只写官网没有的代码细节。

## 表单显隐与校验

- `show` 为 false 时字段仍挂载,只把手写 `rules` 里「有 `required`、没有 `validator`」的那条改成非必填。**schema 上的 `required: true` 自带 `validator`,隐藏后照样校验**,带 `validator` 的手写规则也照样执行。`ifShow` 才完全不校验。
- **配置了 `dynamicRules` 后,schema 的 `required` 不再生效**(`FormItem.vue#handleRules` 提前返回),必填要写在返回的规则里。例:告警渠道「接收人」仅站内信必填(`rule/alarm/channel/channel.data.tsx`)。
- 规则类型从 `ant-design-vue/es/form` 导入 `Rule` / `RuleObject`;`lib/form/Form` 的 `ValidationRule` 已不存在。

## 代码编辑器与图表

- `EditorView` 从 **`codemirror`** meta 包导入,**不要**从 `@codemirror/view`(没有 hoist);换行用 `EditorView.lineWrapping`。Groovy 借用 `java()`。
- `components/CodeEditor` 现在只导出 `JsonPreview` 和 `MODE`,不是通用编辑器。
- 图表容器**用 `v-show`,不要 `v-if`**:实例只在组件卸载时 dispose,容器重建后 `setOptions` 画进脱离文档的 canvas,表现为数字有值、图区空白(`PropertyTrendChart` 踩过)。
- `echarts-extension-amap` 仍在依赖里,但 `src/` 没引用;地图用 `@amap/amap-jsapi-loader`。

## IoT 共享组件(`components/iot`)

多数从 `/@/components/iot` 导入;`IotProductVersionPicker`、`ProductSnapshotViewer` 要从各自目录导入;`BindingKvTable` 在 `ScriptDebugPanel/` 下。官网清单之外的:

- `IotProductVersionPicker`:`v-model` 绑 `versionNo`;`publishStrategies`(`ProductPublishStrategyEnum` 0 全量 / 1 灰度 / 2 影子,默认全开)、`allowCustom`、`disabled`。只列可绑定版本。OTA 升级包用 `[SHADOW]` + `allow-custom`。
- `ScriptTemplatePicker`、`AclTopicMatcherTesterModal`、`BasicDeviceSelector`、`AllOrCustomPicker`、`PropertyMethodBadge`(把 r / w / rw / RE / RWE 等归一成只读 / 只写 / 读写 / 未识别)、`ProductChangeLogPanel`、`SnapshotIdTag`。
- `components/iot/ota/svg`:`getOtaPackageTypeSvg(0 软件包 / 1 固件包)`、`OtaTaskSvg`、`OtaRecordStatusBadge`(`status` 0–3 或 `'total'`)。业务卡片图标在 `components/iot/svg`。

## BusinessCardList(`components/BusinessCardList`)

完整 props 见组件类型。容易忽略的:

- `pageApi` 按 `current / size + searchData` 调用,返回 `{ records, total }`;不传 `deleteApi` 时只 emit `delete`,由页面处理。
- `statusResolver(record) => { label, cls }` 做多态状态;不传则按 `statusOnlineValue`(默认 `true`)二态。
- `detailRouteName` 不传时自动查找,找不到就隐藏详情按钮。
- `variant: 'model'` 紧凑栅格、空值显示 `--`(物模型列表在用)。插槽 `#headerExtra` / `#cardImage` / `#cardActions`,暴露 `reload`。

> 📌 **最后核对**:2026-12-19 代码核对(商业版 `feature/2026.12-feature-syncCode`、开源版 `feature/202612_v1.5` 抽查),2026-12-22 官网比对。

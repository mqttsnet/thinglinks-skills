# 规则脚本前端 + 调试面板

页面 `views/iot/rule/groovy/ruleGroovyScript/`：`index.vue`(列表 / 卡片)、`detail.vue`(详情 + 版本切换 + 集成 `ScriptDebugPanel`)、`Edit.vue`(新增 / 编辑 / 复制，产品 / 版本 / 主题级联 + 代码编辑器)、`ruleGroovyScript.data.tsx`。

## 脚本接口(`api/iot/rule/groovy/ruleGroovyScript.ts`)

后端模块路径是 **`/rule/groovyScript`**(不是文件名 `ruleGroovyScript`)：

| 函数 | 方法 + 路径 |
| --- | --- |
| `page` / `query` | `POST page` / `POST query` |
| `detail` | `GET detail?id=` |
| `save` / `update` | `POST saveGroovyScript` / `PUT updateGroovyScript` |
| `copy` | `POST copy`，后端 `@RequestParam id`，只返回去掉 id 的表单草稿，不入库。前端 `copy()` 没加表单 Content-Type，会把 `{ id }` 当 JSON 体发出、后端拿不到参数；页面目前不调用它(见下) |
| `remove` / `deleteSingle` | `DELETE`(body 为 id 数组)/ `DELETE deleteGroovyScript/{id}` |
| `runCompile` | `POST runDirectCompile` |
| `execStat` | `GET execStat/{id}` |

字段：`scriptType`(固定 `topicInboundTransform`)、`channelCode`(mqtt / webSocket)、`productIdentification`、`topicPattern`、`objectVersion`、`enable`、`scriptContent`、`extendParams`(config JSON)、`remark`。
> `channelCode + objectVersion + topicPattern` = 运行时命中三要素(见 cloud `rule-script.md`)。

列表的「复制」只是用 `ActionEnum.COPY` 打开 `Edit.vue` 并预填数据，最后走 `save`(`saveGroovyScript`)入库。真要调后端 `copy` 接口时，先给 `Api.Copy` 加 `headers: { 'Content-Type': ContentTypeEnum.FORM_URLENCODED }`(见 `api-request.md`)。

## 权限：前端显隐 + 网关登记 + 后端运营校验

脚本能改到运行时，所以后端在网关之外又加了一道校验(cloud `42639e740`，`OperationsAccess`)：

| 操作 | 前端权限码 | 后端额外要求 |
| --- | --- | --- |
| 新增 / 保存 | `rule:groovy:ruleGroovyScript:add`(复制保存也接受 `:copy`) | 当前企业在**脚本发布企业名单**内，且员工**精确持有**该权限码 |
| 修改 | `…:edit` | 同上 |
| 复制 | `…:copy` | 同上 |
| 在线调试(`/mqs/transform/debug`、`runDirectCompile`) | `…:mockDebug` | 部署开关 `thinglinks.operations.script-debug-enabled`(环境变量 `THINGLINKS_SCRIPT_DEBUG_ENABLED`)**默认 false**；当前企业在可信运营企业名单内；精确持有 `mockDebug` |

- 企业名单：`thinglinks.operations.trusted-tenant-ids` / `THINGLINKS_OPERATIONS_TENANT_IDS`(默认 `1`)；发布名单 `thinglinks.operations.script-publisher-tenant-ids` / `THINGLINKS_SCRIPT_PUBLISHER_TENANT_IDS`，默认沿用可信名单。保存 / 修改 / 复制看发布名单，在线调试看可信名单(`OperationsAccess.requireScriptPublisher` / `requireScriptDebug`)。两版 cloud 的 `OperationsAccess` 一致。
- 除企业和权限码外，后端还要求会话里的企业、员工与请求上下文一致，且员工会话版本(`UserSessionVersion`)是最新的；员工被停用、删除或移出企业后旧会话直接被拒，重新登录即可。
- 后端按**精确权限码**判断，不走前端那套通配匹配。按钮能显示，不代表请求能通过。
- `/groovyScript/**` 与 `/transform/debug` 属于网关敏感路由：必须在资源里显式登记接口，`anyone` 和 `unregisteredApis` 都不会放行(见 `routing-permission.md`)。
- 被拒时 HTTP 都是 403，前端只弹通用提示，原因要看响应体：`当前环境未开启脚本在线调试` → 部署没开调试开关；`当前身份没有该平台运维操作的权限` → 企业不在名单内或缺精确权限码；`无权访问该接口`(code 11051) → 网关登记或授权问题。

## 调试面板 `components/iot/ScriptDebugPanel`

props：`scriptContent`、`productIdentification`(限定设备选择器)、`topicPattern`(源 topic 默认值)、`historyKey`(历史隔离键，通常用脚本 id)、`resultName`(导出文件名前缀)、`extendParams`、`scriptUniqueKey`(让调试也计入执行统计)、`objectVersion`(按版本解析物模型)。

4 个 Tab：输入(`IotProductPicker` + `IotDevicePicker` 选设备 + 源 topic + 源报文)/ 输出(状态 + context + logs + 异常)/ 变量检视(`BindingKvTable` 数据驱动)/ 历史(localStorage，按 `historyKey` 隔离，最多 10 条)。执行按钮挂 `v-hasAnyPermission="['rule:groovy:ruleGroovyScript:mockDebug']"`。exposed：`execute()`、`running`、`lastStatus`。

脚本编辑页的「填充模板」来自 `components/iot/ScriptTemplatePicker/templates.ts`。其中注释掉的物模型过滤示例写的是 `modelSvc?.properties*.propertyCode`，取消注释后运行会报错，应为 `modelSvc?.get("properties")*.propertyCode`(原因见 cloud `rule-script.md`；商业版 1.0.9 / 开源版 1.5.0 都未改)。

## 调试 API(`api/iot/rule/groovy/transformDebug.ts`)

`debugTransform(params)` → `POST /mqs/transform/debug`：

- `TransformDebugParams{ scriptContent, deviceIdentification, originTopic, originBody, extendParams?, scriptUniqueKey?, objectVersion? }`
- 返回 `{ result, binding, deviceResolved, productResolved }`
  - `result{ executionStatus: 'SUCCESS' | 'FAILED', context, exception?, errorMessage?, logs?: string[] }`
  - `binding{ originTopic, originBody, clientId, deviceIdentification, productIdentification, device, product, config, productModel }`
  - `deviceResolved` / `productResolved` 为 false 时，对应的 `device` / `product` 为 null，需要提示用户

## codemirror

编辑器直接用 `vue-codemirror` 的 `Codemirror` 组件：`java()`(`@codemirror/lang-java`，Groovy 借用 Java 高亮)+ `oneDark` + `EditorView.lineWrapping`。`EditorView` 从 **`codemirror`** meta 包导入(**不要**从 `@codemirror/view` 导入，它没有 hoist 到 `node_modules/@codemirror/`)。输出 / 日志用 `deepParseJson` 展开嵌套 JSON 串并美化。

---

> 📌 核对基线：2026-12-19(「填充模板」一段 2026-12-20 对照 web-pro `a5d4937a`、开源版 `824e1c78`)，商业版 `thinglinks-web-pro`(`feature/2026.12-feature-syncCode`，1.0.9)；开源版 `thinglinks/thinglinks-web`(`feature/202612_v1.5`)抽查；网关与后端校验对照 `thinglinks-cloud-pro-datasource-column`(同分支)。

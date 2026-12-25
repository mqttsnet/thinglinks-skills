# 规则脚本前端与调试面板

> 官网:[规则脚本](https://thinglinks.mqttsnet.com/guide/rule-script.md)、[规则脚本开发](https://thinglinks.mqttsnet.com/develop/rule-script.md)、[功能权限](https://thinglinks.mqttsnet.com/develop/platform/function-permission.md)。本篇只写官网没有的代码细节。

页面 `views/iot/rule/groovy/ruleGroovyScript/`(`index / detail / Edit / ruleGroovyScript.data.tsx`)。

## 接口(`api/iot/rule/groovy/ruleGroovyScript.ts`,后端路径 `/rule/groovyScript`)

| 函数 | 方法 + 路径 |
| --- | --- |
| `page` / `query` / `detail` | `POST page` / `POST query` / `GET detail?id=` |
| `save` / `update` | `POST saveGroovyScript` / `PUT updateGroovyScript` |
| `remove` / `deleteSingle` | `DELETE`(id 数组)/ `DELETE deleteGroovyScript/{id}` |
| `copy` | `POST copy`(`@RequestParam id`,只返回去掉 id 的草稿,不入库) |
| `runCompile` / `execStat` | `POST runDirectCompile` / `GET execStat/{id}` |
| `capability`(商业版) | `GET capability` → `{ canPublish, debugEnabled }` |

- 字段:`scriptType`(开源版固定 `topicInboundTransform`;商业版表单可选,另有下行 `topicOutboundTransform`)、`channelCode`(mqtt / webSocket,商业版另有 http)、`productIdentification`、`topicPattern`、`objectVersion`(商业版 `all` = 所有版本,常量 `ALL_VERSIONS`)、`enable`、`scriptContent`、`extendParams`、`remark`。
- 商业版 `execStat` 分 `success / passthrough / dropped / fail`,带 `recentRuns`、`lastMiss`,详情页据此显示运行记录和没有执行的原因;含义见 cloud [rule-script.md](../../thinglinks-cloud/references/iot/rule-script.md)。
- 页面的「复制」只是 `ActionEnum.COPY` 打开 `Edit.vue` 预填,走 `save` 入库。`Api.Copy` 没带表单 Content-Type,要调它先加 `FORM_URLENCODED`。

## 权限

前端权限码 `rule:groovy:ruleGroovyScript:{add,edit,copy,delete,mockDebug}`(复制保存 `add` 或 `copy` 均可)。商业版用 `useScriptCapability()` 按平台配置隐藏发布操作、禁用调试并说明原因。后端 `OperationsAccess` 在网关之外再校验:

- 保存 / 修改 / 复制:操作者要属于平台方企业;
- 在线调试与 `runDirectCompile`:再加部署开关(默认关)。平台方企业怎么定、两版差异见 cloud 的 [auth.md](../../thinglinks-cloud/references/system/auth.md);
- 员工必须**精确持有**权限码,不走前端通配;会话版本(`UserSessionVersion`)要最新。403 原因看响应体。
- `/groovyScript/**`、`/transform/debug` 是网关敏感路由,见 [routing-permission.md](routing-permission.md)。

## `components/iot/ScriptDebugPanel`

- props:`scriptContent`、`productIdentification`、`topicPattern`、`historyKey`(历史隔离键)、`resultName`、`extendParams`、`objectVersion`、`debugDisabled`(商业版);expose `execute / running / lastStatus`;历史存 localStorage,最多 10 条。
- `transformDebug.ts#debugTransform` → `POST /mqs/transform/debug`,入参 `{ scriptContent, deviceIdentification, originTopic, originBody, extendParams?, objectVersion? }`,返回 `{ result{ executionStatus, context, exception?, errorMessage?, logs? }, binding, deviceResolved, productResolved }`;两个 resolved 为 false 时对应对象是 null,要提示用户。
- 开源版 1.5.0:多一个 `scriptUniqueKey`(传了调试会计入执行统计);`ScriptTemplatePicker/templates.ts` 里注释掉的示例 `modelSvc?.properties*.propertyCode` 取消注释会报错,应为 `modelSvc?.get("properties")*.propertyCode`。
- 编辑器导入陷阱见 [ui-components.md](ui-components.md)。

> 📌 **最后核对**:2026-12-25,商业版 web `7ad7a5a6`、cloud `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

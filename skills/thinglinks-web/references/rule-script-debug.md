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

- 字段:`scriptType`(固定 `topicInboundTransform`)、`channelCode`(mqtt / webSocket)、`productIdentification`、`topicPattern`、`objectVersion`、`enable`、`scriptContent`、`extendParams`、`remark`。
- 页面的「复制」只是 `ActionEnum.COPY` 打开 `Edit.vue` 预填,走 `save` 入库。`Api.Copy` 没带表单 Content-Type,要调它先加 `FORM_URLENCODED`。

## 权限

前端权限码 `rule:groovy:ruleGroovyScript:{add,edit,copy,mockDebug}`(复制保存 `add` 或 `copy` 均可)。后端 `OperationsAccess`(两版一致)在网关之外再校验:

- 保存 / 修改 / 复制:`requireScriptPublisher`,发布名单 `script-publisher-tenant-ids`;
- 在线调试与 `runDirectCompile`:`requireScriptDebug`,部署开关(默认关)+ 可信名单 `thinglinks.operations.trusted-tenant-ids` / `THINGLINKS_OPERATIONS_TENANT_IDS`(默认 `1`;发布名单默认沿用它);
- 员工必须**精确持有**权限码,不走前端通配;会话版本(`UserSessionVersion`)要最新。按钮能显示不代表能用;403 原因看响应体。
- `/groovyScript/**`、`/transform/debug` 是网关敏感路由,见 [routing-permission.md](routing-permission.md)。

## `components/iot/ScriptDebugPanel`

- props:`scriptContent`、`productIdentification`、`topicPattern`、`historyKey`(历史隔离键)、`resultName`、`extendParams`、`scriptUniqueKey`(让调试计入执行统计)、`objectVersion`;expose `execute / running / lastStatus`;历史存 localStorage,最多 10 条。
- `transformDebug.ts#debugTransform` → `POST /mqs/transform/debug`,入参 `{ scriptContent, deviceIdentification, originTopic, originBody, extendParams?, scriptUniqueKey?, objectVersion? }`,返回 `{ result{ executionStatus, context, exception?, errorMessage?, logs? }, binding, deviceResolved, productResolved }`;两个 resolved 为 false 时对应对象是 null,要提示用户。
- **已知缺陷**:`components/iot/ScriptTemplatePicker/templates.ts` 里注释掉的物模型过滤示例写的是 `modelSvc?.properties*.propertyCode`,取消注释会报错,应为 `modelSvc?.get("properties")*.propertyCode`(原因见 [rule-script.md](../../thinglinks-cloud/references/iot/rule-script.md))。
- 编辑器导入陷阱见 [ui-components.md](ui-components.md)。

> 📌 **最后核对**:2026-12-19/20 代码核对(web-pro `a5d4937a`、开源版 `824e1c78`、同分支 cloud),2026-12-22 官网比对。

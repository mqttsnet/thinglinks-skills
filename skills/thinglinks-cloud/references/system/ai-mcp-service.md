# AI 服务与 MCP:平台侧细节

> 官网:[MCP 服务与工具扩展](https://thinglinks.mqttsnet.com/develop/business/ai/mcp-tool.md)、[平台 MCP 服务](https://thinglinks.mqttsnet.com/ai/mcp-server.md)。本篇只写官网没有的代码细节。

`thinglinks-ai-server`(18800,网关 `/ai/**`,端点 `/ai/mcp`,服务侧 `/mcp`),只读。
模块内部怎么加工具、模型怎么用工具,见 [`thinglinks-ai`](../../../thinglinks-ai/) skill。

## 网关与凭证

- `McpCredentialFilter`(order -1050,早于 `TokenContextFilter`,因为客户端没有 Sa-Token 会话):先**丢掉调用方全部身份头**,再用凭证还原值重写,下游因此零特判。
- 凭证校验 `DefMcpCredentialInnerController`,自助管理 `DefMcpCredentialController`。`def_mcp_credential` 存 hash **和加密的密文**(官网表参考写只存摘要),详情接口能重新读出明文。
  配置里的地址取服务端配置,不是前端域名。签发后有效期不可改。
- `McpScope` 在 common;网关写 `McpScope` 头(客户端同名头先剥掉),`ToolCatalog#invoke` 是安全边界,`McpScopedTransport` 裁工具清单、服务器说明和资源模板。
- 商业版 1.0.9 取不到作用域头时按 `McpScope.NONE` 处理,只剩接入自检可用。工具全被拒时先查请求有没有经过网关,不是查权限。
- 每次校验现查员工、企业状态并比对账号版本与员工版本(见 `auth.md`)。出口 IP 不做缓存键。
- `/ai/**` 路由、`McpConstant.MCP_PATH`(`/ai/mcp`)、`McpServerConfiguration.MCP_ENDPOINT`(`/mcp`)、`thinglinks.ignore.anyUser` 里的 `/ai/mcp/**` 与 `/mcp/**`,
  四处要一致,只改一处客户端连不上且没有报错。

## 下游 inner 接口

新增端点放 MCP 专用 controller:link `DeviceMcpInnerController`(`/inner/mcp/device`)、`ProductMcpInnerController`(`/inner/mcp/product`),
rule `RuleMcpInnerController`,view `ViewProjectMcpInnerController`;权限反查在 oauth `StpPermissionInnerController#findPermissionHolders`。

**存量不完全如此,改之前先看谁在用:**

- 一批 MCP 专用端点挂在既有 inner controller 上,还带 `ByNorthbound` 后缀,openapi 并不调用:
  `/inner/deviceOpen/listDeviceGroupsByNorthbound`、`/inner/otaOpen/listUpgradeTasks|listUpgradeRecords|listUpgradePackagesByNorthbound`、
  `/inner/productOpen/getProductVersionDistributionByNorthbound`、`/inner/ruleOpen/listBridgeTracesByNorthbound`、
  base `/inner/baseEmployee/listEmployees|listOrgs`、`/inner/extendMsg/listNotices`(方法名带该后缀)。
- 「查本人」在各服务 inner controller:base `/inner/baseEmployee/self`、`/inner/baseOperationLog/selfHistory|audit`,
  system `/inner/defUser/self`、`/inner/defTenant/self`、`/inner/defApplication/listSelf`、`/inner/defLoginLog/selfHistory`。
- openapi 真正依赖的北向端点(`getDeviceDetail`、`queryDeviceShadow`、`getProductThingModel`、`saveDevice`、`otaReport` 等)出参被外部钉住,**MCP 不要复用、不要加字段**。
- 判断:返回类型是不是 `XxxMcpResultVO`,再 grep 调用方在 `thinglinks-openapi` 还是 `thinglinks-ai`。新端点不加 `ByNorthbound`。

命名 `XxxMcpResultVO` + `XxxMcpConverter`:Service 只取数,Converter 做白名单裁剪与脱敏,controller 与 boot-impl Facade 共用同一个 Converter,字典字段两条路径都要回显。

## 返回的 ID 与筛选编码(商业版 1.0.9;开源版 1.5.0 的 ID 仍是数字)

- `ToolIdentifiers` 把名称以 `Id` 结尾的长整数、以 `IdList` 结尾的集合写成**字符串**(雪花 ID 按数字给会丢末尾几位),`outputSchema` 用同一判断;字段不按这个命名就仍是数字。入参 `taskId` / `groupId` / `orgId` 也是字符串。
- 工具入参收的是字典编码时,返回里要**同时有编码和名称**(如 `handledStatus` + `handledStatusDesc`),只给名称模型就没法筛选。

## 数据权限

inner controller 里显式 `DataScopeHelper.startDataScope("<主表>")`,一次只对下一条查询生效;查别人的数据开,查自己的不开;主表选数据**从哪张表出**。

- **商业版 1.0.9 对 MCP 生效**:用哪个页面的范围由 `DataScopeTables` 按表决定,不看请求路径,员工身份由凭证还原。新表要登记,否则不过滤;组织树、成员清单没有开,仍是整个企业。查缓存或时序数据前先用 `DeviceAccessGuard` 按范围查一次设备。
- 开源版 1.5.0 按请求路径找配置,MCP 恒为 `/ai/mcp`,默认没有配置、不收窄。
- `ToolInstructions`、`PlatformAuditToolGroup` 等工具说明里「数据权限不生效」是旧口径,改工具时按实际改。

规则与措辞见 [downstream.md](../../../thinglinks-ai/references/server/downstream.md)。租户隔离由切库保证。

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

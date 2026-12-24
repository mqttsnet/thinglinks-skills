# AI 服务与 MCP:平台侧细节

> 官网:[MCP 服务与工具扩展](https://thinglinks.mqttsnet.com/develop/business/ai/mcp-tool.md)、[平台 MCP 服务](https://thinglinks.mqttsnet.com/ai/mcp-server.md)。本篇只写官网没有的代码细节。

`thinglinks-ai-server`(18800,网关 `/ai/**`,端点 `/ai/mcp`,服务侧 `/mcp`),只读。
模块内部怎么加工具、模型怎么用工具,见 [`thinglinks-ai`](../../../thinglinks-ai/) skill。
`thinglinks-ai-biz` 的 `ai/audit`、`ai/auditor`、`ai/proposal` 只有 package-info,`-facade` 是空壳。

## 网关与凭证

- `McpCredentialFilter`(order -1050,早于 `TokenContextFilter`,因为客户端没有 Sa-Token 会话):先**丢掉调用方全部身份头**,再用凭证还原值重写,下游因此零特判。
- 凭证校验 `DefMcpCredentialInnerController`,自助管理 `DefMcpCredentialController`。`def_mcp_credential` 存 hash **和加密的密文**(官网表参考写只存摘要),详情接口能重新读出明文。
  配置里的地址取服务端配置,不是前端域名。签发后有效期不可改。
- `McpScope` 在 common;网关写 `McpScope` 头(客户端同名头先剥掉),`ToolCatalog#invoke` 是安全边界,`McpScopedTransport` 只裁 `tools/list`。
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

## 分层约定

- 为 MCP 新增的类命名 `XxxMcpResultVO` + `XxxMcpConverter`(给 VO 加字段等于把数据发给模型)。
- Service 只取数,零脱敏、不知道 MCP;Converter 做白名单裁剪与脱敏;controller 与 boot-impl Facade 共用同一个 Converter。
- 字典字段要回显(就地替换,出参不实现回显 VO 接口),controller 与 boot-impl 两条路径都处理。

## 数据权限

MCP 请求没有页面路径、`applicationId` 已被剥离,查不到配置就**放行**。inner controller 里仍显式 `DataScopeHelper.startDataScope("<主表>")`:

- 查别人的数据开,查自己的不开;一次只对一张表生效。
- 主表选数据**从哪张表出**(权限反查出的是员工表,操作审计是操作日志表),不是从哪张表筛。
- 这只是防御性约定:MCP 路径今天并不真正收窄,回答用户时不要声称「已按数据范围过滤」(官网两页说法不一,以此为准)。
- 读 Redis 缓存的链路(设备详情、影子)无效。租户隔离由切库保证。

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(两版 ai 模块一致,端点清单按各 Facade 实际调用),凭证存储字段 2026-12-22 复核;官网比对 2026-12-22。

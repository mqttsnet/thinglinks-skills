# MCP 服务架构与链路

> 官网:[MCP 服务与工具扩展](https://thinglinks.mqttsnet.com/develop/business/ai/mcp-tool.md)(模块、一次调用的过程、作用域编码、工具定义字段)。本篇只写官网没有的代码细节。

开源版 1.5.0 起与商业版 1.0.9 的 `thinglinks-ai` 源码、凭证、作用域、网关凭证过滤一致;差异只在商业版多一层**服务间签名**。开源版 1.4.x 没有这个服务。

## 两个模块、一份目录

- `thinglinks-ai-biz`(`ai/tool`)没有 MCP SDK 依赖,能力层引协议类型编译不过;SDK 只在 `thinglinks-ai-biz-mcp`(`ai/mcp`)。`thinglinks-ai-facade` 三个子模块是空壳,本服务不对外暴露 Facade。
- `ToolCatalog` 是全部工具的唯一目录,MCP 与以后的控制台聊天共用;`ToolGroup` 有八个实现,**漏标 `@Component` 的那组会静默消失**(`ToolGroupScanningTest` 守着)。两处分组与运行时手册的分域不同:`get_my_notifications` 在 `PlatformOrg`,`get_product_version_distribution` 在 `IotDevice`。
- `ToolInvoker` 统一收口:序列化、异常归类、日志。加工具只碰所属的 `ToolGroup`,不动 `McpServerConfiguration`、`McpToolAdapter`、`McpScopedTransport`。

## 请求链路

```
客户端 ─Bearer tl_mcp_*→ 网关 ContextPathFilter(-1100) 去掉生产的 /api 前缀
  → McpCredentialFilter(-1050) 只认 /ai/mcp/**、/mcp/**;校验凭证(Redis 缓存 60s)→ 清不可信头
    → 写身份头、Path=/ai/mcp、ClientId=mcp、McpScope
  → TokenContextFilter(-1000) 已验证的 MCP 请求原样放过
  → [商业版] InternalAuthGatewayFilter(10200) 写 X-Thinglinks-Internal-Auth
  → StripPrefix=1 → thinglinks-ai-server(18800) /mcp → ToolCatalog → 下游 /inner/**
```

- `/ai/mcp/**` 与 `/mcp/**` 必须在 Nacos `common.yml` 的 `anyUser` 里,否则掉进 Sa-Token 登录校验。
- **端点路径要三处同时改**:网关路由、`McpConstant.MCP_PATH` 与 `McpServerConfiguration.MCP_ENDPOINT`、`common.yml`。只改一处,客户端连不上,服务端没有任何日志。

## 作用域落在三处(码在 `thinglinks-common` 的 `McpScope`)

| 位置 | 做什么 | 漏了会怎样 |
| --- | --- | --- |
| 网关 `McpCredentialFilter` | 先清客户端带来的身份头与 `McpScope` 头再写入,空值按 `*` | 作用域限制失效 |
| `ToolCatalog.invoke(name, args, scope)` | **安全边界**,不含就返回作用域拒绝 | — |
| `McpScopedTransport` | 裁剪 `tools/list`、`initialize` 的说明、`resources/templates/list` | 模型照清单反复去调、次次被拒 |

`McpToolAdapter.grantedScope()` 读请求头,取不到时商业版按没有任何作用域处理(`McpScope.NONE`),工具全部不可用。所以工具回调必须留在 servlet 线程:

- `.immediateExecution(true)` 不能去掉:切到异步线程后身份和作用域都取不到,商业版表现为所有工具都不可用。
- `.validateToolInputs(false)`:SDK 2.x 的入参校验会拒掉 `limit:"3"` 这类能跑的调用,校验交给 `ToolArguments`。
- 换成有状态传输时要为 `McpScopedTransport` 另写一层,直接删掉它作用域裁剪就没了。

## SDK 与依赖

MCP Java SDK 2.0.1。`thinglinks-dependencies-parent` 里 `mcp-bom`(`mcp-sdk.version`)**必须排在** `spring-ai-bom` **前面**,后者只用来管 `org.springframework.ai:mcp-spring-webmvc`。版本错配的表现是运行期 `NoSuchMethodError`,不是编译失败;只动 BOM,升级后必跑 `McpProtocolHandshakeTest`。

`McpOriginFilter` 自己实现 Origin 校验(SDK 自带的在 Spring Framework 7 上抛 `IncompatibleClassChangeError`):不带 `Origin` 放行;带了且不在 `thinglinks.mcp.allowed-origins`(`MCP_ALLOWED_ORIGINS`,默认空)里返回 403 `Origin not allowed`。

## 资源:产品物模型

`thinglinks://product/{productIdentification}/thing-model`,由 `McpThingModelResource` 提供,取数直接调 `ThingModelTool`,归 `iot:device` 作用域。加新资源:取数复用已有工具;读取和 `McpScopedTransport` 的模板清单**两处都接作用域判定**;读失败抛异常,不回空 JSON;在 `orchestration/domains/<域>.md` 写清与工具的分工。

## 日志与审计

- 每次调用:ai 服务日志 `[ai-tool] call tool=… arguments=…`、`[ai-tool] done … elapsed=…ms outcome=… chars=…`;作用域拦截 `[ai-tool] 作用域拦截`。`check_mcp_connection` 返回的 `logTraceId` 可串起一次调用。
- **MCP 工具调用不进平台操作日志**,`get_operation_audit` 查不到谁通过 MCP 查过什么。
- 凭证的查看、修改、启停、删除记操作日志;「新建」在商业版 1.0.9 也记。
- 预留包 `ai/audit`、`ai/auditor`、`ai/proposal` 只有 package-info。写操作的方向是「草案 + 人在原页面确认」,不给模型开写接口。

---

> 📌 **最后核对**:代码 2026-12-19(商业版 `feature/2026.12-feature-syncCode`、开源版 `feature/202612_v1.5`),官网比对 2026-12-22。

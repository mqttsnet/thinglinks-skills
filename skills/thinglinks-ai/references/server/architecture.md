# 服务架构与分层

`thinglinks-ai-server` 是**只读诊断入口**:不修改数据、不向设备下发命令、不执行脚本。
服务标识 `thinglinks-ai-server`,端口 `18800`,网关路由 `/ai/**`(本地网关 `18760`)。

## 两个版本

| | 商业版 | 开源版 |
| --- | --- | --- |
| 自哪个版本起有 | 1.0.9(`thinglinks-cloud-pro`) | 1.5.0(monorepo `thinglinks-cloud/thinglinks-ai`;1.4.0 没有) |
| `thinglinks-ai` 源码 | 一致(逐文件比对,只差构建产物) | 一致 |
| 凭证、作用域、网关 `McpCredentialFilter` | 一致 | 一致 |
| 服务间签名 | **有**:服务端口只认网关与内部服务签名的请求 | 开发分支无。**待合入**:`fix/security-sync-from-pro`(`1104b5ed`)把同一套签名移植过来,合入后两版一致 |

所以本组篇目对两个版本同样成立;唯一要分版本说的是下面「请求链路」里的签名那一环。
网关 `McpCredentialFilter`、`McpScope`、system 的凭证服务与 oauth 的权限反查(`StpInterfaceBiz` /
`PermissionHolderSupport`)、link 与 rule 的 `*McpInnerController`,两版逐文件一致。

## 模块

| 模块 | 放什么 |
| --- | --- |
| `thinglinks-ai-entity` | 工具返回值 `ai/vo/result/*ResultVO` |
| `thinglinks-ai-biz` | `ai/tool` 能力实现与工具目录。**看不见 MCP SDK**;另有几个只放 package-info 的预留包(见下) |
| `thinglinks-ai-biz-mcp` | `ai/mcp` MCP 协议适配。**唯一引入 MCP SDK 的模块** |
| `thinglinks-ai-controller` | 自检类 HTTP 端点 |
| `thinglinks-ai-facade` | 对外门面(api / boot-impl / cloud-impl 三个空壳,预留;本服务不对外暴露 Facade) |
| `thinglinks-ai-server` | 启动模块。**唯一同时依赖 base 与 system 两个 `cloud-impl` 的地方**,契约测试放这里 |

## 三层分工

```
ai/tool/catalog/  工具目录与调用收口,与协议无关
ai/tool/<域>/     能力实现,按产品视角分域(platform / iot),方法签名不含任何 MCP 类型
ai/vo/result/     工具返回值,白名单裁剪
ai/mcp/           MCP 协议适配。在独立模块 thinglinks-ai-biz-mcp 里
```

**为什么把 SDK 类型关进独立模块**:传输层从有状态换成无状态时,`ai/tool` 一行未改。
协议是会变的,能力不会 —— 这条边界让协议变更的影响面固定住。

原先靠「只在 `ai/mcp` 包里引 SDK」这条约定维持,现在**由 Maven 模块边界在编译期强制**:
`thinglinks-ai-biz` 的依赖里没有 MCP SDK,想在能力层引一个协议类型,编译就过不去。
约定靠自觉,模块边界不靠。

`ai/tool` 下按**能力域**分子包(`platform` 平台基础、`iot` 物联网),不按下游服务分。
模型看到的是能力,不是你的服务拆分;下游服务合并或拆分时,工具的组织方式不该跟着抖。

### 两个出口，一份目录

工具目录与协议适配分在两个模块，因为**将来会有第二个出口**:MCP Server 与控制台聊天台
共用同一批工具,名字、描述、入参 schema 只有一份。各自维护一份清单的话,
加了工具只在一边生效,而两边的表现差异极难归因。

`ai/tool/catalog`(在 `thinglinks-ai-biz`,无协议类型):

| 类 | 管什么 |
| --- | --- |
| `ToolCatalog` | 全部工具的唯一目录。**每个出口都从这里取,不允许各自维护清单** |
| `ToolDefinition` | 能力层与协议层之间的**唯一契约**:name / title / description / inputSchema / outputSchema / readOnly / 执行入口 |
| `ToolGroup` 的八个实现 | 一个能力域一组(`PlatformIdentity` / `PlatformOrg` / `PlatformAudit` / `IotDevice` / `IotMetric` / `IotRule` / `IotOta` / `IotView`)。两处与 skill 调度层的分域不同:`get_my_notifications` 注册在 `PlatformOrg`,`get_product_version_distribution` 注册在 `IotDevice` |
| `ToolDefinition.scope` | 每个工具必填的作用域码(`McpScope`),构造期校验:为 null 或不在 `McpScope.KNOWN` 里直接抛 |
| `ToolInvoker` | 调用的统一收口:序列化、异常归类(`ok` / `bad_argument` / `business` / `unavailable` / `failure`)、度量。异常转成结果而不是抛出;下游超时要用 `ToolErrors.downstreamUnavailable(...)` 抛才会落进 `unavailable` |
| `ToolResult` | 一次调用的结果,与协议无关 |
| `ToolJson` | 返回值序列化配置(独立的 Jackson 2 实例,日期对齐平台格式) |
| `ToolArguments` | 入参读取。共用是因为**同一句话在不同工具上必须表现一致** |
| `ToolInstructions` | 工具编排说明,两个出口共用同一份;`forTools(visible)` 按可见工具裁剪 |
| `ToolOutputSchema` | 从 VO 反射生成出参 schema |

`ai/mcp`(在 `thinglinks-ai-biz-mcp`,唯一有 SDK 的地方):

| 类 | 管什么 |
| --- | --- |
| `McpServerConfiguration` | 装配。**不认识任何具体工具**,从 `ToolCatalog` 取全部条目 |
| `McpToolAdapter` | 把 `ToolDefinition` 转成 MCP 的 `SyncToolSpecification`;`grantedScope()` 从请求头读作用域 |
| `McpScopedTransport` | 包在真实传输外面,按作用域裁 `tools/list`、`initialize` 的 instructions、`resources/templates/list` |
| `McpOriginFilter` | Origin 校验 |
| `McpThingModelResource` | 物模型资源模板(工具之外的第二个协议原语) |

**加工具只碰所属的那个 `ToolGroup`**,装配层与适配层都不用动。

分组按**能力域**,与 `ai/tool` 的分包口径一致,不按下游服务分。

代价是多了一个静默失败面:`ToolCatalog` 注入的是 `List<ToolGroup>`,
**漏标 `@Component` 的那一组不会报错,只是不在列表里** —— 服务照常启动,
`tools/list` 里静默少几个工具。`ToolGroupScanningTest` 守着这条。

## 凭证作用域落在三处

作用域码在 `thinglinks-common` 的 `McpScope`(九个码 + `*` 全部 + 空串「不受约束」),
网关、system、ai 三方共用这一份,控制台的可选项也由 system 的 `/scopes` 从它下发。

| 位置 | 做什么 | 漏了的表现 |
| --- | --- | --- |
| 网关 `McpCredentialFilter` | 先清掉客户端带来的身份头与 `McpScope` 头,再按凭证写入;空值按 `*` | 不清的话客户端自己塞一个 `*` 就绕过,无报错 |
| `ToolCatalog.invoke(name, args, scope)` | **安全边界**:作用域不含就返回「凭证配置而不是账号权限问题」的失败结果 | —— |
| `McpScopedTransport` | 清单侧裁剪:看不见的工具不列、instructions 里对应条目一并删、物模型资源模板同理 | 只拦调用不裁清单,模型照清单去调、次次被拒 |

`McpToolAdapter.grantedScope()` 直接读请求头,前提是工具回调跑在 servlet 线程上
(`immediateExecution(true)`)。改成异步执行时读不到头,**所有凭证都按全开处理**,不报错也查不出来;
取不到头按全开处理,是为了不过网关直连自测时不至于全拒。

作用域限的是**能调哪些工具**,不是能看到哪些数据。

## 请求链路

```
MCP 客户端 ──Bearer tl_mcp_*──▶ 网关
  ContextPathFilter(-1100)    去掉生产部署的 /api 前缀(所以 MCP_ENDPOINT 要写成 https://<域名>/api)
  McpCredentialFilter(-1050)  匹配 /ai/mcp/** 与 /mcp/**;校验凭证(Redis 缓存 60s + 账号/员工会话版本)
                              → 清不可信头、写身份头、Path=/ai/mcp、ClientId=mcp、McpScope;标记已验证
  TokenContextFilter(-1000)   已验证的 MCP 请求原样放过,不再清身份头
  AuthenticationSaInterceptor /ai/mcp/** 在 common.yml 的 anyUser 名单里,不走 Sa-Token 登录与 URI 权限
  [商业版] InternalAuthGatewayFilter(10200)  选定实例后、转发前给 thinglinks-*-server 写 X-Thinglinks-Internal-Auth(覆盖客户端同名头)
  StripPrefix=1 ──▶ thinglinks-ai-server /mcp
  [商业版] InternalAuthFilter  没有有效签名一律 403「请通过网关访问」(/actuator/** 除外)
  → ToolCatalog → 下游 Facade ──HTTP Interface /inner/**──▶ 各业务服务
  [商业版] 服务间调用按 signed-services 清单自动签名,下游同样校验
```

网关现在默认拒绝没有登记权限的接口(旧开关 `notConfigUriAllow` 已移除),但 MCP 路径走 anyUser,不受影响;
部署时 Nacos `common.yml` 的 anyUser 里**必须有** `/ai/mcp/**` 与 `/mcp/**`。

## 可观测与审计:现在有什么

| 什么 | 在哪 | 注意 |
| --- | --- | --- |
| 每次工具调用的入参 | ai 服务日志 `[ai-tool] call tool=… arguments=…`(`ToolInvoker`) | 身份不在入参里,可以整个打 |
| 每次调用的耗时、体积与归类 | `[ai-tool] done tool=… elapsed=…ms outcome=… chars=…` | `outcome` 即 `ok` / `bad_argument` / `business` / `unavailable` / `failure`;`chars` 是模型要读进上下文的量 |
| 各工具自己的业务日志 | `[ai-mcp] <方法名> tenantId=…` | 每个工具类各打一行,含条数与截断 |
| 作用域拦截 | `[ai-tool] 作用域拦截 tool=… required=… granted=…` | info 级 |
| 凭证管理动作 | 平台操作日志(`DefMcpCredentialController` 上的 `@WebLog`:查看明文、修改、启停、删除) | 查看明文**不记响应体**,明文不进日志表。**现状缺陷**:「新建MCP凭证」那条注解挂在了 `scopes()` 上,真正的 `create()` 没有注解 —— 新建不留痕,打开新建弹窗拉作用域清单反而记一条「新建MCP凭证」;「修改MCP凭证名称」实际也改作用域 |
| 凭证最近使用 | 凭证表 `lastUsedTime` / `lastUsedIp` | 只在**缓存回源**时写,精度到 60 秒缓存周期;被拒的请求不记 |

**MCP 工具调用不进平台操作日志。** 操作日志切面只拦 `com.mqttsnet.basic.base.controller.*` 与 `@WebLog`,
而 `*McpInnerController` / `*OpenInnerController` 都不在其中。所以 `get_operation_audit` 查不到「谁通过 MCP 查过什么」,
租户级的调用审计与用量统计是 `ai/audit` 预留包要做的事,现在只有服务日志。
`check_mcp_connection` 返回的 `logTraceId` 可以拿去日志里串起同一次调用。

## 下游取数的分层约定

一条链路上有三个角色,职责不能混:

- **Service 只取数** —— 零脱敏、零 MCP 语义。它同时服务控制台,不该知道 MCP 的存在
- **Converter 做白名单裁剪与脱敏** —— 决定哪些字段能出去
- **Controller 与 boot-impl Facade 共用同一个 Converter** —— 两条部署路径的出参形状因此不会漂

cloud 部署走 HTTP 到下游 controller,boot 部署直调 facade 实现。共用 Converter 是让这两条路
产出同一个形状的唯一办法;各写各的,迟早有一边多带一个字段出去。

## 预留包

`ai/audit`(工具调用审计与租户用量)、`ai/auditor`(阈值体检器,纯 Java 不调模型)、
`ai/proposal`(动作草案:模型给出的变更先落草案,由人在原页面确认后才生效)。

`proposal` 这个包的存在本身是一条设计声明:**写操作的出路是草案 + 人确认,不是给模型开写权限。**
被问到「能不能帮我改一下」时,答案是给建议并指向控制台,不是找一个能写的接口。

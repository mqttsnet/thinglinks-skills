# 传输与端点

## 为什么用无状态传输

工具全是只读查询,不需要服务端主动推送。有状态时会话是实例内存态,多副本下要让网关按
`Mcp-Session-Id` 做一致性哈希,滚动更新与缩容会断会话 —— 为一组只读查询付这个代价不值。

改回有状态只需在 `ai/mcp` 内换成 `WebMvcStreamableServerTransportProvider`,本包之外无需改动。
这正是「SDK 类型只出现在 `ai/mcp`」那条约定换来的:协议选型是可逆的。
唯一要跟着换的是 `McpScopedTransport` —— 它实现的是无状态传输接口,换成有状态传输时得另写一种包法;
图省事把这层删掉的话,作用域裁剪会悄悄消失(调用侧仍会拦,但清单里会列出用不了的工具)。

客户端侧对应配置是 **Streamable HTTP**,不是 SSE。

## 端点路径有三处,必须同时改

| 位置 | 值 |
| --- | --- |
| 对外(网关) | `/ai/mcp` |
| 服务侧(`StripPrefix=1` 之后) | `/mcp` |
| 常量与配置 | `McpConstant.MCP_PATH`、`McpServerConfiguration.MCP_ENDPOINT`、网关路由,以及 Nacos `common.yml` anyUser 里的 `/ai/mcp/**` 与 `/mcp/**` |

只改其中一处,客户端连不上,**且没有任何报错** —— 请求打在一个不存在的路径上,
服务日志干净,客户端只显示连接失败。这是排查成本最高的一类改动,所以三处一起改。

## SDK 版本

当前 **MCP Java SDK 2.0.1**(两个版本一致)。`thinglinks-dependencies-parent` 里有两个属性、两个 BOM:

| 属性 | 管什么 |
| --- | --- |
| `mcp-sdk.version` → `io.modelcontextprotocol.sdk:mcp-bom` | 协议与服务器本体(`mcp-core` / `mcp-json`) |
| `spring-ai.version` → `org.springframework.ai:spring-ai-bom` | **只用它管** WebMvc 传输件 `org.springframework.ai:mcp-spring-webmvc` |

- 传输件从 SDK 1.0 起搬到了 `org.springframework.ai` 下,两个 groupId 并存是正常状态;
  没有引入任何 Spring AI starter,服务器仍由 `McpServerConfiguration` 自己装
- **`mcp-bom` 必须排在 `spring-ai-bom` 前面**:import 是先声明者胜,
  排后面时传输件带进来的 `mcp-core` 版本会压过项目选定的那个
- 子构件必须同版本发布,**错配的症状是运行期 `NoSuchMethodError` 而不是编译失败**,
  所以不要逐个钉子构件版本,只动 bom

升级后必跑 `thinglinks-ai-biz-mcp` 的 `McpProtocolHandshakeTest`:它拿真实 JSON-RPC 报文走装好的服务器,
协议版本协商、新客户端能力字段(如 `sampling.tools`)的反序列化、作用域裁剪都在这条路上 ——
旧 SDK 遇到不认识的客户端能力会在协商之前就失败,整个连接建不起来。

## 装配上的三个开关

| 写法 | 为什么 |
| --- | --- |
| `.immediateExecution(true)` | 工具回调必须在 servlet 线程上同步执行:身份靠 `ContextUtil` 的 ThreadLocal,作用域靠读请求头。切到 `boundedElastic` 后两者都取不到 —— 身份全空、**所有凭证按全开处理**,都不报错 |
| `.validateToolInputs(false)` | 关掉 SDK 2.x 默认打开的入参 JSON Schema 校验。它会拒掉本来能跑的调用(`limit` 写成 `"3"`、超过 `maximum`),拒绝语也不是平台那句可执行的中文指引。入参校验交给能力层的 `ToolArguments` 与各工具;内嵌 schema 本身仍在 `build()` 时按 2020-12 元模式校验 |
| `McpServer.sync(new McpScopedTransport(transport, toolCatalog))` | SDK 的 `tools/list` 是启动时定死的一份,没有按请求的钩子;包一层传输在 JSON-RPC 结果对象上按作用域裁剪。去掉作用域时删掉这一层即可 |

## Origin 校验与自检端点

`McpOriginFilter` 是普通 Servlet 过滤器(最高优先级,挂 `/mcp` 与 `/mcp/*`),不用 SDK 的 `securityValidator` ——
后者把 `HttpHeaders` 当 `Map` 传,Spring Framework 7 起运行期抛 `IncompatibleClassChangeError`。
没有 `Origin` 头一律放行(命令行与桌面客户端不发);带了且不在 `thinglinks.mcp.allowed-origins`
(环境变量 `MCP_ALLOWED_ORIGINS`,默认空 = 不接受任何浏览器直连)里就 403 `{"error":"Origin not allowed"}`。
用 403 不用 401,免得客户端去重取凭证。

同一前缀下还有 `GET /mcp/whoami`(`McpDiagnosticController`,对外 `/ai/mcp/whoami`),不经 MCP 协议,
直接回显还原出的身份,见 `client-integration.md`。它在凭证过滤与 Origin 校验的覆盖范围内,不受作用域约束。

## 已知偏离

`tl_mcp_*` 静态长效 Bearer 偏离规范推荐的 OAuth 2.1。规范里鉴权是 `OPTIONAL`,故非违规。
这是有意选择:静态 key 是所有 MCP 客户端配置的最小公分母,换 OAuth 会把「配一行 key」
变成「跑一遍授权流」。退出路径是官方的 OAuth Client Credentials 扩展。

# 构建与测试

## 新环境先装框架仓

`com.mqttsnet.basic:*` 不在任何公开仓,根 pom 也没有消费用的 `<repositories>`,不先装框架仓整个 cloud 都编不动:

- 商业版:先构建安装 `thinglinks-util-pro`(当前 1.0.9)
- 开源版:先构建安装 monorepo 里的 `thinglinks-util`(1.5.0),再编 `thinglinks-cloud`

## `mvn -pl` 必须带 `-am`

漏了 `-am` 的报错与 Lombok 注解处理失效**一模一样**:大批「找不到符号」,而且报在没改过的文件上。
先加回 `-am` 重跑,再怀疑注解处理 —— 顺序反了会白查半天。

## 测试落在哪一层

| 测什么 | 放哪 | 为什么 |
| --- | --- | --- |
| 工具取数与裁剪 | `thinglinks-ai-biz` | mock Facade,快 |
| 可选入参对齐 | `thinglinks-ai-server` | 唯一同时依赖 base 与 system 两个 `cloud-impl` 的模块,能反射到真实 HTTP Interface |
| `ToolInstructions` 与工具清单一致 | `thinglinks-ai-biz` | 加工具忘了同步会红 |
| 每个 `ToolGroup` 都能被组件扫描发现 | `thinglinks-ai-biz` | 漏标 `@Component` 的那一组,工具会静默消失 |
| `ToolDefinition` 转协议规格 | `thinglinks-ai-biz-mcp` | 适配层单独有测试,与能力层分开 |
| 作用域判定、目录与说明按作用域裁剪 | `thinglinks-ai-biz`(`ToolScopeTest` / `ToolCatalogScopeTest` / `ToolInstructionsScopeTest`) | 放行错了不会报错 |
| 真实 JSON-RPC 握手(协议协商、清单裁剪) | `thinglinks-ai-biz-mcp`(`McpProtocolHandshakeTest`) | `listTools()` 看不出报文层的问题;升级 SDK 后必跑 |
| 根节点 schema 为 object | `thinglinks-ai-biz-mcp`(`ToolOutputSchemaTest`) | 严格客户端会整份清单拒收 |
| 作用域码与控制台选项同源 | `thinglinks-system-biz`(`McpScopeContractTest`) | 两边漂了都是静默的 |
| facade 装配 | `thinglinks-ai-server`(`ToolFacadeWiringTest`;可选入参是 `OptionalArgumentContractTest`) | biz 只需接口,少 cloud-impl 编译全过、启动才炸 |
| 协议层用真实工具组装服务器 | `thinglinks-ai-biz-mcp`(`RealToolGroups` 扫描全部 `ToolGroup`,`IdentityTool` 用真身) | SDK 2.x 在 `build()` 时按 2020-12 元模式校验每个内嵌 schema,不合法表现为服务起不来 |

## 本地真机验证要过网关

curl 的地址用网关 `http://127.0.0.1:18760/ai/mcp`,不要直连 AI 服务 `18800`:
商业版服务端口只认带服务间签名的请求,直连一律 403「请通过网关访问」;
开源版(开发分支)能直连,但拿不到网关写入的身份头与作用域头 —— 身份全空、作用域按全开,验出来的结果不代表线上;
待合入 `fix/security-sync-from-pro` 后开源版直连同样 403。
商业版确需绕过网关排障时,把网关与相关服务的 `thinglinks.security.internal-auth.enabled` 一起关掉,仅限本机。

## 单元测试照不到的三处

这三处只能靠真机调用发现,加工具时逐条过:

1. **可选入参**:mock 掉 Facade,跨不到 HTTP Interface 的 `@RequestParam` 校验
2. **outputSchema 校验**:mock 跨不到序列化与 schema 校验
3. **模型选不选得中**:`tools/list` 通过不代表模型会用它,要挂真实客户端问一句自然语言

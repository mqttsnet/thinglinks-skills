# 下游契约:inner 端点与数据范围

> 官网:[MCP 服务与工具扩展](https://thinglinks.mqttsnet.com/develop/business/ai/mcp-tool.md)、[服务间调用](https://thinglinks.mqttsnet.com/develop/backend/service-call.md)、[数据权限](https://thinglinks.mqttsnet.com/develop/platform/data-permission.md)。本篇只写 MCP 链路上的特殊之处。

## 端点与命名

- 新端点放 `/inner/mcp/<域>`(现有 device / product / rule / view),产物命名 `XxxMcpResultVO` + `XxxMcpConverter`。在这些 VO 上加字段等于直接发给模型。
- 不要挂到 `/inner/deviceOpen` 这类 controller 上:带 `ByNorthbound` 后缀的是给第三方的北向接口,出参被外部钉住。
- 历史遗留:设备分组、产品版本分布、OTA 三个工具、桥接轨迹、组织树、成员、站内信走的仍是 `*ByNorthbound` 方法,新端点别照抄。
- Service 只取数;裁剪与脱敏在 Converter;**controller 与 boot-impl 共用同一个 Converter**,否则两种部署的出参会漂。字典字段要回显名称,MCP 出参不实现回显接口,就地替换。
- biz 只依赖 `*-api`,少了 `cloud-impl` 编译能过、`thinglinks-ai-server` 启动才失败,靠 `ToolFacadeWiringTest` 守。

## 数据范围:代码里开了,默认不收窄

`DataScopeHelper.startDataScope("<主表>")` 一次只对下一条查询生效。拦截器按请求头里的页面路径找配置,而 MCP 的路径恒为 `/ai/mcp`:

| 企业怎么配 | 效果 |
| --- | --- |
| 没有为 `/ai/mcp` 配(新部署默认) | 不加条件,看到本企业全部数据 |
| 默认库 `def_resource` 有 `path=/ai/mcp` 的启用菜单,其下挂了数据权限(`resource_type=60`) | 按角色分到的那条收窄,没有就取默认项 |
| 按部门划分,但员工没有所属机构 | 只看本人创建的数据 |

- 官网「作用域」一节写数据范围「和在控制台里一样」,与上表不符;以本表为准。租户隔离由数据源切换保证,不受影响。
- 主表取「数据从哪张表出」。选错表等于没开,不报错。
- 查本人的端点不开;查他人或全企业的端点都要开。
- **走缓存的链路上它无效**,所以取缓存或时序数据前,先做一次带范围的设备查询(影子、`TimeseriesTool`、`MetricStatsTool` 都是先调 `getDevice`)。新端点照这个做法。

## 服务间签名

商业版调下游 `/inner/**` 自动签名,写接口不用额外处理;直连下游端口 403「请通过网关访问」是预期行为。密钥、时钟偏差与本机调试见 [internal-api-governance](../../../thinglinks-cloud/references/security/internal-api-governance.md)。两版的服务端口都只在内网开放。

---

> 📌 **最后核对**:代码 2026-12-19(两版开发分支),官网比对 2026-12-22。

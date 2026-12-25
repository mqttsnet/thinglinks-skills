# 下游契约:inner 端点与数据范围

> 官网:[MCP 服务与工具扩展](https://thinglinks.mqttsnet.com/develop/business/ai/mcp-tool.md)、[服务间调用](https://thinglinks.mqttsnet.com/develop/backend/service-call.md)、[数据权限](https://thinglinks.mqttsnet.com/develop/platform/data-permission.md)。本篇只写 MCP 链路上的特殊之处。

## 端点与命名

- 新端点放 `/inner/mcp/<域>`(现有 device / product / rule / view),产物命名 `XxxMcpResultVO` + `XxxMcpConverter`。在这些 VO 上加字段等于直接发给模型。
- 不要挂到 `/inner/deviceOpen` 这类 controller 上:带 `ByNorthbound` 后缀的是给第三方的北向接口,出参被外部钉住。
- 历史遗留:设备分组、产品版本分布、OTA 三个工具、桥接轨迹、组织树、成员、站内信走的仍是 `*ByNorthbound` 方法,新端点别照抄。
- Service 只取数;裁剪与脱敏在 Converter;**controller 与 boot-impl 共用同一个 Converter**,否则两种部署的出参会漂。字典字段要回显名称,MCP 出参不实现回显接口,就地替换。
- biz 只依赖 `*-api`,少了 `cloud-impl` 编译能过、`thinglinks-ai-server` 启动才失败,靠 `ToolFacadeWiringTest` 守。

## 数据范围

`DataScopeHelper.startDataScope("<主表>")` 一次只对下一条查询生效。用哪个页面的配置,两版不同:

| 版本 | 规则 |
| --- | --- |
| 商业版 1.0.9 | 由 `DataScopeTables` 按表决定页面,与请求路径无关,所以 MCP 和控制台同一套范围。没登记的表仍按请求路径找,MCP 查不到配置就不过滤,**新表要先登记** |
| 开源版 1.5.0 | 按请求头里的页面路径找,MCP 恒为 `/ai/mcp`,默认没有配置,看到本企业全部数据。要收窄就在 `def_resource` 建 `path=/ai/mcp` 的启用菜单并挂数据权限(`resource_type=60`) |

规则细节见 [auth.md](../../../thinglinks-cloud/references/system/auth.md)。租户隔离由数据源切换保证,不受影响。

- 主表取「数据从哪张表出」。选错表等于没开,不报错。
- 查本人的端点不开;查他人或全企业的端点都要开。
- **走缓存的链路上它无效**,所以取缓存或时序数据前,先做一次带范围的设备查询(影子、`TimeseriesTool`、`MetricStatsTool` 都是先调 `getDevice`)。新端点照这个做法。

## 服务间签名

商业版调下游 `/inner/**` 自动签名,写接口不用额外处理;直连下游端口 403「请通过网关访问」是预期行为。密钥、时钟偏差与本机调试见 [internal-api-governance](../../../thinglinks-cloud/references/security/internal-api-governance.md)。两版的服务端口都只在内网开放。

---

> 📌 **最后核对**:2026-12-25(数据范围,商业版 `32ff0c7c9`、开源版 `fa656ad7`),其余代码 2026-12-19;官网比对 2026-12-22。

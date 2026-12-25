# 服务间调用(Spring HTTP Interface)

> 官网:[服务间调用](https://thinglinks.mqttsnet.com/develop/backend/service-call.md)、[代码结构](https://thinglinks.mqttsnet.com/develop/architecture/project-structure.md)、[请求链路](https://thinglinks.mqttsnet.com/develop/architecture/request-flow.md)。本篇只写官网没有的代码细节。

**先判版本**:开源版 1.5.0 与商业版 1.0.9 是 HTTP Interface;**开源版 1.4.x 及以前是 OpenFeign**(看 `.thinglinks-product.env` 的 `THINGLINKS_COMPONENT_VERSION`,或 grep `@HttpExchange` / `@FeignClient`)。
两版在这层的实质差异:服务间签名(商业版有;grep `InternalAuthRequestInterceptor` 确认)和灰度选实例(见 `gateway.md`)。

## boot / cloud 双实现

facade 拆 `-api`、`-cloud-impl`(委托 `*Api` + fallback)、`-boot-impl`(调本地 `@Service`)。两个 impl **注册同一个 bean 名**,只打包其中一个,别假设只有一个实现类。
boot-impl 是合并部署预留,仓库没有单体启动工程。设备下行 `DeviceDownlinkFacade` 同一套机制。

cloud 实现注入 `*Api` 要 `@Autowired @Lazy`,否则 `thinglinks-gateway-server` 启动失败(网关依赖 base / system / oauth 的 `*-cloud-impl`)。官网示例用构造器注入,给网关会依赖的模块照抄会踩到。

## 注册与降级

- 注册类在 `<模块>-cloud-impl` 的 `com.mqttsnet.thinglinks.http` 包;一个类可挂多个 group(如 `LoginUserHttpServiceConfiguration` 接 base / oauth / system)。video-cloud-impl 按能力拆了四个,新增前先看现有写法。
- `@HttpExchange` 有的接口写在类上,有的写完整路径在方法上(如 `DefUserApi`),别把前缀拼重;接口上没有服务名和 fallback。
- `common.yml` 的熔断包装所有 group,缺 fallback 到**调用时**才抛 `NoFallbackAvailableException`。`@HttpServiceFallback` 一个接口一条。
- fallback 必须 `return R.timeout()`:上游靠 `R.TIMEOUT_CODE` 区分「下游不可用」和「没有数据」。
  重试只看异常、null 或 `code == R.TIMEOUT_CODE`;`getIsSuccess()` 对业务失败也是 false(现成写法:video-server `TenantListLoader`)。
- 所有 group 默认读超时 15 秒(`spring.http.clients.read-timeout`)。慢接口单独放宽,别改全局,写法见商业版 `BaseServerHttpServiceConfiguration`(文件上传 10 分钟)。

## header 透传

util `thinglinks-cloud-starter` 的 `HttpServiceAutoConfiguration` 给所有 group 挂 `HttpServiceHeaderInterceptor`:优先取当前 Servlet 请求头,异步线程回退到 `ContextUtil.getLocalMap()`;过滤空值、单值写入,名单见 `CONTEXT_HEADER_NAMES`(外加 Seata XID)。

- 请求线程里先 `ContextUtil.setTenantId(x)` 再调下游,**下游连的是 x 的库,`TenantId` 却还是请求头里的**(只有两个库名头跟着换)。下游要用租户 ID 时做成接口参数。
- `Authorization` 也透传,MCP 链路上它就是 `Bearer tl_mcp_…` 凭证,下游别打进日志。
- `x-feign: true` 是遗留头名,不代表还在用 Feign,也没有代码凭它信任请求。

## 服务间签名(商业版,客户端一侧)

- `InternalAuthAutoConfiguration`(仅 Servlet 且 `thinglinks.webmvc.header=true`)把 `InternalAuthRequestInterceptor` 挂到平台服务的 group 上。
  **group 名决定签不签**:新平台服务不按 `thinglinks-*-server` / `-executor` 命名会被下游 403;外部系统反过来不要取这种名字,否则签名发给外部。`bifromq-api`、`thinglinks-job-admin` 不签。
- 手写 `RestTemplate` / `RestClient` 不会自动带签名:改成 HTTP Interface,或像 `PluginInfoServiceImpl`、网关 `OpenApi3Controller` 那样注入 `ObjectProvider<InternalAuthRequestInterceptor>`。
- **下游 403 会被熔断包成 `R.timeout()` 或异常**:「下游一直不可用」时先查下游日志 `[internal-auth] 拒绝未经网关签名的请求`。服务端与密钥见 `../security/internal-api-governance.md`。

## 开源版 1.4.x 及以前(只在维护旧版时用)

`@FeignClient(name = "${thinglinks.feign.tenant-server:thinglinks-broker-server}", path = "/inner/…", fallback = XxxApiFallback.class)` + `@PostMapping`;
服务名可用占位符覆盖,fallback 在 `api.hystrix` 包,不需要注册配置类。旧版代码:`git -C <monorepo> show main:thinglinks-cloud/<path>`。

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0),Feign 写法取自开源版 `main` 1.4.0;官网比对 2026-12-22。

# 服务间调用(Spring HTTP Interface)

> **两条线当前都用 Spring HTTP Interface**:商业版 1.0.9 与开源版 1.5.0 的 cloud 里
> `@FeignClient` 为 0、`@HttpExchange` 客户端写法一致。OpenFeign 只存在于**开源版 1.4.x 及以前**
> (已发布的 `main`)。判定:看根目录 `.thinglinks-product.env` 的 `THINGLINKS_COMPONENT_VERSION`,
> 或直接 grep `@HttpExchange` / `@FeignClient`。
>
> 两条线在这一层**唯一的实质差异是服务间签名**:商业版给平台服务分组的请求自动加
> `X-Thinglinks-Internal-Auth`(见下文「服务间签名」);开源版 1.5.0 开发分支还没有,
> 待合入:开源版 `fix/security-sync-from-pro`(`1104b5ed`)移植了同一套。
> 动手前 grep `InternalAuthRequestInterceptor` 确认当前检出有没有它。

| | 写法 |
| --- | --- |
| 客户端接口 | `@HttpExchange` + `@GetExchange` / `@PostExchange` |
| 服务名写在哪 | **不在接口上**,在 `@ImportHttpServices(group=…)` |
| 降级 | `@HttpServiceFallback`,类放 `api.fallback` |
| 底层 | `RestClient` + Spring Cloud CircuitBreaker |

不变的部分:`/inner/**` 治理、header 透传语义、boot/cloud 双实现、`@Lazy` 注入约束、
`R` 信封与 `R.timeout()` 语义。其余看 `../security/internal-api-governance.md` 与 `architecture.md`。

---

## HTTP Interface 三件套

一个下游调用要三样东西齐了才能跑起来,少任何一样的症状都不是编译错误。

### 1. 接口 —— 只声明路径,不声明目标

```java
@HttpExchange("/inner/deviceDownlinkOpen")
public interface DeviceDownlinkApi {

    @Operation(summary = "设备下行派发")
    @PostExchange(url = "/dispatch", contentType = MediaType.APPLICATION_JSON_VALUE)
    R<?> dispatch(@RequestBody DownlinkCommand command);
}
```

- `@HttpExchange` 的值就是老 `@FeignClient(path=…)`,**必须与下游 controller 的 `@RequestMapping` 成对**。
  也有接口写成裸 `@HttpExchange`、把完整路径放在方法上(如 `DefUserApi`),两种都合法 ——
  照抄之前先看清这个接口把前缀放在哪一层,别把路径拼重
- 方法上是 `@GetExchange` / `@PostExchange`,不是 `@GetMapping` / `@PostMapping`;
  请求体仍用 `@RequestBody`,`contentType` 写在 `@PostExchange` 上而不是 `consumes`
- **接口上没有服务名、没有 fallback**。照 Feign 的习惯往这里加 `name=` 会直接编译不过

### 2. 注册类 —— 在这里绑服务名与降级

放 `<模块>-cloud-impl` 的 `com.mqttsnet.thinglinks.http` 包,通常**一个 facade 实现模块一个类**
(可以在里面注册多个 group),命名 `<服务>ServerHttpServiceConfiguration`;video-cloud-impl 按能力拆成了四个
(`VideoServerHttpServiceConfiguration` 与 `VideoRecordStream*` / `VideoRecordDeviceControl*` / `VideoOutboundRtpRecovery*HttpServiceConfiguration`),
新增前先看目标模块现有的是哪种:

```java
@Configuration(proxyBeanMethods = false)
@ImportHttpServices(
        group = "thinglinks-view-server",
        types = ViewProjectMcpApi.class)
@HttpServiceFallback(group = "thinglinks-view-server",
        service = ViewProjectMcpApi.class, value = ViewProjectMcpApiFallback.class)
public class ViewServerHttpServiceConfiguration {
}
```

- **`group` 就是 Nacos 服务名**,按服务发现负载均衡。一个类里可以写多个 `@ImportHttpServices`
  指向不同 group —— `LoginUserHttpServiceConfiguration` 同时接 base / oauth / system 三个,
  `BrokerServerHttpServiceConfiguration` 同时接 `thinglinks-broker-server` 与外部的 `bifromq-api`,
  `BaseServerHttpServiceConfiguration` 里还有调度中心 `thinglinks-job-admin`
- `types` 是数组,同一 group 的接口都列进去
- `@HttpServiceFallback` **一个接口一条**,不能合并
- 导入包是 `org.springframework.web.service.registry.ImportHttpServices` 与
  `org.springframework.cloud.client.circuitbreaker.httpservice.HttpServiceFallback`
- **group 名同时决定签不签名**(商业版):命中 `signed-services`(默认 `thinglinks-*-server`、
  `thinglinks-*-executor`)的才带签名。新平台服务不按这个命名,调用会被下游 403;
  外部系统反过来**不要**取成这种名字,否则签名会发给外部

### 3. Fallback —— 必须有,而且必须返回 `R.timeout()`

```java
public class ViewProjectMcpApiFallback implements ViewProjectMcpApi {
    @Override
    public R<List<ViewProjectMcpResultVO>> listProjects(String name, Integer status, Integer limit) {
        return R.timeout();
    }
}
```

`common.yml` 开了 `spring.cloud.circuitbreaker.http-services.enabled: true`,
**它会包装所有 group** —— 缺 fallback 的接口在调用时抛 `NoFallbackAvailableException`,
不是启动时报错。所以「新增一个 HTTP Interface」这件事的完成标准是三件套齐,不是接口写完。

返回 `R.timeout()` 不是随手挑的:上游靠 `R.TIMEOUT_CODE` 把「下游暂时不可用」与
「确实没有这条数据」分开。返回 `R.fail()` 或 null 会让上游把熔断当成业务空结果,
MCP 那条链路上的表现就是 401 与 503 混在一起(见 `ai-mcp-service.md`)。

调用方决定「要不要重试」时同样按 code 判:只有抛异常、响应为 null 或 `code == R.TIMEOUT_CODE`
才算依赖不可达。`getIsSuccess()` 对超时和业务失败都是 false,拿它当重试条件会把业务失败也重试;
成功但列表为空是正常结果,不重试。video-server 的 `TenantListLoader`(取租户列表,短退避)是现成写法。

> 下游返回 403「请通过网关访问」时同样会被熔断包成 `R.timeout()` 或异常 —— 排查「下游一直不可用」
> 先看下游日志有没有 `[internal-auth] 拒绝未经网关签名的请求`。

## 外部固定地址不走服务发现

BifroMQ 这类不在 Nacos 里的目标,group 名不是服务名,基址在配置里给:

```yaml
spring:
  http:
    serviceclient:
      bifromq-api:
        base-url: ${BIFROMQ_API_SERVER:http://127.0.0.1:18091}
```

对应 `group = "bifromq-api"`。外部 API **两种部署都要调**,所以 boot-impl 与 cloud-impl
各自都注册了这个 group(`BifroMqHttpServiceConfiguration` / `BrokerServerHttpServiceConfiguration`)。

超时是全局的:`spring.http.clients.connect-timeout: 30s` / `read-timeout: 15s`,
底层 `spring.http.clients.imperative.factory: http-components`。

## header 透传由框架层做,业务不用管

`thinglinks-util` 的 `thinglinks-cloud-starter`(商业版仓 `thinglinks-util-pro`;开源版 1.5.0 起在
monorepo 的 `thinglinks-util/`)里,`HttpServiceAutoConfiguration` 给所有 group 挂上
`HttpServiceHeaderInterceptor`:同步调用优先透传当前 Servlet 请求头,
没有 Servlet 上下文(异步线程)时回退到 `ContextUtil.getLocalMap()`。

透传的是 `ApplicationId`、`Token`、`Authorization`、租户、用户、员工、`Uuid`、公司/部门、数据源池名、`Path`、`ClientId`、locale、trace、灰度版本、
`stop` / `proceed`、`X-Real-IP` / `x-forwarded-for` 这一组(`CONTEXT_HEADER_NAMES`),外加 Seata XID。它会**过滤空值并写成单值 header**,
所以不会再出现重复 trace 头。`Authorization` 也在里面:MCP 链路上它就是 `Bearer tl_mcp_…` 凭证本身,下游别把这个头打进日志。

> 拦截器仍会写 `x-feign: true`(常量 `ContextConstants.FEIGN`),那只是遗留的 header 名,
> 见到它不代表这条链路还在用 Feign;**下游也没有任何代码凭它信任请求**(网关会把客户端带来的这个头剥掉)。
> 商业版里真正证明「来自内部」的是下面的签名头。

## 服务间签名(商业版)

下游 `HeaderThreadLocalInterceptor` 直接用 `TenantId`、`UserId` 等请求头建立上下文,所以商业版要求
平台服务只接受网关或内部服务签过名的请求。客户端一侧:

- `thinglinks-sa-token-ext` 的 `InternalAuthAutoConfiguration`(仅 Servlet 服务且
  `thinglinks.webmvc.header=true`,即微服务模式)装配 `InternalAuthRequestInterceptor`,
  通过 `RestClientHttpServiceGroupConfigurer` 只挂到命中 `signed-services` 的 group 上;
  `bifromq-api`、`thinglinks-job-admin` 不带签名。网关排除了 sa-token-ext,由 `GatewayInternalAuthConfig` 自己装
- 手写 `RestTemplate` / `RestClient` 调平台服务**不会**自动带签名:要么改成 HTTP Interface,
  要么像 `PluginInfoServiceImpl`(只给 Nacos 里注册的规则实例签名)、网关 `OpenApi3Controller`
  那样注入 `ObjectProvider<InternalAuthRequestInterceptor>` 显式写头
- 单体(boot)部署没有服务间 HTTP 调用,不装配、也不要求密钥

服务端校验、密钥、轮换与 403 排查见 `../security/internal-api-governance.md`。

## `@Lazy` 仍然必须加

facade 的 cloud 实现注入 `*Api` 时要 `@Autowired @Lazy`:

```java
@Autowired
@Lazy  // 一定要延迟加载，否则 thinglinks-gateway-server 无法启动
private DefUserApi defUserApi;
```

网关 server 依赖 `*-cloud-impl`,不延迟加载会在网关启动阶段触发客户端代理构建而起不来。
这条从 Feign 时代延续下来,换成 HTTP Interface 后没有失效。

## 加一个下游调用的自检清单

1. 接口 `@HttpExchange` 路径与下游 controller `@RequestMapping` 是否成对(都带 `/inner`)
2. 方法注解是不是 `*Exchange` 而不是 `*Mapping`
3. `@ImportHttpServices` 的 group 是不是**真实 Nacos 服务名**;商业版再确认它落在 `signed-services` 里
4. `@HttpServiceFallback` 补了没有,fallback 返回的是不是 `R.timeout()`
5. facade cloud 实现注入处有没有 `@Lazy`
6. 调用方模块的 pom 依赖了目标服务的 `*-cloud-impl` 没有(只依赖 `-api` 时编译全过、启动才炸)
7. 网关访问 `/xxx/inner/**` 仍被拒绝;商业版里绕过网关直连服务端口也应 403

## 开源版 1.4.x 及以前的 Feign 写法(仅维护旧版时参考,勿混用)

```java
@FeignClient(name = "${thinglinks.feign.tenant-server:thinglinks-broker-server}",
             fallback = DeviceDownlinkApiFallback.class,
             path = "/inner/deviceDownlinkOpen")
public interface DeviceDownlinkApi {
    @PostMapping(path = "/dispatch", consumes = MediaType.APPLICATION_JSON_VALUE)
    R<?> dispatch(@RequestBody DownlinkCommand command);
}
```

服务名可用配置占位符覆盖,fallback 类在 `api.hystrix` 包,不需要单独的注册配置类。
旧版读法:`git -C <monorepo> show main:thinglinks-cloud/<path>`。

---

> 核对基线 2026-12-19:商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`,1.0.9,util 对照 `thinglinks-util-pro`)
> 与开源版 monorepo `thinglinks`(`feature/202612_v1.5`,1.5.0);Feign 写法取自开源版 `main`(1.4.0);签名移植对照开源版 `fix/security-sync-from-pro`。

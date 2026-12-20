# cloud-starter(服务间调用底座)

`com.mqttsnet.basic.cloud.*`。它给下游服务提供三件事:**HTTP 客户端连接池、上下文 header 透传、
灰度负载均衡**。四个自动配置在 `META-INF/spring/…AutoConfiguration.imports` 里声明:
`HttpClientPoolAutoConfiguration` / `RestTemplateConfiguration` / `HttpServiceAutoConfiguration` /
`GrayscaleConfig`。商业版 1.0.9 与开源版 1.5.0 的本模块代码相同。

## OpenFeign 已被移除

商业版 1.0.9、开源版 1.5.0 起本 starter **不再提供 OpenFeign 装配**。删掉的是 `OpenFeignAutoConfiguration`、
`SentinelAutoConfiguration`、`LampSentinelInvocationHandler`、`SentinelFeignBuilder`、
`LampFeignClientsRegistrar`、`FeignAddHeaderRequestInterceptor`、`DateFormatRegister`
以及两个 Feign 日志类;取而代之的是 Spring 的 **HTTP Interface**(`RestClient` +
`@HttpExchange`)。

> **只有开源版 1.4.x 及以前还有 Feign**:那时依赖 util 1.0.8.x,Feign 装配还在。
> 判断某个仓属于哪一边看它自己的 `.thinglinks-product.env` 的 `THINGLINKS_UTIL_VERSION`。
> 上层怎么写客户端接口见 [`thinglinks-cloud` / service-rpc](../../thinglinks-cloud/references/system/service-rpc.md)。

## HTTP Interface 装配

`HttpServiceAutoConfiguration` 在 classpath 有 `RestClient` + `RestClientHttpServiceGroupConfigurer`
时生效,做的事只有一件:**给所有 group 挂上 `HttpServiceHeaderInterceptor`**。

它不定义 group、不绑服务名 —— 那是消费方用 `@ImportHttpServices` 声明的。本 starter
只保证「无论哪个 group,上下文都会透传」。

要换掉它:拦截器按类型 `@ConditionalOnMissingBean`,configurer 按 bean 名
`httpServiceHeaderGroupConfigurer` 判断,自己定义同类型或同名 bean 即可。

> 拦截器链上不止这一个。商业版 cloud 的服务间签名 `InternalAuthRequestInterceptor` 在 cloud 的
> `thinglinks-common`(由 `thinglinks-sa-token-ext` 的 `InternalAuthAutoConfiguration` 另挂一个 configurer),不在 util;
> 开源版 cloud 1.5.0 目前没有;**待合入**:开源版 `fix/security-sync-from-pro`(`1104b5ed fix(security): 服务端口只接受网关与内部服务签名的请求`)
> 已移植同名的 `InternalAuthRequestInterceptor` / `InternalAuthAutoConfiguration`,同样放在 cloud 而不是 util。
> 见 [service-rpc](../../thinglinks-cloud/references/system/service-rpc.md)。

## header 透传规则

**HTTP Interface 侧(`HttpServiceHeaderInterceptor`)**:

1. **有 Servlet 上下文时**,按固定清单逐个取当前请求头(原样写入);请求头为空再回退 `ContextUtil.get(name)`(URL 编码后写入)
2. **没有 Servlet 上下文时**(异步线程、定时任务、MQ 消费),把 `ContextUtil.getLocalMap()` **整份**带过去,不限于清单
3. 无论哪种情况,有 Seata XID 就带上 `RootContext.KEY_XID`,并固定写 `x-feign: true`

固定清单(`CONTEXT_HEADER_NAMES`):`ApplicationId`、`Token`、`Authorization`、`TenantId`、`UserId`、`EmployeeId`、`Uuid`、
`thinglinks_base` / `thinglinks_extend`(租户库池名)、`Path`、`ClientId`、`Locale`、`CurrentCompanyId`、`CurrentTopCompanyId`、
`CurrentDeptId`、`x-feign`、`trace`、`gray_version`、`stop`、`proceed`、`X-Real-IP`、`x-forwarded-for`。

- **过滤空值、单值写入(`set`)**,来自 `ContextUtil` 的值做 URL 编码、来自入站请求头的值原样转发 —— 迁移前会出现重复 trace 等多值头,现在不会
- `x-feign` 只是沿用的 header 名(`ContextConstants.FEIGN`),**不代表这条链路还在用 Feign**

要新增一个跨服务透传的字段,改的是这份清单:有 Servlet 上下文的同步调用里,清单外的 key 即使 `ContextUtil.set` 了也不会被带过去
(没有 Servlet 上下文时则整份 LocalMap 都会带,两种路径的结果不一样)。

**RestTemplate 侧(`RestTemplateHeaderInterceptor`)行为不同**:没有 Servlet 上下文时同样带上整份 LocalMap(`add`,不做 URL 编码);
有 Servlet 上下文时**只给出站请求上已有的 header 补值**(`add` 追加,可能变成多值),不会按固定清单补 trace、租户等。
`RestTemplateHeaderInterceptorTest.servletCallOnlyEnrichesHeadersAlreadyPresentOnRequest` 固定了这一行为。
同步链路需要完整上下文时优先走 HTTP Interface。

## 连接池:LAX 策略下 `maxConnections` 不生效

Spring Boot 的 `spring.http.clients.*` 只覆盖连接超时、读超时、重定向和 SSL,
**连接池容量没有通用属性**,所以池参数走本 starter 的 `thinglinks.http-client.pool.*`
(`HttpClientPoolProperties`,底层 Apache HttpClient 5):

| 属性 | 默认 | 说明 |
| --- | --- | --- |
| `max-connections` | 500 | **仅 `concurrency-policy=STRICT` 时生效** |
| `max-connections-per-route` | 50 | HttpClient 5 自身默认只有 5 |
| `time-to-live` | 15s | 超过不再复用 |
| `connection-request-timeout` | 15s | 租借等待;HttpClient 5 自身默认 3 分钟,池满会长时间挂起 |
| `concurrency-policy` | `LAX` | LAX 用 LaxConnPool,**没有全局总量字段,只按路由限流** |
| `reuse-policy` | `LIFO` | |
| `evict-expired-connections` | true | 后台回收过期连接 |

⚠️ **默认 LAX 之下调 `max-connections` 是没有效果的**,真正起作用的是
`max-connections-per-route`。要让总量生效必须同时把 `concurrency-policy` 改成 `STRICT`。

连接存活时间是用 `withConnectionConfigCustomizer` 叠加上去的,**不能改用
`setDefaultConnectionConfig`** —— 那会整体覆盖 `spring.http.clients.*` 写入的超时。

## RestTemplate 两个 bean,只有一个挂了拦截器

`RestTemplateConfiguration` 同时给出:

| bean | 特点 | header 透传 |
| --- | --- | --- |
| `lbRestTemplate` | `@LoadBalanced`,按 Nacos 服务名调用;`@ConditionalOnMissingBean(RestTemplate.class)` | **有**(`RestTemplateHeaderInterceptor`,规则见上) |
| `restTemplate` | 普通的,调外部固定地址;无条件注册 | **没有** |

⚠️ **拿 `restTemplate` 调内部服务,租户与用户上下文不会带过去** —— 下游按 header 重建上下文,
拿不到就会切到默认库或当成匿名。症状是「查出来的数据不对」而不是报错。
调内部服务优先用 HTTP Interface;要用 RestTemplate 就用 `lbRestTemplate`,或者自己把拦截器加上。

注入时按 bean 名区分,别只按类型注入 —— 两个同类型 bean,按类型注入会歧义或拿到不带拦截器的那个。
业务自己定义任何 `RestTemplate` bean 时,`lbRestTemplate` 不再注册,而 `restTemplate` 仍在。

两个 bean 都还带着 `@SentinelRestTemplate`:**被移除的是 Feign 侧的 Sentinel 适配**
(`SentinelAutoConfiguration` / `LampSentinelInvocationHandler` / `SentinelFeignBuilder`),
RestTemplate 这条路上的 Sentinel 注解仍在。

## 灰度

`GrayscaleConfig` 默认开启(`thinglinks.grayscale.enabled`,`matchIfMissing = true`),
通过 `@LoadBalancerClients(defaultConfiguration = GrayscaleLbConfig.class)` 把默认负载均衡器
换成 `GrayscaleVersionRoundRobinLoadBalancer`:取 `ContextUtil.getGrayVersion()`,与 Nacos 实例元数据
`gray_version` 忽略大小写比对,命中就选该实例;上下文没有灰度版本或没有匹配实例时退回普通轮询。
所以灰度版本必须先进了当前线程上下文(入口请求头或 LocalMap)才会生效。

两个实现细节:命中时返回**第一台**元数据匹配的实例(多台灰度实例之间不轮询);遍历时把实例强转成
`NacosServiceInstance`,所以只适用于 Nacos 服务发现,换注册中心会 `ClassCastException`。关掉灰度用 `thinglinks.grayscale.enabled=false`。

它作用在**负载均衡这一层**,所以 `lbRestTemplate` 与 HTTP Interface 的服务发现调用都受影响;
直连固定地址的调用不走它。

---

> 📌 **最后核对**:2026-12-19,对照商业版 `thinglinks-util-pro` `thinglinks-cloud-starter`(与开源版 `thinglinks-util/` 逐字相同)、
> 商业版 cloud `thinglinks-sa-token-ext` 与开源版待合入分支 `fix/security-sync-from-pro`。

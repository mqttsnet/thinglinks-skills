# cloud-starter(服务间调用底座)

> 官网:[服务间调用](https://thinglinks.mqttsnet.com/develop/backend/service-call.md)。本篇只写官网没有的代码细节。

`com.mqttsnet.basic.cloud.*`,自动配置:`HttpClientPoolAutoConfiguration` / `RestTemplateConfiguration` /
`HttpServiceAutoConfiguration` / `GrayscaleConfig`。两条线(1.0.9 / 1.5.0)只有灰度实现不同,已无 OpenFeign 装配;
开源版 1.4.x 依赖 util 1.0.8.x,仍是 Feign。上层写法见 [service-rpc](../../thinglinks-cloud/references/system/service-rpc.md)。

## header 透传:两个拦截器行为不同

`HttpServiceAutoConfiguration` 给所有 HTTP Interface group 挂 `HttpServiceHeaderInterceptor`(按类型 `@ConditionalOnMissingBean`,
configurer 按 bean 名 `httpServiceHeaderGroupConfigurer`,可覆盖)。

- **有 Servlet 上下文**:只按固定清单 `CONTEXT_HEADER_NAMES` 取;请求头为空才回退 `ContextUtil`。
  清单外的 key 即使 `ContextUtil.set` 了也**不会带过去**,新增透传字段要改清单。
- **无 Servlet 上下文**(异步、定时、MQ 消费):整份 `ContextUtil.getLocalMap()` 带过去。
- 单值 `set`、过滤空值;固定带 `x-feign: true`(沿用的头名,不代表在用 Feign),有 Seata XID 就带上。

`RestTemplateHeaderInterceptor`:无 Servlet 上下文时带整份 LocalMap(`add`,不做 URL 编码);有 Servlet 上下文时**只给出站请求
已有的 header 补值**,不会补租户、trace(测试 `servletCallOnlyEnrichesHeadersAlreadyPresentOnRequest` 固定此行为)。
需要完整上下文时优先走 HTTP Interface。

内部调用签名 `InternalAuthRequestInterceptor`(商业版)在 cloud 的 `thinglinks-common`,由 `thinglinks-sa-token-ext` 装配,不在 util。

## 两个 RestTemplate

| bean | 用途 | header 透传 |
| --- | --- | --- |
| `lbRestTemplate` | `@LoadBalanced`,按服务名;`@ConditionalOnMissingBean(RestTemplate.class)` | 有 |
| `restTemplate` | 调外部固定地址,无条件注册 | **没有** |

⚠️ 用 `restTemplate` 调内部服务,租户和用户不会带过去,下游切到默认库,现象是「数据不对」而不是报错。按 bean 名注入。
业务自己定义任何 `RestTemplate` bean 时 `lbRestTemplate` 不再注册。两个 bean 都带 `@SentinelRestTemplate`(移除的只是 Feign 侧 Sentinel)。

## 连接池:`thinglinks.http-client.pool.*`

⚠️ 默认 `concurrency-policy=LAX` 时 **`max-connections`(500)不生效**,只按路由限流(`max-connections-per-route`,默认 50)。
要总量生效得改 `STRICT`。其它默认:`time-to-live` 15s、`connection-request-timeout` 15s、`reuse-policy` LIFO、
`evict-expired-connections` true。超时仍走 `spring.http.clients.*`;存活时间用 `withConnectionConfigCustomizer` 叠加,
改成 `setDefaultConnectionConfig` 会覆盖掉超时。

## 灰度

`thinglinks.grayscale.enabled` 默认开启,`GrayscaleVersionRoundRobinLoadBalancer` 用 `ContextUtil.getGrayVersion()` 匹配 Nacos 元数据
`gray_version`(忽略大小写)。只影响走服务发现的调用。

- 商业版 `GrayInstanceSelector`(网关共用):请求指定的版本 → **本服务自己的版本**(`spring.cloud.nacos.discovery.metadata.gray_version`)→ 全部实例,
  取第一个非空的范围轮询。各服务模板都是 `mqttsnet`,给灰度实例设别的值,没指定版本的请求就不会落到它。
- 开源版:无匹配退回全部实例轮询,命中时总是选**第一台**;实例强转 `NacosServiceInstance`,换注册中心会 `ClassCastException`。

---

> 📌 **最后核对**:2026-12-25,商业版 util `0fd2965`、cloud `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

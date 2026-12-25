# 内部接口治理(`/inner/**`)与服务间签名

> 官网:[请求链路](https://thinglinks.mqttsnet.com/develop/architecture/request-flow.md)、[安全架构](https://thinglinks.mqttsnet.com/develop/architecture/security.md)、[服务间调用](https://thinglinks.mqttsnet.com/develop/backend/service-call.md)。本篇只写官网没有的代码细节。

## 规则补充

- 路径前缀的访问规则见官网。`@HttpExchange("/inner/xxx")` 与 controller `@RequestMapping` 成对(开源版 1.4.x 及以前是 `@FeignClient(path=…)`,见 `../system/service-rpc.md`)。
- 免登录接口保留在 `anyUser` / `anyTenant` 时,返回内容按公开视图裁剪(例:商业版开放平台门户只返回 `SopDocAppWebsiteVO`,开源版 view 公开分享只返回 `PublishedProjectResultVO`;商业版大屏分享 `/view/anyUser/projectShare` 去掉了请求头、Cookie 和设备标识)。
  需要身份的接口改成普通接口 + 资源权限(例:物联卡运营商接口现为 `/card/cardSimOpen/`,要 `card:sim:cardSimInfo:carrierQuery|carrierOperate`)。

## 身份请求头只来自网关或内部服务

`HeaderThreadLocalInterceptor` 用请求头建上下文,头由两处保证:

1. 网关:清掉客户端自带的身份头,从会话重建(`TokenContextFilter` + `AuthenticationSaInterceptor`)。
   商业版 1.0.9 还把直连方地址追加到 `X-Forwarded-For` 末尾(`ForwardedForHeadersFilter`),服务用 `ClientIpUtils` 识别来源,不用配代理层数。最外层 nginx 要写 `proxy_set_header X-Forwarded-For $remote_addr;`,网关端口不直接对外。
2. 服务端口:
   - **商业版**:每个平台服务的 `InternalAuthFilter` 只放行带有效签名 `X-Thinglinks-Internal-Auth` 的请求(下节)。
   - **开源版**:靠网络隔离,服务端口(18764、18782、18790…)只在内网开放,外部只访问网关。

## 服务间签名(商业版)

| 项 | 现状 |
| --- | --- |
| 头与格式 | `X-Thinglinks-Internal-Auth: <epoch 秒>.<hex(HMAC-SHA256(secret, "thinglinks-internal-auth:v1:" + epoch))>`(`InternalAuthToken`) |
| 谁来签 | 网关 `InternalAuthGatewayFilter`(只签转发到 `thinglinks-*-server` / `thinglinks-*-executor` 的请求);服务间 HTTP Interface(`InternalAuthRequestInterceptor`,按 group 名);规则服务调插件实例只给 Nacos 中注册的规则实例签 |
| 谁来验 | `thinglinks-sa-token-ext` 的 `InternalAuthFilter`(`HIGHEST_PRECEDENCE + 1`,早于一切业务过滤器),仅微服务模式(Servlet + `thinglinks.webmvc.header=true`)装配;引入 `thinglinks-common-config` 的 server 都带它。sop-gateway-server、monitor-server 不引该模块 |
| 不验的路径 | `/actuator`、`/actuator/**`(按 `servletPath + pathInfo` 规范化后的路径匹配);actuator 由 `ActuatorSecurityConfig` 做 Basic 认证 |
| 失败 | **403**,体 `R.fail(403, "请通过网关访问")`;日志 `[internal-auth] 拒绝未经网关签名的请求 … 签名=缺失/无效或已过期` |
| 配置 | 没有单独的配置。签名密钥由平台加密密钥 `THINGLINKS_SECURITY_AES_KEY` 算出(`InternalAuthToken.deriveSecret`),有效期和允许的时钟偏差固定 5 分钟 |

- 所有服务的 `THINGLINKS_SECURITY_AES_KEY` 必须相同,缺了启动失败。它同时用于数据库敏感字段加密,**不能单独更换**。
- 没有关闭签名的开关。
- 签名只覆盖 HTTP。Dubbo(sop-gateway ↔ openapi、sop-admin → sop-gateway)和 XXL-RPC 执行器端口(18901/18911,用 `XXL_JOB_ACCESS_TOKEN`)不经过它,
  这些端口连同 Nacos 只在内网开放,见 `../system/open-platform.md`。

### 外部系统必须经网关

签名只发给平台服务,所以**所有外部 HTTP 调用方都要打到网关**(18760),配成服务端口就会 403:
BifroMQ 插件(`baseUrl` 填网关,接口在 `/link/anyTenant/deviceOpen/` 下,商业版带 `X-ThingLinks-Broker-Token`)、ZLM Hook
(`VIDEO_HOOK_DOMAIN_PREFIX` 默认指向网关 `/video/anyTenant/zlmHook/...`)、Edge、第三方 webhook、监控探活以外的脚本。

### 403「请通过网关访问」排查

| 情况 | 看什么 |
| --- | --- |
| 人在本机用 Swagger / Postman / curl 直连服务端口 | 预期行为。改走网关;`/inner/**` 用它的业务入口或单元测试验证 |
| 服务间调用被拒 | 两端 `THINGLINKS_SECURITY_AES_KEY` 是否相同;服务器时钟是否相差超过 5 分钟;目标 group 名是否符合 `thinglinks-*-server/-executor`;是不是手写的 `RestTemplate` 没带头 |
| 经网关的请求被下游拒 | 路由是否写成 `lb://服务名`(写死 `http://ip:port` 时网关不签);服务名是否符合 `thinglinks-*-server/-executor` |
| 健康检查失败 | 探活路径是否在 `/actuator/**` 下(其他路径一律要签名) |

## 把接口迁到 / 迁出 `/inner`

1. 先确认调用方:前端、开放平台、设备侧可达的接口不要机械迁到 `/inner`。
2. 同步改 controller、客户端接口、fallback、facade、boot / cloud impl,以及 `*ServerHttpServiceConfiguration` 里的注册;扫 `AnyUser` / `anyuser` 残留命名。
3. `thinglinks.ignore.inner` 保持 `/*/inner/**` 和 `/inner/**` 两种形态。
4. 从 `anyUser` / `anyTenant` 改成普通接口要登记权限并写升级脚本,否则网关默认拒绝。
5. 验证:网关访问 `/xxx/inner/**` 被拒;服务间可通、租户库切换正确;商业版直连服务端口不带签名返回 403。

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

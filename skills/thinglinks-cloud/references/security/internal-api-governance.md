# 内部接口治理(`/inner/**`)与服务间签名

> 官网:[请求链路](https://thinglinks.mqttsnet.com/develop/architecture/request-flow.md)、[安全架构](https://thinglinks.mqttsnet.com/develop/architecture/security.md)、[服务间调用](https://thinglinks.mqttsnet.com/develop/backend/service-call.md)。本篇只写官网没有的代码细节。

## 规则补充

- 路径前缀的访问规则见官网。`@HttpExchange("/inner/xxx")` 与 controller `@RequestMapping` 成对(开源版 1.4.x 及以前是 `@FeignClient(path=…)`,见 `../system/service-rpc.md`)。
- 免登录接口保留在 `anyUser` / `anyTenant` 时,返回内容按公开视图裁剪(例:view 公开分享只返回 `PublishedProjectResultVO` 允许的字段)。
  需要身份的接口改成普通接口 + 资源权限(例:物联卡运营商接口现为 `/card/cardSimOpen/`,要 `card:sim:cardSimInfo:carrierQuery|carrierOperate`)。

## 身份请求头只来自网关或内部服务

`HeaderThreadLocalInterceptor` 用请求头建上下文,头由两处保证:

1. 网关:清掉客户端自带的身份头,从会话重建(`TokenContextFilter` + `AuthenticationSaInterceptor`)。
2. 服务端口:
   - **商业版**:每个平台服务的 `InternalAuthFilter` 只放行带有效签名 `X-Thinglinks-Internal-Auth` 的请求(下节)。
   - **开源版**:靠网络隔离,服务端口(18764、18782、18790…)只在内网开放,外部只访问网关。

## 服务间签名(商业版)

| 项 | 现状 |
| --- | --- |
| 头与格式 | `X-Thinglinks-Internal-Auth: <epoch 秒>.<hex(HMAC-SHA256(secret, "thinglinks-internal-auth:v1:" + epoch))>`(`InternalAuthToken`) |
| 谁来签 | 网关 `InternalAuthGatewayFilter`(转发到 `signed-services`);服务间 HTTP Interface(`InternalAuthRequestInterceptor`,按 group 名);规则服务调插件实例只给 Nacos 中注册的规则实例签 |
| 谁来验 | `thinglinks-sa-token-ext` 的 `InternalAuthFilter`(`HIGHEST_PRECEDENCE + 1`,早于一切业务过滤器),仅微服务模式(Servlet + `thinglinks.webmvc.header=true`)装配;引入 `thinglinks-common-config` 的 server 都带它。sop-gateway-server、monitor-server 不引该模块 |
| 不验的路径 | `exclude-paths`,默认 `/actuator`、`/actuator/**`(按 `servletPath + pathInfo` 规范化后的路径匹配);actuator 由 `ActuatorSecurityConfig` 做 Basic 认证 |
| 失败 | **403**,体 `R.fail(403, "请通过网关访问")`;日志 `[internal-auth] 拒绝未经网关签名的请求 … 签名=缺失/无效或已过期` |
| 配置 | `thinglinks.security.internal-auth.*`(`InternalAuthProperties`,模板在 Nacos `common.yml`) |

同一配置段还有:`secret: ${THINGLINKS_INTERNAL_AUTH_SECRET:}`、`secondary-secret: ${THINGLINKS_INTERNAL_AUTH_SECONDARY_SECRET:}`(只验不签,轮换用)、
`max-clock-skew: 5m`(有效期即允许的时钟偏差)、`signed-services: [thinglinks-*-server, thinglinks-*-executor]`、`exclude-paths: [/actuator, /actuator/**]`。

- 密钥缺失、短于 32 字符或以 `replace-with` 开头(示例占位值)→ **网关和服务都拒绝启动**(`requireUsableSecret`,`secondary-secret` 非空时同样要求;
  `max-clock-skew` 必须为正)。密钥两端先 `trim` 再用。docker-compose 用 `${THINGLINKS_INTERNAL_AUTH_SECRET:?…}` 强制提供,`openssl rand -hex 32` 生成。
- 轮换:新密钥先填 `secondary-secret` → 与 `secret` 互换 → 清空 `secondary-secret`;**每一步都等全部服务生效**再走下一步。
- `thinglinks.security.internal-auth.enabled=false` 关掉签名与校验,**只用于单机排障**,任何他人可达的环境都必须开启。
- 签名只覆盖 HTTP。Dubbo(sop-gateway ↔ openapi、sop-admin → sop-gateway)和 XXL-RPC 执行器端口(18901/18911,用 `XXL_JOB_ACCESS_TOKEN`)不经过它,
  这些端口连同 Nacos 只在内网开放,见 `../system/open-platform.md`。

### 外部系统必须经网关

签名只发给平台服务,所以**所有外部 HTTP 调用方都要打到网关**(18760),配成服务端口就会 403:
BifroMQ 认证/ACL 插件(`config.yaml` 默认 `baseUrl: http://127.0.0.1:18760` + `/link/anyTenant/deviceOpen/clientConnectionAuthentication|clientAclValidation`)、ZLM Hook
(`VIDEO_HOOK_DOMAIN_PREFIX` 默认指向网关 `/video/anyTenant/zlmHook/...`)、Edge、第三方 webhook、监控探活以外的脚本。

### 403「请通过网关访问」排查

| 情况 | 看什么 |
| --- | --- |
| 人在本机用 Swagger / Postman / curl 直连服务端口 | 预期行为。改走网关;确需直调 `/inner/**` 见下方本机排障 |
| 服务间调用被拒 | 两端 `THINGLINKS_INTERNAL_AUTH_SECRET` 是否同一把(轮换中看 secondary);时钟偏差是否超过 `max-clock-skew`;目标 group 名是否命中 `signed-services`;是不是手写的 `RestTemplate` 没带头 |
| 经网关的请求被下游拒 | 路由是否写成 `lb://服务名`(写死 `http://ip:port` 时网关不签);服务名是否符合 `thinglinks-*-server/-executor` |
| 健康检查失败 | 探活路径是否在 `/actuator/**` 下(其他路径一律要签名) |

本机排障直调某个服务的 `/inner/**`(需要知道密钥;签名按凭证对待,不要贴进日志或工单):

```bash
ts=$(date +%s)
sig=$(printf 'thinglinks-internal-auth:v1:%s' "$ts" \
  | openssl dgst -sha256 -hmac "$THINGLINKS_INTERNAL_AUTH_SECRET" -hex | awk '{print $NF}')
curl -H "X-Thinglinks-Internal-Auth: $ts.$sig" -H "TenantId: <租户>" http://127.0.0.1:<服务端口>/inner/...
```

## 把接口迁到 / 迁出 `/inner`

1. 先确认调用方:前端、开放平台、设备侧可达的接口不要机械迁到 `/inner`。
2. 同步改 controller、客户端接口、fallback、facade、boot / cloud impl,以及 `*ServerHttpServiceConfiguration` 里的注册;扫 `AnyUser` / `anyuser` 残留命名。
3. `thinglinks.ignore.inner` 保持 `/*/inner/**` 和 `/inner/**` 两种形态。
4. 从 `anyUser` / `anyTenant` 改成普通接口要登记权限并写升级脚本,否则网关默认拒绝。
5. 验证:网关访问 `/xxx/inner/**` 被拒;服务间可通、租户库切换正确;商业版直连服务端口不带签名返回 403。

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(商业版 `feature/2026.12-feature-syncCode`);官网比对 2026-12-22。

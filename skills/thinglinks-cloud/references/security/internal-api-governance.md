# 内部接口治理(`/inner/**`)与服务间签名

## 分类

| 前缀 | Token | TenantId | 经网关 | 用途 |
| --- | --- | --- | --- | --- |
| 普通接口 | 需要 | 需要 | 允许 | 业务接口,走 URI 权限;**未登记即拒绝**(见 `../system/gateway.md`) |
| `/anyone/**` | 需要 | 需要 | 允许 | 登录即可,不校验 URI 权限 |
| `/anyUser/**` | 不需要 | 需要 | 允许 | 对外免登录但需租户,如登出/字典/签名 webhook |
| `/anyTenant/**` | 不需要 | 不需要 | 允许 | 登录/验证码/注册/门户 |
| `/inner/**` | 不需要 | 按需透传 | **拒绝** | 服务间内部 RPC(服务名直连) |

## 规则

- 内部 RPC 用 `/inner/<domain>`;不要放在 `/anyUser` 或 `/anyTenant` 下。
- 客户端 `@HttpExchange("/inner/xxx")` 与 controller `@RequestMapping("/inner/xxx")` 必须成对
  (两条线当前都是 HTTP Interface;开源版 1.4.x 及以前是 `@FeignClient(path=…)`,见 `../system/service-rpc.md`)。
- 内部调用直连服务名(`thinglinks-xxx-server`),不经过网关;网关命中 `/inner/**` 直接拒绝。
- 内部调用仍要透传 `TenantId`、trace、灰度等 header;下游依赖 `HeaderThreadLocalInterceptor` / `ContextUtil` 重建上下文。
  透传由框架层 `HttpServiceHeaderInterceptor` 统一做,业务代码不用手写。
- 对外免登录接口若保留在 `anyUser/anyTenant`,写操作或敏感数据必须有业务签名/校验,
  返回内容按公开视图裁剪(例:view 的公开分享只返回 `PublishedProjectResultVO` 允许的字段)。
  确实需要身份的接口改成普通接口 + 资源权限(例:物联卡运营商接口已从 `/card/anyTenant/cardSimOpen/` 改为 `/card/cardSimOpen/`,
  需登录令牌和 `card:sim:cardSimInfo:carrierQuery|carrierOperate`)。

## 下游为什么能信任 header —— 两层防线

`HeaderThreadLocalInterceptor` 不验 token,直接用请求头建上下文。这件事安全的前提是**头只可能来自网关或内部服务**:

1. 网关:清掉客户端自带的身份头,从会话重建(`TokenContextFilter` + `AuthenticationSaInterceptor`)。
2. 服务端口:
   - **商业版**:每个平台服务的 `InternalAuthFilter` 只放行带有效签名 `X-Thinglinks-Internal-Auth` 的请求(下节)。
   - **开源版 1.5.0**:开发分支没有这层(核对 grep `InternalAuthFilter`),只能靠部署隔离 ——
     服务端口(18764、18782、18790…)**不得对外暴露**,外部只能到网关。
     待合入:开源版 `fix/security-sync-from-pro`(`1104b5ed`)把下面整套移植过来(同名类、同一 `common.yml` 配置段,compose 强制 `THINGLINKS_INTERNAL_AUTH_SECRET`)。

## 服务间签名(商业版)

| 项 | 现状 |
| --- | --- |
| 头与格式 | `X-Thinglinks-Internal-Auth: <epoch 秒>.<hex(HMAC-SHA256(secret, "thinglinks-internal-auth:v1:" + epoch))>`(`InternalAuthToken`);只签时间,不签路径和请求体 |
| 谁来签 | 网关 `InternalAuthGatewayFilter`(转发到 `signed-services`);服务间 HTTP Interface(`InternalAuthRequestInterceptor`,按 group 名);规则服务调插件实例只给 Nacos 中注册的规则实例签 |
| 谁来验 | `thinglinks-sa-token-ext` 的 `InternalAuthFilter`(`HIGHEST_PRECEDENCE + 1`,早于一切业务过滤器),仅微服务模式(Servlet + `thinglinks.webmvc.header=true`)装配;引入 `thinglinks-common-config` 的 server 都带它。sop-gateway-server、monitor-server 不引,不验 |
| 不验的路径 | `exclude-paths`,默认 `/actuator`、`/actuator/**`(按 `servletPath + pathInfo` 规范化后的路径匹配,`..;`、`%2e` 绕不过去);actuator 由 `ActuatorSecurityConfig` 做 Basic 认证 |
| 失败 | **403**,体 `R.fail(403, "请通过网关访问")`;日志 `[internal-auth] 拒绝未经网关签名的请求 … 签名=缺失/无效或已过期` |
| 配置 | `thinglinks.security.internal-auth.*`(`InternalAuthProperties`,模板在 Nacos `common.yml`) |

```yaml
thinglinks:
  security:
    internal-auth:
      secret: ${THINGLINKS_INTERNAL_AUTH_SECRET:}            # ≥32 字符,网关与所有服务同一把
      secondary-secret: ${THINGLINKS_INTERNAL_AUTH_SECONDARY_SECRET:}  # 只验不签,轮换用
      max-clock-skew: 5m                                      # 有效期 = 允许的时钟偏差
      signed-services: [thinglinks-*-server, thinglinks-*-executor]
      exclude-paths: [/actuator, /actuator/**]
```

- 密钥缺失、短于 32 字符或以 `replace-with` 开头(示例占位值)→ **网关和服务都拒绝启动**(`requireUsableSecret`,`secondary-secret` 非空时同样要求;
  `max-clock-skew` 必须为正)。密钥两端先 `trim` 再用。docker-compose 用 `${THINGLINKS_INTERNAL_AUTH_SECRET:?…}` 强制提供,`openssl rand -hex 32` 生成。
- 轮换:新密钥先填 `secondary-secret` → 与 `secret` 互换 → 清空 `secondary-secret`;**每一步都等全部服务生效**再走下一步。
- `thinglinks.security.internal-auth.enabled=false` 关掉签名与校验,**只用于单机排障**,任何他人可达的环境都必须开启。
- 不受影响的通道:Dubbo(sop-gateway → openapi 泛化调用、openapi → sop-gateway 接口注册、sop-admin → sop-gateway 缓存刷新,**都没有调用方认证**,
  Nacos 与 Dubbo 端口不得对外,见 `../system/open-platform.md`)、XXL-RPC 执行器端口(18901/18911,靠 `XXL_JOB_ACCESS_TOKEN`)、
  SIP/JT1078 等非 HTTP 协议。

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

本机排障直调某个服务的 `/inner/**`(需要知道密钥,签名在有效期内等同内部凭证,不要贴进日志或工单):

```bash
ts=$(date +%s)
sig=$(printf 'thinglinks-internal-auth:v1:%s' "$ts" \
  | openssl dgst -sha256 -hmac "$THINGLINKS_INTERNAL_AUTH_SECRET" -hex | awk '{print $NF}')
curl -H "X-Thinglinks-Internal-Auth: $ts.$sig" -H "TenantId: <租户>" http://127.0.0.1:<服务端口>/inner/...
```

## 迁移检查

1. 先确认调用方:前端/开放平台/设备侧可达的接口不要机械迁到 `/inner`。
2. 改 controller path、客户端接口 path、fallback、facade、boot/cloud impl 的类名和包名;
   同步 `*ServerHttpServiceConfiguration` 里的 `@ImportHttpServices` / `@HttpServiceFallback`。
3. 扫 `AnyUser` / `OpenAnyUser` / `anyuser` / 变量名残留,只保留语义真实对外的命名。
4. Nacos `thinglinks.ignore.inner` 保持两种形态:`/*/inner/**` 和 `/inner/**`。
5. 从 `anyUser/anyTenant` 改成普通接口时,在资源维护里登记接口权限并同步升级脚本,否则网关默认拒绝。
6. 验证:网关访问 `/xxx/inner/**` 被拒;服务间调用可通;租户库切换仍正确;商业版直连服务端口(不带签名)返回 403。

---

> 核对基线 2026-12-19:商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`,签名见提交 `3eb45c6a0`)
> 与开源版 monorepo `feature/202612_v1.5`(无签名;移植待合入 `fix/security-sync-from-pro`)。

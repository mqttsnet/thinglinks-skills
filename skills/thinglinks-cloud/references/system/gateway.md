# 网关(thinglinks-gateway)

> 官网:[请求链路](https://thinglinks.mqttsnet.com/develop/architecture/request-flow.md)、[功能权限](https://thinglinks.mqttsnet.com/develop/platform/function-permission.md)、[导入 Nacos 配置](https://thinglinks.mqttsnet.com/deploy/nacos.md)、[开放平台技术架构](https://thinglinks.mqttsnet.com/develop/open-admin/architecture.md)。本篇只写官网没有的代码细节。

响应式 WebFlux,别按 servlet 过滤器写,阻塞调用要切 `boundedElastic`;网关不连业务库,身份与权限经 HTTP Interface 向 oauth / system 取。
模块内 `thinglinks-gateway/README.md` 是权威说明,代码在 `com.mqttsnet.thinglinks.gateway.*`。

## 过滤器实际顺序(`OrderedConstant`)

`TraceFilter`(最高)→ `ContextPathFilter`(-1100,历史 `/api` 前缀兜底)→ `McpCredentialFilter`(-1050)→ `TokenContextFilter`(-1000)→
`AuthenticationSaInterceptor`(-500)→ 路由 → `GrayscaleReactiveLoadBalancerClientFilter`(10150,按 `gray_version` 选实例)→ `InternalAuthGatewayFilter`(10200,商业版)。
后两个是 `GlobalFilter`,只对转发出去的请求生效。身份头由网关从会话重建,没有 `TEST_TOKEN` 旁路,也没有 `notConfigUriAllow`。

## 鉴权判定顺序(`AuthenticationSaInterceptor`)

路径取带服务前缀的值(`/base/baseOrg/page`)。

1. 命中 `inner` → 403,优先于一切放行名单。
2. 命中内置敏感路由 `PRIVILEGED_ROUTES`(`/transform/debug`、`/groovyScript/**`、`/baseEmployee/bindTenantAdmin|bindUser|toExamineTenantAndBindUser`、
   `/defTenant/updateStatus|initData`、`/cardSimOpen/**`、`/defUser/onlineUsers/**`、`/extendInterfaceLog/**`、`/extendInterfaceLogging/**`):
   在放行名单里也要登录 + **显式登记的权限**;只匹配登记的 HTTP 方法(不吃 `ALL`)、固定路径与数值 `{id}`;`anyone`(开源版还有 `unregisteredApis`)打不开。
3. 命中 `anyUser` / `anyTenant` / `baseUri` → 匿名放行。`anyUser` 保留客户端给的 `TenantId`,`anyTenant` 删掉它。
   `baseUri` 写死在代码里(静态资源、`/v3/**`、`/actuator/**`、`/druid/**`、`/anno/**` 等),Nacos 里一般不写。
4. 其余:`checkTokenSources` → 取会话 → `TokenContextFilter.bindSession`(会话绑定租户、员工版本当前,用会话值覆盖身份头)→ 敏感路由或 URI 授权。
5. 未登录类异常一律 401 且消息固定「请重新登录」,靠 `code` 区分(见 `auth.md`);鉴权依赖不可用是 503,不要去改角色。

`IgnoreProperties`(`thinglinks.ignore`)标了 `@RefreshScope`。`anyone` 里还按方法列了个人中心 MCP 凭证自助接口(`/system/defMcpCredential/**` 的精确路径,归属由服务端校验)。
新名单两种形态都要写:`/*/xxx/**` 与 `/xxx/**`。

## 接口权限表(`ResourceApiLocalCache`)

- 来源 `DefResourceFacade.listAllApi()` = `DefResourceApiMapper.findAllApi`,键 `URI###METHOD`;资源停用时权限码置空。
- 同一「方法 + 路径」登记在多条资源上:权限码合并,任一即可。一个请求匹配到多组(精确方法与 `ALL`、模板)时**每组都要满足**;某组为空 → 拒绝。
- 启动预热,之后按 `gateway.resource-api.refresh-ms` 刷新;刷新失败沿用旧快照,冷启动取不到按 503。
- 随版本交付登记:商业版 `docs/db/mysql/<版本>/default.sql`,同目录 `route-review.tsv` 只列允许不登记的接口;开源版 `docs/db/mysql/default/migration/`,`route-review.tsv` 是差异清单,「待审」项要逐条核对再登记。
  规范见各仓 `docs/接口权限配置规范.md`;可用接口从各服务 `/anyone/systemApiScan` 扫描。

## 路由与开放平台网关

- 路由在 Nacos `thinglinks-gateway-server.yml`。平台服务**必须写 `lb://服务名`**(`lb:ws://`),写死 `ip:port` 时商业版不签名,下游 403。
  新服务显式写路由,并与服务的 `spring.application.path` 一致。
- 服务发现路由会吃到开放平台的 Dubbo 接口级注册(`providers:…`),全部请求报 `Invalid host`:`thinglinks-gateway-server.yml` 要配 `include-expression`(官网有写法;商业版 1.0.9 模板已带,开源版 1.5.0 自己加)。
- `thinglinks-sop-gateway-server`(18750)是另一个应用,平台网关没有到它和 openapi 的显式路由(见 `open-platform.md`)。

其他:限流用 Sentinel 网关适配 + `sentinel-datasource-nacos`(非自写过滤器);CORS 在 `gateway/config/CorsConfiguration`(回显请求 Origin);
商业版网关自己调 system / oauth 也要签名,由 `GatewayInternalAuthConfig` 单独装配(网关排除了 sa-token-ext)。

## actuator 与监控页

- `/actuator/**` 与 `/druid/**` 是运维端点,只在内网开放,对外入口(nginx)统一屏蔽(官网有写法);停机用进程信号,不开放 shutdown 端点。
- 带服务前缀的 `/link/actuator/**` 由服务自己的 `ActuatorSecurityConfig` 做 Basic 认证。
- Druid 账号或密码为空时,`DruidStatViewGuard` 不注册监控页(开源版 1.5.0 / 商业版 1.0.9 起)。

## 排查

| 现象 | 先看 |
| --- | --- |
| 403 但接口已登记 | 资源是否启用;是否敏感路由;是否命中 `inner`;是否匹配到多组权限码 |
| 400「请求中包含不一致的登录凭据」 | header / query / cookie 带了不同令牌;多前端同域时设 `sa-token.is-read-cookie: false`(商业版 1.0.9 模板已设,开源版 1.5.0 自己加) |
| 直连服务端口 403「请通过网关访问」 | 商业版预期行为,见 `../security/internal-api-governance.md` |
| 灰度不生效 | 请求头 `gray_version` 与实例元数据 `spring.cloud.nacos.discovery.metadata.gray_version` |

> 📌 **最后核对**:2026-12-25(登记脚本),路由与 Cookie 模板、监控页 2026-12-24,其余代码核对 2026-12-19/20;官网比对 2026-12-22。

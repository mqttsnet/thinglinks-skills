# 网关(thinglinks-gateway)

响应式 **Spring Cloud Gateway(WebFlux)**,非 MVC。集成 Sa-Token(reactor)+ Sentinel 限流 + Nacos 动态路由。
服务名 `thinglinks-gateway-server`,端口 18760;网关**不连业务库**(排掉了 `DataSourceAutoConfiguration`),
身份与权限数据都经 HTTP Interface 向 oauth / system 取。模块内 `thinglinks-gateway/README.md` 是同一主题的权威说明。

## 路由:Nacos 动态

(`docs/config/nacos/DEFAULT_GROUP/thinglinks-gateway-server.yml`)
- 显式 `routes:`:`uri: lb://thinglinks-<x>-server`、`predicates: Path=/<x>/**`、`filters: StripPrefix=1`;
  WebSocket 用 `lb:ws://`(`/wsMsg` → base、`/wsLink`、`/wsMqs`、`/wsVideo`、`/wsBroker`)。
  两个执行器(`/base-executor/**`、`/iot-executor/**`)、监控(`/monitor/**`)、开放平台管理端(`/sopadmin/**`)、AI(`/ai/**`)也有路由;
  **开放平台网关 sop-gateway 与 openapi 没有显式路由**(见下文「开放平台网关」)。
- `discovery.locator.enabled: true` 开着(路径 `/<小写服务名>/**`),但新服务**显式写路由**;平台服务必须写成 `lb://服务名`,
  否则商业版的签名过滤器认不出目标,请求不带签名会被下游 403。
- 服务发现路由会把 Nacos 里**所有**服务名都拿来建路由,包括开放平台三件套的 Dubbo 接口级注册(服务名形如 `providers:com.xxx::`),
  这种名字做不了 `lb://` 主机名,路由刷新后网关请求报 `Invalid host`。待合入:`hotfix/2026.12-gateway-tenant-init`(`11a728f90`)起
  `discovery.locator.include-expression: "serviceId matches '[^:]+'"` 排除它们(网关的 SpEL 上下文受限,只能用 `matches`);开源版 1.5.0 模板同样没有这一行,移植在待合入的 `fix/gateway-hotfix-from-pro`(`d64a210e`)。
- 新增服务三处一起改:Nacos 路由、服务的 `spring.application.path`、该服务 README 的网关前缀。

## 过滤器链(顺序集中在 `OrderedConstant`,顺序就是语义)

| order | 过滤器 | 做什么 |
| --- | --- | --- |
| `HIGHEST_PRECEDENCE` | `TraceFilter` | 生成 traceId 写入请求头 |
| `-1100` | `ContextPathFilter` | 历史 `/api` 前缀兜底(生产应由 nginx 去掉前缀再转发) |
| `-1050` | `McpCredentialFilter` | 只管 `/ai/mcp/**`:`Bearer tl_mcp_…` 凭证还原身份头(见 `ai-mcp-service.md`) |
| `-1000` | `TokenContextFilter` | **只清理**客户端自带的身份/数据源路由头(`UserId`、`EmployeeId`、公司/部门、池名、`ClientId`、`x-feign`、`McpScope`),从 `Authorization` Basic 提取 `ClientId`;已过 MCP 校验的请求跳过 |
| `-500` | `AuthenticationSaInterceptor` | 核验会话 → 从会话**重建**下游身份头 → URI 授权;`/inner/**` 拒绝 |
| `1` | `MySwaggerXForwardedHeadersFilter` | 聚合文档时修正转发头(`HttpHeadersFilter`) |
| `10150` | `GrayscaleReactiveLoadBalancerClientFilter` | 请求带 `gray_version` 头时,只选元数据 `gray_version` 相同的实例 |
| `10200` | `InternalAuthGatewayFilter`(**商业版**) | 目标命中 `signed-services` 写 `X-Thinglinks-Internal-Auth`,否则删掉该头 |

前五个是 `WebFilter`,在路由前执行;灰度与签名是 `GlobalFilter`,只对真正转发出去的请求生效。
另有 `CommonResponseDecorator`、CORS `gateway/config/CorsConfiguration`(`@Order(MIN_VALUE)`,回显请求的 Origin 并处理 OPTIONS 预检)。

## 鉴权:`AuthenticationSaInterceptor` 的判定顺序

路径一律经 `SaHolder.getRequest().getRequestPath()` 取(带服务前缀,如 `/base/baseOrg/page`)。

1. **命中 `inner` → 直接 403**(`NotPermissionException`),优先于一切放行名单。
2. 命中**内置敏感路由**(`PRIVILEGED_ROUTES`:`/transform/debug`、`/groovyScript/**`、`/baseEmployee/bindTenantAdmin|bindUser|toExamineTenantAndBindUser`、
   `/defTenant/updateStatus|initData`、`/cardSimOpen/**`、`/defUser/onlineUsers/**`、`/extendInterfaceLog/**`、`/extendInterfaceLogging/**`,
   各带一段服务前缀)→ 即使在放行名单里也要登录 + **显式登记的权限**,且只匹配登记的 HTTP 方法(不吃 `ALL` 桶)、固定路径与数值 `{id}`。
3. 命中 `anyUser` / `anyTenant` / `baseUri` → 匿名放行:`anyUser` 保留客户端给的 `TenantId`,`anyTenant` 删掉它。
   `baseUri` 是代码里的内置名单(静态资源、swagger、`/v3/**`、`/actuator/**`、`/druid/**`、`/anno/**` 等,带不带服务前缀各一份)。
4. 其余请求(在 `boundedElastic` 上执行):
   - `checkTokenSources`:header / query(`is-read-body`)/ cookie(`is-read-cookie`)里出现**多个不同令牌** → 400「请求中包含不一致的登录凭据」;
   - `StpUtil.getLoginId()` + `TokenContextFilter.bindSession`:会话必须绑定租户、员工会话版本必须是当前值(否则 401,见第 5 步);
     客户端自报的 `TenantId` 与会话租户不一致 → 403「当前企业与登录身份不一致」;然后用会话值**覆盖写** `TenantId`、`UserId`、
     `Token`、员工、公司/顶级公司/部门头;
   - 敏感路由,或 `authEnabled=true` 且不在 `anyone` → URI 授权(下一节)。
5. 错误映射:Sa-Token 未登录类异常一律 401,**消息固定为「请重新登录」**,区分原因看 `code`(会话版本失效与令牌过期都是 `11013`,见 `auth.md`);
   无权限 403「无权访问该接口」;400 / 403 的企业与令牌校验保留各自消息;鉴权依赖(oauth/system)不可用或权限表取不到
   **503 + `R.TIMEOUT_CODE`**「鉴权服务不可用」—— 503 不是权限问题,别去改角色。

> Cookie 令牌:`sa-token` 模板没写 `is-read-cookie`,按 Sa-Token 默认会读 Cookie;同域名下多个前端(控制台与大屏)共用 Cookie 时,
> 旧 Cookie 与请求头令牌不一致就是上面的 400。待合入:`hotfix/2026.12-gateway-tenant-init`(`d13923c67`)起 `common.yml` 设 `is-read-cookie: false`;开源版移植在待合入的 `fix/gateway-hotfix-from-pro`(`98a1e598`)。关闭后登录也不再写 Token Cookie。

## 接口权限登记:未登记的接口默认拒绝

`ResourceApiLocalCache` 把「接口 → 权限码」登记表加载到网关内存:

- 来源 `DefResourceFacade.listAllApi()` = `DefResourceApiMapper.findAllApi`(`def_resource_api` LEFT JOIN `def_resource`,资源停用时 code 置空),
  键 `URI###METHOD`;一条资源的 `code` 可以写多个权限码,用 `;` 分隔(`ResourcePermissions.codes`)。
  同一「方法 + 路径」登记在多条资源上时,权限码**合并成一组**(`ResourcePermissions.indexRoutes`)。
- 启动就绪预热,之后每 `gateway.resource-api.refresh-ms`(默认 60000)刷新;刷新失败沿用上次快照,
  冷启动没有快照时直查,取不到按 503 拒绝本次请求。
- 匹配:同时取「精确方法」与 `ALL` 两桶;支持 `{id}`、`**` 模板。命中多组时**每组都要满足**
  (组内「任一权限码即可」)。某组为空(只登记在已停用资源上)→ 拒绝。
- **一条都没命中 → 403,租户管理员也不例外**。旧开关 `notConfigUriAllow` 已删除,写了也不放行。
- 过渡名单 `thinglinks.ignore.unregisteredApis`(方法 → 路径模式,写法同 `anyone`):名单内且**确实未登记**的
  接口只要求登录;接口一旦登记就按登记的权限校验。敏感路由(上节第 2 步)`anyone` 与 `unregisteredApis` 都打不开。
  不用时整段不写 —— 写成 `unregisteredApis: {}` 会被读成空字符串,启动失败。
- 用户持有哪些码由 `StpInterfaceServiceImpl` 向 oauth 取,按「租户:员工」缓存 **10 秒**(角色调整最多晚 10 秒生效);
  会话租户为 `0`(还没加入企业)或没有员工时,持有的码为空。

### 新加的接口 403,怎么办

1. 确认是 403「无权访问该接口」而不是 401 / 503。
2. 在控制台资源维护页(web `views/devOperation/application/defResource`)给对应菜单/按钮资源登记接口:
   **方法 + 带服务前缀的网关路径**(如 `GET /base/baseOrg/page`),可从各服务 `/anyone/systemApiScan`(util `SystemApiScanController`)
   的扫描结果里选。查询类登记到菜单,新增/编辑/删除登记到按钮。应用、资源、接口三者的关系见 `platform-admin.md`。
3. 把资源分给角色;租户管理员按企业**已开通且有效**的应用资源自动持有。
4. 等最多 60 秒(路由表)+ 10 秒(个人权限码),无需重启网关。
5. 要随版本交付给其他环境:把登记写进数据库升级脚本 —— 商业版 `docs/db/mysql/<版本>/default-data.sql`,
   开源版 `docs/db/mysql/default/migration/`;两边都有 `route-review.tsv` 差异清单(大量「待审」项要按启用模块逐条核对后再登记)。
6. 规范与四类名单的语义见各仓 `docs/接口权限配置规范.md`。

## 访问名单 `IgnoreProperties`(前缀 `thinglinks.ignore`,在 Nacos `common.yml`)

| 名单 | 含义 |
| --- | --- |
| `anyone` | 需登录 + 租户,**不校验** URI 权限:`/*/anyone/**`、`/anyone/**`,另按方法列了个人中心 MCP 凭证自助管理的精确路径(`GET /system/defMcpCredential/list\|detail\|scopes`、`POST`/`PUT`/`DELETE /system/defMcpCredential`、`PUT …/status`,归属由服务端按当前用户校验) |
| `anyUser` | 免登录、需租户(登出、字典、文件下载、带签名的 webhook;`/ai/mcp/**`、`/mcp/**` 也在这里,登录交给凭证过滤器) |
| `anyTenant` | 免登录免租户(验证码、登录、注册、`/magic/web/**`) |
| `baseUri` | 代码内置(见上节第 3 步),Nacos 里一般不写 |
| `inner` | **拒绝名单**:`/*/inner/**`、`/inner/**` |
| `unregisteredApis` | 未登记接口的过渡放行(见上) |

每类都写两种形态:`/*/xxx/**`(带服务前缀,鉴权时看到的就是这种)与 `/xxx/**`。开关 `authEnabled`(关掉则不做 URI 授权,敏感路由除外)、`caseSensitive`。
`IgnoreProperties` 标了 `@RefreshScope`,改 Nacos 名单不用重启网关。

## 限流 / 内部接口 / 服务间签名 / actuator

- **限流**:Sentinel 网关适配(`spring-cloud-alibaba-sentinel-gateway` + `sentinel-datasource-nacos`),非自写过滤器。
- **内部 RPC**:`/inner/**` 只给服务间直连,网关命中即拒绝。规则见 `../security/internal-api-governance.md`,客户端写法见 `service-rpc.md`。
- **服务间签名(商业版)**:`InternalAuthGatewayFilter` 在负载均衡选完实例后写签名(set,覆盖客户端自带的同名头);
  目标服务名从 `lb://svc` 的 host 取,`lb:ws://svc` 从内层 URI 取。服务发现路由到调度中心等非平台服务时只删头不签名。
  网关自己调 system/oauth(加载权限、校验 MCP 凭证、聚合文档)也签(`GatewayInternalAuthConfig`)。细节与排查见 `../security/internal-api-governance.md`。
  开源版 1.5.0 没有;待合入:开源版 `fix/security-sync-from-pro`(`1104b5ed`)移植了同一套。
- **网关自身的 actuator**:网关没有 Spring Security,`baseUri` 又放行 `/actuator/**`,所以现状下网关自己的 actuator(`common.yml` 暴露全部端点,
  `shutdown` 为 `access: unrestricted`)**可匿名访问**,经 nginx 的 `/api/actuator/**` 同样可达;对外部署前要在 nginx 屏蔽。
  带服务前缀的 `/link/actuator/**` 转发到服务,由服务的 `ActuatorSecurityConfig`(Basic,`ACTUATOR_USERNAME/PASSWORD`)认证。
  待合入:商业版 `hotfix/2026.12-gateway-actuator-auth`(`96e3b6e17`、`6f78ec161`)起,网关加 `ActuatorAuthFilter`(order `-1090`,
  在 `ContextPathFilter` 之后;Basic,账号同上,未配置则拒绝全部 actuator 请求)、`shutdown` 改为 `access: none`、
  监控中心经 `spring.boot.admin.instance-auth` 带同一组账号。开源版 1.5.0 同样是现状这一套;移植在待合入的 `fix/gateway-hotfix-from-pro`
  (`c0681632`、`31e60a90`,开源版监控中心本地 `application.yml` 已有 `instance-auth`,不改 Nacos 模板)。

## 开放平台网关 `thinglinks-sop-gateway-server`(独立 app)

基于 SOP(包 `com.gitee.sop`),端口 18750,入口 `/api` 与 `/rest/**`(`spring.application.path: /sopgateway` 只是接口扫描前缀)。
面向**第三方 ISV**:`app_id + method + sign` 协议,`ApiValidator` 按「接口存在且启用 → 必填参数 → ISV 状态与有效期 → 接口授权 →
签名 → 时间戳 → 格式 / IP(空实现)/ 上传 / token」校验,再由 `GenericServiceInvoker` **Dubbo 泛化调用** `thinglinks-openapi` 的 `@Open` 方法。
**不走 Sa-Token 登录,平台网关也没有到它的显式路由**(服务发现路由要过平台鉴权,ISV 用不了),ISV 直连 18750(或经 nginx)。管理端是 `thinglinks-sop-admin`(18765,网关路由 `/sopadmin/**`)。
接入、签名、授权与排查见 `open-platform.md`。

## 排查速查

| 现象 | 先看 |
| --- | --- |
| 401(消息「请重新登录」) | 令牌过期或员工会话版本已变(被停用/移出后需刷新令牌或重登);`code` 见 `auth.md` |
| 403「无权访问该接口」 | 接口是否已登记、资源是否启用、角色是否分配;是否敏感路由;是否命中 `inner` |
| 403「当前企业与登录身份不一致」 | 前端带的 `TenantId` 与登录会话不同(切企业后没换令牌) |
| 400「请求中包含不一致的登录凭据」 | header/query/cookie 带了不同的令牌;同域名多前端时先清 `Token` Cookie |
| 503「鉴权服务不可用」 | oauth / system 是否可达;冷启动时权限表未加载 |
| 所有请求报 `Invalid host` | 服务发现路由吃到了 Dubbo 接口级注册,见「路由」一节 |
| 直连服务端口 403「请通过网关访问」 | 商业版预期行为,见 `../security/internal-api-governance.md` |
| 新服务路由 404 | Nacos 路由、`spring.application.path`、`StripPrefix` 是否一致 |
| 灰度不生效 | 请求是否带 `gray_version` 头;目标实例是否上报 `spring.cloud.nacos.discovery.metadata.gray_version` |

## ⚠️ 反幻觉

- 网关是 WebFlux 响应式,别按 servlet/MVC 过滤器写;阻塞调用要切 `boundedElastic`。
- 下游身份头**由网关从会话重建**,客户端自带的一律被清掉/覆盖;下游信任这些头(不复验 token,见 `auth.md`)。
- 没有 `TEST_TOKEN` 旁路,也没有 `notConfigUriAllow`;未登记接口默认拒绝。
- 内部调用路径不要放进 `anyUser`;用 `/inner` 并保持 header 透传。
- 路由在 Nacos,改路由改配置不改码。
- 类名/行号随版本演进,核对真实代码 `com.mqttsnet.thinglinks.gateway.*`。

---

> 核对基线 2026-12-19:商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)与开源版
> monorepo `feature/202612_v1.5`。两边网关代码只差商业版的服务间签名(`InternalAuthGatewayFilter`、`GatewayInternalAuthConfig`、`OpenApi3Controller` 签名);
> 待合入项对照商业版 `hotfix/2026.12-gateway-tenant-init`、`hotfix/2026.12-gateway-actuator-auth` 与开源版 `fix/security-sync-from-pro`、`fix/gateway-hotfix-from-pro`(2026-12-20)。

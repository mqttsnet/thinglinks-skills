# 认证授权(thinglinks-oauth · Sa-Token)

用 **Sa-Token**(非 Spring Security OAuth2、非裸 JWT)。令牌**不透明、Redis 存储**(`sa-token-redis-jackson`),
**在网关统一校验**(`AuthenticationSaInterceptor`,见 `gateway.md`),下游服务信任网关重建的 header、不复验。

## 入口(`oauth-controller/RootController`)

| 接口 | 说明 |
| --- | --- |
| `POST /anyTenant/login` | `tokenGranterBuilder.getGranter(grantType).login(login)` |
| `POST /anyTenant/refresh` | 刷新令牌:`?refreshToken=` 或 JSON 体 `{"refreshToken": …}` 两种都收 |
| `POST /anyUser/logout` | 注销当前令牌,并撤销它所在的刷新凭证 family |
| `PUT /anyone/switchTenantAndOrg` | 切换企业 / 单位部门(**需登录**),换发新令牌 |
| `/anyTenant/registerByMobile`、`registerByEmail`、`checkMobile` | 注册相关 |

授权类型 `GrantType`:`CAPTCHA` / `PASSWORD` / `MOBILE`(短信)/ `REFRESH_TOKEN`。**无 social、无 client_credentials**。
策略 map 选 granter(`granterPool.get(grantType.name())`,每个 `@Component("PASSWORD"|"MOBILE"|…)`);刷新走独立的 `RefreshTokenGranter`。

## 登录流程(`AbstractTokenGranter.login`)

checkParam → checkClient(Basic `clientId:secret`,取自 `Authorization` 头 —— 常量 `ContextConstants.CLIENT_KEY`,查 `DefClientService`)→ checkCaptcha
→ getUser(密码模式按 email/idCard/mobile/username 任一)→ **`LoginIdentityService.resolve(userId, null)`**
(员工、默认企业、单位/部门的解析与状态判定;MCP 凭证校验复用同一套)→ checkUserPassword → checkUserState → `buildResult`。

## 令牌签发(`AbstractTokenGranter.issueToken`,登录 / 刷新 / 切换企业共用)

- `StpUtil.login(userId, SaLoginParameter: deviceType=PC, isShare=false, timeout)`。
- token session 写入 topCompany / company / dept / employee id、**`employeeVersion`**,以及**租户 id**
  (尚未加入任何企业时记为默认租户 `0`)。值为空的项会被删除,避免复用会话时残留旧值。
- `refreshToken` 由 system 的 `UserSessionService.saveGrant(...)` 签发,**一次性**:刷新时校验账号版本与 family
  → `resolveForRefresh` 重新解析身份(员工 id、员工版本必须与签发时一致)→ 消费旧凭证、注销旧 access → 换发新的一对。
  切换企业同样轮换这对凭证。
- access 有效期 `saTokenConfig.timeout`(Nacos `common.yml` 的 `sa-token.timeout: 2592000`,即 30 天;令牌名 `Token`),
  refreshToken 是它的 2 倍(`UserSessionService.saveGrant`)。注销会把同一 family 标记为已撤销,该 family 之后签出的令牌一并失效。

## 会话失效:账号版本 + 员工版本(`UserSessionVersion`)

存在 Sa-Token DAO(Redis)里的两个版本号,任何一个变了,旧会话就不再被接受:

| 版本 | key | 何时更新 |
| --- | --- | --- |
| 账号 | `thinglinks:auth:v2:account:{userId}` | 账号停用、强制下线等(`UserSessionService.revokeUser`:换版本并 `StpUtil.logout/kickout(userId)`,旧刷新凭证随之作废) |
| 员工 | `thinglinks:auth:v2:employee:{employeeId}` | 员工被停用或删除(移出企业)(`BaseEmployeeServiceImpl` / `DefUserTenantRelServiceImpl`,**事务提交后**才更新);只调整机构不会让会话失效 |

- 网关每个受保护请求都比对**员工版本**(会话租户为 `0` 时不比)→ 不一致返回 **401,`code` 11013**;
  旧会话没有绑定租户时同样如此。`TokenContextFilter` 抛出时带的「登录身份已更新,请刷新令牌或重新登录」会被
  `AuthenticationSaInterceptor` 统一换成「请重新登录」,而令牌自然过期也是 11013 —— 客户端按 401 先刷新令牌、刷新失败再重登即可,
  别靠消息文字区分。账号版本在刷新令牌、切换企业、签发时比对。
- MCP 凭证校验(`DefMcpCredentialFacadeImpl`)同时比对账号版本与员工版本。
- WebSocket 握手同样经网关核验会话,握手拦截器把网关写入的用户/租户/员工头存进会话属性;
  `/wsMsg` 还要求路径里的租户和员工就是登录者本人(`WebSocketAuthGuard.requireSelf`),否则以 POLICY_VIOLATION 关闭。

## 权限码从哪来

- 网关 `StpInterfaceServiceImpl implements StpInterface` → `StpPermissionFacade.findPermissionCodes(tenantId, employeeId)`
  → oauth `/inner/stpPermission/findPermissionCodes` → `StpInterfaceBiz.getPermissionList(tenantId, employeeId)`。
  网关按员工缓存 10 秒;取数失败不入缓存,鉴权按 503 拒绝。
- 租户管理员:本企业**已开通且仍有效**的应用资源;普通员工:角色 → 资源。资源 `code` 可写多个,`;` 分隔
  (`ResourcePermissions.codes`,菜单、角色、路由同一解析规则)。
- 少数资源新企业开通公共应用时**不会**自动授予,需平台显式授权(`ResourcePermissions.requiresExplicitEnterpriseGrant`,
  当前是物联卡运营商查询/操作两档)。

## 平台运维操作(`OperationsAccess`,oauth-api)

跨企业或高危的运维动作在 controller 里显式调 `OperationsAccess`,要求**操作者所在企业是受信运营企业**、
会话租户/员工与上下文一致、员工版本当前,且持有指定权限码:

| 配置(`@Value`,Nacos 模板里没有,按需追加或用环境变量) | 默认 | 用途 |
| --- | --- | --- |
| `thinglinks.operations.trusted-tenant-ids` / `THINGLINKS_OPERATIONS_TENANT_IDS` | `1` | 企业审核(`updateStatus`)与初始化(`initData`)、审核并绑定 / 绑定 / 解绑企业管理员、在线用户查看与注销/踢下线、跨企业查看与清理接口日志(`selectLogTenant`) |
| `thinglinks.operations.script-publisher-tenant-ids` / `THINGLINKS_SCRIPT_PUBLISHER_TENANT_IDS` | 同上 | 规则脚本新增 / 复制 / 编辑(`requireScriptPublisher`) |
| `thinglinks.operations.script-debug-enabled` / `THINGLINKS_SCRIPT_DEBUG_ENABLED` | `false` | 规则脚本在线调试 `POST /mqs/transform/debug`、`POST /rule/groovyScript/runDirectCompile`(`requireScriptDebug`):开关打开后还要求**受信运营企业**(上面第一行)+ 权限码 `rule:groovy:ruleGroovyScript:mockDebug` |

权限码是「任一即可」;所有判定都在切换目标企业库**之前**、按操作者自己的会话做。
企业启停(`POST /system/defTenant/updateState`)、删企业(`DELETE /system/defTenant`;`DELETE /system/defTenant/deleteAll` 连租户库一起删)和各服务 `GET /ds/remove`
**没有**走 `OperationsAccess`,只靠接口登记的权限码,分配这些资源要格外小心(见 `platform-admin.md`)。

现象:非运营企业的管理员调这些接口得到 403「当前身份没有该平台运维操作的权限」;
调试台报「当前环境未开启脚本在线调试」是开关没开,不是权限问题。

## ⚠️ 反幻觉

- Sa-Token 不透明令牌 + Redis,**不是 JWT**;别去解 token 取 claims,信息在网关重建的 header / token session。
- 校验只在网关一处;下游读 header(`ContextUtil` / `HeaderThreadLocalInterceptor`),别在业务服务里再 `checkLogin`
  (`OperationsAccess` 是例外:它在业务服务里**额外**核对会话与运营身份)。
- `switchTenantAndOrg` 需要登录,会换发新令牌;前端切企业后必须换用新令牌,否则网关报企业不一致。
- 类名/行号随版本演进,核对真实代码 `com.mqttsnet.thinglinks.oauth.*`。

---

> 核对基线 2026-12-19:商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)与开源版
> monorepo `feature/202612_v1.5`;oauth / system 两模块两边源码一致(会话版本、运营权限、按有效企业授权算权限)。

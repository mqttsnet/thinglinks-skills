# 认证授权(thinglinks-oauth · Sa-Token)

> 官网:[登录认证与会话管理](https://thinglinks.mqttsnet.com/develop/platform/authentication.md)、[客户端管理](https://thinglinks.mqttsnet.com/develop/platform/client.md)、[权限模型](https://thinglinks.mqttsnet.com/develop/platform/permission.md)、[数据权限](https://thinglinks.mqttsnet.com/develop/platform/data-permission.md)、[错误码参考](https://thinglinks.mqttsnet.com/develop/reference/error-code.md)。本篇只写官网没有的代码细节。

令牌不透明、存 Redis(**不是 JWT**,别去解 claims),只在网关校验;下游读网关重建的请求头(`ContextUtil`),不要再 `checkLogin`。

## 代码位置(`com.mqttsnet.thinglinks.oauth.*`)

- 入口 `RootController`:`/anyTenant/login`、`/anyTenant/refresh`(`?refreshToken=` 或 JSON 体)、`/anyUser/logout`、`/anyone/switchTenantAndOrg`。
- `AbstractTokenGranter.login`:checkParam → checkClient → checkCaptcha → getUser → `LoginIdentityService.resolve`(企业、员工、部门判定,MCP 凭证校验复用)→ 密码与用户状态。
  授权类型 `CAPTCHA` / `PASSWORD` / `MOBILE`(商业版另有 `SOCIAL`),无 client_credentials;刷新走 `RefreshTokenGranter`。
- 客户端凭据:`Authorization` 的值就是 `base64(clientId:secret)`,**不带 `Basic ` 前缀**(`Base64Util.getClient` 对整个值解码)。
- `issueToken`(登录 / 刷新 / 切换企业共用):token session 写公司、部门、员工 id、`employeeVersion`、租户 id(没企业时为 `0`);值为空的项删除。
- `refreshToken` 由 system `UserSessionService.saveGrant` 签发,有效期是 access 的 2 倍,一次性;刷新时重新解析身份,员工 id 与版本必须和签发时一致。
  注销会撤销整个 family,该 family 之后签出的令牌一起失效。

**商业版 1.0.9 的登录规则**

- 次数限制写死在 `LoginProtection`(同来源同账号 10 分钟错 5 次暂停登录,验证码错 5 次作废、60 秒发一条),联调突然登不上先看它。
- 开着图片验证码时,`PASSWORD` 只给移动端客户端 `thinglinks_mobile`,其他用 `CAPTCHA`,否则报「请使用验证码登录」。
- 微信(`SocialLoginService`)的 `appId` / `appSecret` 配在「接口管理」,不在 Nacos;没绑定时登录只返回 `bindTicket`(10 分钟),再调 `/anyTenant/social/bind`。
- `MOBILE`、`SOCIAL` 遇到新手机号自动注册,全局参数 `LOGIN_AUTO_REGISTER=false` 关闭。

## 会话版本(`UserSessionVersion`,存在 Sa-Token DAO 里)

| 版本 | 何时换(商业版 1.0.9) | 在哪比对 |
| --- | --- | --- |
| 账号 `account:…:{userId}` | 停用、删除、强制下线、改密码(`UserSessionService.revokeUser`) | 刷新、切换企业、签发、MCP 凭证校验 |
| 员工 `employee:…:{employeeId}` | 员工停用或移出;企业停用、删除、到期提前(都在事务提交后);只调机构不换 | 网关每个受保护请求(租户 `0` 不比)、MCP 凭证校验 |

键前缀:商业版 `lc:oauth:user_session:account:string:{userId}`(`UserSessionCacheKeyBuilder`),开源版 `thinglinks:auth:v2:account:{userId}`。
版本不符是 401 `code 11013`,和令牌过期同码同消息:客户端先刷新,失败再重登,别靠消息文字区分。
`/wsMsg` 握手还要求路径里的租户、员工就是登录者本人(`WebSocketAuthGuard.requireSelf`),否则以 POLICY_VIOLATION 关闭。

## 权限码从哪来

网关 `StpInterfaceServiceImpl` → oauth `/inner/stpPermission/findPermissionCodes` → `StpInterfaceBiz.getPermissionList`;按「租户:员工」缓存 10 秒,取数失败按 503 拒绝。
租户管理员取本企业已开通且有效的应用资源;资源 `code` 可用 `;` 写多个(`ResourcePermissions.codes`)。
`ResourcePermissions.requiresExplicitEnterpriseGrant` 的资源(当前是物联卡运营商两档)开通公共应用时不自动授予。

商业版 1.0.9:应用切换列表只含角色里有菜单的应用(`ResourceBiz.findVisibleApplicationIds`,没登记菜单的外链应用全员可见);分配角色、勾资源、设数据范围不能超过操作人自己的(`RoleGrantGuard`)。

## 数据范围(商业版 1.0.9)

开源版 1.5.0 照官网做;商业版由后端按表决定用哪个页面的配置,代码在 `thinglinks-data-scope-sdk`。

- **取值**(`DataScopeInnerInterceptor.resolveScope`,取第一个有的):数据角色给该页面单设的 → 共用表(`shared`)查看时全员可见 → 角色的 `data_scope`(多个取最大)→ 所在部门及子级。在该应用没有角色的只看自己创建的。
- **不过滤**:没有登录员工(任务、消费、开放接口)、`def_tenant`(开发运营系统)。「自定义」默认停用,写好实现类再启用。
- **加表**:在 `DataScopeTables` 登记 `own` / `child`(跟随上级)/ `shared`;实体 `createdOrgId` 标 `fill = INSERT, updateStrategy = NEVER`,自动填创建人部门,任务和消费里自己赋值。
- **加接口**:controller 标 `@DataScoped("<表>")`,列表自动过滤,按编号查看、修改、删除自动检查(改共用表也查);引用别的表用 `@RequireScope`;导出、统计要紧挨着查询自己 `startDataScope`(只对下一条生效)。漏了 `DataScopeTablesTest` 会失败。
- **看不到数据**:给 `com.mqttsnet.thinglinks.datascope` 开 DEBUG 看 `dataScope=`,再查该行 `created_org_id` 是否为空、员工有没有该应用的角色。

## 平台运维操作(oauth-api)

`OperationsAccess` 在 controller 里显式调用:要求操作者属于平台方企业、会话与上下文一致、员工版本当前、持有权限码(任一即可),并且在**切目标企业库之前**按操作者自己的会话判定。

- **平台方企业**:商业版 1.0.9 固定是企业 1,没有配置项;开源版 1.5.0 由 `thinglinks.operations.trusted-tenant-ids` 指定(默认 `1`),脚本发布名单 `script-publisher-tenant-ids` 默认沿用它。
- 用在企业审核与初始化、绑定 / 解绑管理员、在线用户、跨企业接口日志(`selectLogTenant`)、规则脚本的写操作。
- **脚本在线调试**:`POST /mqs/transform/debug`、`/rule/groovyScript/runDirectCompile` 过 `requireScriptDebug`,除了平台方企业和权限码 `rule:groovy:ruleGroovyScript:mockDebug`,还要打开 `thinglinks.operations.script-debug-enabled`(默认 `false`)。
- **`@PlatformOnly`**(商业版 1.0.9):标在管理平台共用数据的 controller 上,只有平台方企业能调;给普通企业用的方法写进 `except`;新 controller 漏标,`PlatformOnlyCoverageTest` 会失败。

报「当前身份没有该平台运维操作的权限」看企业和权限码;「只有平台方企业可以使用这个功能」来自 `@PlatformOnly`;「当前环境未开启脚本在线调试」是开关没开。
企业启停、删企业、各服务 `/ds/remove` 见 `platform-admin.md`。

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22,其中数据权限页 2026-12-25。

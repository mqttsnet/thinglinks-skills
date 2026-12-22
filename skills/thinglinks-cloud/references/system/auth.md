# 认证授权(thinglinks-oauth · Sa-Token)

> 官网:[登录认证与会话管理](https://thinglinks.mqttsnet.com/develop/platform/authentication.md)、[客户端管理](https://thinglinks.mqttsnet.com/develop/platform/client.md)、[权限模型](https://thinglinks.mqttsnet.com/develop/platform/permission.md)、[错误码参考](https://thinglinks.mqttsnet.com/develop/reference/error-code.md)。本篇只写官网没有的代码细节。

令牌不透明、存 Redis(**不是 JWT**,别去解 claims),只在网关校验;下游读网关重建的请求头(`ContextUtil`),不要再 `checkLogin`。

## 代码位置(`com.mqttsnet.thinglinks.oauth.*`)

- 入口 `RootController`:`/anyTenant/login`、`/anyTenant/refresh`(`?refreshToken=` 或 JSON 体)、`/anyUser/logout`、`/anyone/switchTenantAndOrg`。
- `AbstractTokenGranter.login`:checkParam → checkClient → checkCaptcha → getUser → `LoginIdentityService.resolve`(企业、员工、部门判定,MCP 凭证校验复用)→ 密码与用户状态。
  授权类型只有 `CAPTCHA` / `PASSWORD` / `MOBILE` / `REFRESH_TOKEN`,无 social、无 client_credentials;刷新走 `RefreshTokenGranter`。
- 客户端凭据:`Authorization` 的值就是 `base64(clientId:secret)`,**不带 `Basic ` 前缀**(`Base64Util.getClient` 对整个值解码)。
- `issueToken`(登录 / 刷新 / 切换企业共用):token session 写公司、部门、员工 id、`employeeVersion`、租户 id(没企业时为 `0`);值为空的项删除。
- `refreshToken` 由 system `UserSessionService.saveGrant` 签发,有效期是 access 的 2 倍,一次性;刷新时重新解析身份,员工 id 与版本必须和签发时一致。
  注销会撤销整个 family,该 family 之后签出的令牌一起失效。

## 会话版本(`UserSessionVersion`,存在 Sa-Token DAO 里)

| key | 何时换 | 在哪比对 |
| --- | --- | --- |
| `thinglinks:auth:v2:account:{userId}` | 账号停用、强制下线(`UserSessionService.revokeUser`) | 刷新、切换企业、签发、MCP 凭证校验 |
| `thinglinks:auth:v2:employee:{employeeId}` | 员工停用或移出企业(事务提交后);只调机构不换 | 网关每个受保护请求(租户 `0` 不比)、MCP 凭证校验 |

版本不符是 401 `code 11013`,和令牌过期同码同消息:客户端先刷新,失败再重登,别靠消息文字区分。
`/wsMsg` 握手还要求路径里的租户、员工就是登录者本人(`WebSocketAuthGuard.requireSelf`),否则以 POLICY_VIOLATION 关闭。

## 权限码从哪来

网关 `StpInterfaceServiceImpl` → oauth `/inner/stpPermission/findPermissionCodes` → `StpInterfaceBiz.getPermissionList`;按「租户:员工」缓存 10 秒,取数失败按 503 拒绝。
租户管理员取本企业已开通且有效的应用资源;资源 `code` 可用 `;` 写多个(`ResourcePermissions.codes`)。
`ResourcePermissions.requiresExplicitEnterpriseGrant` 的资源(当前是物联卡运营商两档)开通公共应用时不自动授予。

## 平台运维操作(`OperationsAccess`,oauth-api)

controller 里显式调用:要求操作者企业受信、会话与上下文一致、员工版本当前、持有权限码(任一即可),并且在**切目标企业库之前**按操作者自己的会话判定。

| 配置(Nacos 模板里没有) / 环境变量 | 默认 | 管什么 |
| --- | --- | --- |
| `thinglinks.operations.trusted-tenant-ids` / `THINGLINKS_OPERATIONS_TENANT_IDS` | `1` | 企业审核与初始化、绑定 / 解绑管理员、在线用户、跨企业接口日志(`selectLogTenant`) |
| `thinglinks.operations.script-publisher-tenant-ids` / `THINGLINKS_SCRIPT_PUBLISHER_TENANT_IDS` | 同上 | 规则脚本新增 / 复制 / 编辑(`requireScriptPublisher`) |
| `thinglinks.operations.script-debug-enabled` / `THINGLINKS_SCRIPT_DEBUG_ENABLED` | `false` | `POST /mqs/transform/debug`、`/rule/groovyScript/runDirectCompile`(`requireScriptDebug`):开关之外还要受信运营企业 + `rule:groovy:ruleGroovyScript:mockDebug` |

报「当前身份没有该平台运维操作的权限」看前两项;报「当前环境未开启脚本在线调试」是开关没开。
企业启停、删企业、各服务 `/ds/remove` 由接口权限码控制,见 `platform-admin.md`。

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(两版 oauth / system 源码一致),客户端凭据格式 2026-12-22 复核;官网比对 2026-12-22。

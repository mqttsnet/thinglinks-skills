# 请求、路由与权限

> 官网:[接口请求](https://thinglinks.mqttsnet.com/develop/frontend/request.md)、[菜单、路由与权限](https://thinglinks.mqttsnet.com/develop/frontend/route-permission.md)、[权限绑定与授权](https://thinglinks.mqttsnet.com/develop/new-business/permission-binding.md)、[请求处理流程](https://thinglinks.mqttsnet.com/develop/architecture/request-flow.md)。本篇只写官网没有的代码细节。

## 请求层(`utils/http/axios`)

- 处理逻辑在 `index.ts` 的 `transform`;`axiosTransform.ts` 只是类型声明。
- HTTP 非 2xx 走 `checkStatus.ts`。403:商业版 1.0.9 显示后端 msg;**开源版 1.5.0 只弹通用文案 `sys.api.errMsg403`**,要在 Network 里看响应体。
- 请求头还会带 `gray_version`;头名取自 `.env` 的 `VITE_GLOB_*_KEY`。`RequestOptions.retryRequest` 只对 GET 生效。

### params / data

`beforeRequestHook`:非 GET 只有当 `data` 是**非空**对象、非空数组或 `FormData` 时,`params` 才进 query;否则 **`params` 被当作请求体**。

- 官网「接口请求」里 `params: { id }, data: {}` 的例子与代码不符:空对象 `{}`(`data: []` 同理)会让 `params` 变成请求体,地址上没有 `id`。
- `params` 是字符串时直接拼到 URL(开源版 1.5.0 的 GET 会拼坏时间戳,改用对象)。
- 后端是 `@RequestParam` 的 POST(基类 `copy(id)`、`updateStatus(id, status)` 一类):请求体默认是 JSON,后端拿不到参数。要在 `Api` 里加 `headers: { 'Content-Type': ContentTypeEnum.FORM_URLENCODED }`(参考 `api/devOperation/system/defDict.ts` 的 `Copy`、`tenant/tenant.ts` 的 `UpdateStatus`)。大部分现有 `copy()` 没带这个头,页面目前也没调用。
- 混用 `@RequestBody` / `@RequestParam` 时写清楚:接口日志清理是 `params: { tenantId }` + `data: ids`;云台 `/video/ptz/control` 收 JSON 体,同模块其它接口收 query。新代码要发请求体就显式写 `data`。

### 取消请求

`VAxios.request` 会 `cloneDeep(config)`。`signal` 与 `cancelToken` 在 `Axios.ts` 里原样透传,改这段时不要让它们被深拷贝(否则 axios 发送前就出错;单测 `tests/unit/utils/http/axios/AbortSignal.spec.ts`,用法见 `api/video/stream/broadcast.ts`)。

### 前缀与身份头

- `ServicePrefixEnum` 在 `enums/commonEnum.ts`(不在 `httpEnum`):`BASE` / `SYSTEM` / `OAUTH` / `GATEWAY` / `GENERATOR` / `ACTIVITI` / `LINK` / `RULE` / `MQS` / `VIDEO` / `SOPADMIN`,商业版另有 `MOBILE`;别名 `TENANT`=`/system`、`FILE`=`MSG`=`/base`。
- `api/card/**` 直接写死 `'/card'`(枚举里没有 `CARD`);`ACTIVITI` 两版 cloud 都没有对应服务和网关路由。
- Api 对象里的 `MODULAR` = 后端 `@RequestMapping`,不一定等于文件名(规则脚本是 `groovyScript`)。
- `Path` 头是当前页面路径。开源版按它匹配数据权限的页面配置;商业版由后端定,见 [auth.md](../../thinglinks-cloud/references/system/auth.md#数据范围商业版-109)。
- 操作其它企业的数据走业务参数,不要改 `TenantId` 头,也不要用 `headers` + `withTenant: false` 切企业;切企业用 `api/thinglinks/common/oauth.ts#switchTenantAndOrg`。

## 路由

- `permissionStore.buildRoutesAction()`:菜单来自 `GET /oauth/anyone/visible/resource`,再拼前端静态路由 `BeforeRoutes`(`/home/welcome`、`/profile/index`、`/video/home`)、`AfterMyTenantRoutes`(`/myTenant/info`);当前应用是开发运营系统时另加「关于」和静态示例。这些静态页不挂菜单。商业版 1.0.9 的静态示例只在本地开发有,`views/demo` 不进生产包,菜单 component 不能指到它下面。
- 刷新或直接打开深链接时,第一次匹配到的是兜底路由;动态路由注册后守卫带 `path / query / hash` 重新导航(回归用例 `tests/unit/router/permissionGuard.spec.ts`)。判断兜底用 `PAGE_NOT_FOUND_NAME`,不要用 `PAGE_NOT_FOUND_ROUTE.name`(那是父级的名字)。
- 菜单页组件的 `name` 会被 `routeHelper.ts#dynamicImport` 覆盖成菜单资源编码,keep-alive 按编码匹配;页面里写的 `defineOptions({ name })` 不决定缓存。
- `useGoById()`:目标路由声明了 `:id` 才走 `params`,否则改用 `query.id`。
- 视频首页快捷入口(`views/video/home/sections/QuickActionsSection.vue`)硬编码跳转路径。**目前两版 8 个里只有「录像回放」「告警」和默认菜单 path 一致**,其余会落到 404(如 `/device/videoDevice`,菜单是 `/device/videoDeviceInfo`)。

## 按钮权限

- 指令有五个(`directives/permission.ts`)。代码里的主流写法是 `v-hasAnyPermission`,单个权限点也这么写;`v-hasPermission` / `v-auth` 是「全部拥有」,写错时管理员账号测不出来。
- 匹配是通配符(`module:sub:action` / `module:*:action` / `*`),大小写取 `visibleResource.caseSensitive`;`visibleResource.enabled` 为 false 时一律放行。
- `BusinessCardList` 用 `permissions` / `extraActions[].permission`。新增权限码时同步 `enums/perm/**` 或 `enums/roleEnum.ts`(该模块有的话)。

## 网关:官网之外的规则

- 同一请求同时命中多条登记模式(如 `/x/{id}` 与 `/x/**`)时,**每条都要满足**。
- **敏感路由**不吃 `anyone`(开源版还有 `unregisteredApis`),关掉 `authEnabled` 也仍要登记,而且只认登记的 HTTP 方法、固定路径或数值 id:`/groovyScript/**`、`/transform/debug`、`/extendInterfaceLog/**`、`/extendInterfaceLogging/**`、`/defTenant/updateStatus|initData`、`/baseEmployee/bindTenantAdmin|bindUser`(商业版另有 `bindApplicant`,开源版另有 `toExamineTenantAndBindUser`)、`/cardSimOpen/**`、`/defUser/onlineUsers/**`。
- 个人中心 MCP 凭证接口只要求登录:商业版写死在网关代码里,开源版在 `thinglinks.ignore.anyone` 按「方法 + 路径」逐条列出,见 [project-structure.md](project-structure.md)。
- 商业版 cloud 仓的 `node scripts/check-api-registration.mjs <前端目录>` 能查出没登记的接口(不含 `fetch`、WebSocket)。
- 实现:`AuthenticationSaInterceptor` + `ResourceApiLocalCache`;旧开关 `notConfigUriAllow` 已删除。细节见 [gateway.md](../../thinglinks-cloud/references/system/gateway.md)。

官网状态码表之外的几种:

| 响应 | 原因与处理 |
| --- | --- |
| 401 / `code 11013`「登录身份已更新,请刷新令牌或重新登录」 | 会话没绑定企业,或员工、企业状态变了(见 cloud 的 auth.md「会话版本」);重新登录 |
| 业务 403「当前身份没有该平台运维操作的权限」/「当前环境未开启脚本在线调试」 | 网关已放行,后端 `OperationsAccess` 拒绝,见 [rule-script-debug.md](rule-script-debug.md) |
| 业务 403「只有平台方企业可以使用这个功能」 | 商业版 `@PlatformOnly` 接口,普通企业页面不要调 `/system/def*` 的管理接口 |
| 400「数据不存在，或不在您的数据权限范围内」 | 商业版按编号的数据范围检查 |

400「请求中包含不一致的登录凭据」常见于旧 Cookie 残留,或 WebSocket 查询参数里的令牌与 `Token` Cookie 不同;清站点 Cookie;服务端设 `sa-token.is-read-cookie: false` 可以避免(商业版 1.0.9 默认)。

> 📌 **最后核对**:2026-12-25,商业版 web `7ad7a5a6`、cloud `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

# 路由 + 权限

## 菜单驱动路由

`projectSetting.permissionMode` 是 `PermissionModeEnum.BACK`，业务路由来自后端资源：

1. 守卫 `router/guard/permissionGuard.ts` 在首次进入时调 `permissionStore.buildRoutesAction()`(`store/modules/permission.ts`)；
2. `changePermissionCode()` → `findResourceList(applicationId)` = `GET /oauth/anyone/visible/resource`，返回 `VisibleResourceVO{ enabled, caseSensitive, resourceList, roleList, routerList }`；
3. `routerList` 经 `transformObjToRoute` 转成路由，再拼上前端静态路由 `BeforeRoutes`(首页 `/home/welcome`、个人中心 `/profile/index`、视频首页 `/video/home`)、`AfterMyTenantRoutes`(我的企业 `/myTenant/info`；当前应用是开发运营系统 `VITE_GLOB_DEV_OPERATION_APPLICATION_ID` 时另加 `AfterVbenRoutes` 静态示例)，最前面放 `PAGE_NOT_FOUND_ROUTE`，最后 `addRoute`。菜单按当前**应用**(`applicationId`)拉取，切应用要整页重载(见 `platform-pages.md`)；
4. `router/helper/routeDiagnostics.ts` 会在控制台报出 `routerList` 为空、缺 name / title / code、name 或 path 重复。**页面打不开先看控制台的这些告警。**

静态白名单 `basicRoutes`(`router/routes/index.ts`)只有登录、404、重定向等。业务页**不要在前端硬编码路由**，在「开发运营 → 应用管理 → 资源维护」(`views/devOperation/application/defResource`)里配菜单的 path / component / name。

### 首次直达与 404 兜底

- 兜底路由现在是父 `PageNotFoundLayout` + 子 `PageNotFound`(`PAGE_NOT_FOUND_NAME`，`router/constant.ts`)。判断兜底一律用 `PAGE_NOT_FOUND_NAME`，**不要用 `PAGE_NOT_FOUND_ROUTE.name`**(那是父级的名字)。
- 刷新或直接打开深链接时，第一次匹配到的是兜底路由；动态路由注册后，守卫用 `{ path, query, hash, replace: true }` 重新导航，路径参数、查询参数和锚点都保留(回归用例 `tests/unit/router/permissionGuard.spec.ts`)。
- 路由 name 必须全局唯一；示例里的 404 已改名为 `DemoPageNotFound`。重名时 `push({ name })` 会命中先注册的那条。

### 跳详情

- `useDetailRoute()`(`hooks/web/usePage.ts`)：按「当前路径 + `/:id`」自动找详情路由名；`BusinessCardList` 不传 `detailRouteName` 时就用它。
- `useGoById()`：按路由名跳转并带 id。目标路由声明了 `:id` 才走 `params`，否则改用 `query.id`，避开 vue-router 4.1+ 丢弃未声明 params 的告警。视频卡片列表都用它。
- 硬编码 path 跳转(如视频首页快捷入口 `views/video/home/sections/QuickActionsSection.vue`)必须和资源表里的菜单 path 完全一致。菜单 path 改了，这些入口也要同步改。
- 页面组件 `name` 用于 keep-alive 缓存(如 `'规则脚本'`)；多标签缓存 key 优先取 `meta.code`，`store/modules/multipleTab.ts` 会过滤兜底路由和重定向路由。

## 按钮权限(前端显隐)

`directives/permission.ts` 注册了**五个**指令，语义按「所有 / 任意」×「拥有 / 没有」区分：

| 指令 | 语义 | 用量(商业版 1.0.9 `src/`) |
| --- | --- | --- |
| `v-hasAnyPermission` | 拥有列表里**任意一个** | 两百多处 —— **事实上的默认写法** |
| `v-hasPermission` | 拥有列表里**全部** | 二十多处(产品列表、字典、应用) |
| `v-auth` | 同 `hasPermission`(拥有全部) | 少量 |
| `v-withoutPermission` | **没有**全部 | 未使用 |
| `v-withoutAnyPermission` | **没有**任意一个 | 未使用 |

```vue
<!-- 跟着代码库的主流写法来：单个权限点也用 hasAnyPermission -->
<a-button v-hasAnyPermission="['rule:groovy:ruleGroovyScript:mockDebug']">调试</a-button>
```

- ⚠️ **传多个权限点时两者结果不同**：`v-hasPermission` 要求全部命中，`v-hasAnyPermission` 命中一个即可。想表达「有其中之一就能看」却写了 `v-hasPermission`，按钮会对大部分角色消失，而这类问题用管理员账号测不出来。
- 指令只在 `mounted` 时判断一次，不满足就把元素从 DOM 移除；权限变化后要重新加载菜单或刷新页面。
- `TableAction` 的行操作用 `auth: 'code'`(可配 `authMode`)；`BusinessCardList` 用 `permissions` / `extraActions[].permission`。
- 每个会改数据的按钮都要挂权限码。曾经出现过删除按钮没挂指令、所有人都能看到的情况(SOP 文档应用)。新增权限码时，同步 `enums/perm/**`(如果该模块有)和后端资源。

脚本里判断用 Hook `usePermission()`(`hooks/web/usePermission.ts`)：

```ts
const { hasPermission, hasAnyPermission } = usePermission();
if (hasAnyPermission(['system:menu:delete'])) { /* ... */ }
```

权限点是**通配符**(`WildcardPermission`)：`module:sub:action`、`module:*:action`、`*`，大小写敏感性取 `visibleResource.caseSensitive`。`visibleResource.enabled` 为 false 时一律放行。资源 code 可以用 `;` 分隔多个权限码。

## 接口权限(网关，真正的门)

**前端指令只控制显隐，接口能不能调由网关决定。** 网关现在**默认拒绝所有未登记的接口，管理员也不例外**。旧开关 `notConfigUriAllow` 已删除(cloud `0b1e59b28`，`AuthenticationSaInterceptor` + `ResourceApiLocalCache`)。

- 登记位置：资源维护里，菜单(20)/ 功能(40)资源的「接口」列表(`resourceApiList`：HTTP 方法 + URI)。优先用接口选择器(`defResource/api/ResourceApiSelect.vue`，数据来自服务扫描到的接口)，少手填，避免方法或前缀写错。
- 判定：请求命中登记 → 用户须持有登记它的资源 code 之一。同一「方法 + URI」被多个资源登记时，code 取并集；同一请求同时命中多条不同模式(如 `/x/{id}` 与 `/x/**`)时，**每条都要满足**。
- 生效延迟：网关每 60 秒刷新一次登记；员工的权限码缓存 10 秒。新登记的接口最多约 1 分钟后放行。
- 总开关 `thinglinks.ignore.authEnabled`(默认 `true`)：设成 `false` 时网关不再校验普通接口的 URI 权限，但下面的敏感路由仍要登记。不要为了绕过 403 去关它。
- 例外名单(Nacos `common.yml` 的 `thinglinks.ignore`)：
  - `anyone`：登录即可，不校验 URI 权限。`/*/anyone/**` 与 `/anyone/**` 都在这里；个人中心 MCP 凭证不挂菜单，它的 7 个「方法 + 路径」也逐条列在这里(没有用 `/**`)；
  - `anyUser`(免登录、要 TenantId)、`anyTenant`(连租户都不要，如登录、验证码、开放文档 `/sopadmin/anyTenant/website/**`)也是放行名单；`inner` 相反，命中即拒绝外部访问；
  - `unregisteredApis`：过渡期名单，未登记接口只要求登录，补齐登记后清空；
  - **敏感路由不吃这两个名单**：`/groovyScript/**`、`/transform/debug`、`/extendInterfaceLog/**`、`/extendInterfaceLogging/**`、`/defTenant/updateStatus|initData`、`/baseEmployee/bindTenantAdmin|bindUser|toExamineTenantAndBindUser`、`/cardSimOpen/**`、`/defUser/onlineUsers/**`。它们必须显式登记，而且只认登记的 HTTP 方法、固定路径或数值 id。

### 加页面 / 按钮 / 接口的检查单

1. 资源维护里建菜单：path、component(`/iot/...` 对应 `src/views` 路径)、name 唯一；
2. 建功能资源，code = 前端指令里的权限码(如 `link:group:deviceGroupRel:add`)；
3. 在菜单 / 功能资源下**登记该页面调用的每个接口**：列表、详情、下拉数据源、导出等都算；
4. 给角色授权；用**非管理员账号**验证；
5. 保存后等待约 1 分钟让网关刷新，再判断是否生效。

### 400 / 401 / 403 / 503 排查

前端 403 只弹「用户已经登录，但是没有访问权限!」，先在 Network 里看响应体：

| 响应 | 含义 | 处理 |
| --- | --- | --- |
| 403，`code 11051`，「无权访问该接口」 | 接口未登记，或角色没有登记它的资源 | 按检查单补登记 / 授权；确认方法和路径与实际请求一致；敏感路由不能靠 `unregisteredApis` 放行 |
| 403「当前企业与登录身份不一致」 | 请求里的 `TenantId` 与会话企业不同 | 不要手改 `TenantId` 头(见 `api-request.md`) |
| 401 / `code 11013`「登录身份已更新，请刷新令牌或重新登录」 | 会话没有绑定企业，或员工被停用、移出 | 重新登录 |
| 400「请求中包含不一致的登录凭据」 | 同一请求的请求头、`Token` 查询参数、`Token` Cookie 里出现了不同的令牌(`TokenContextFilter.checkTokenSources`)，常见于管理端与大屏同域部署、旧 Cookie 残留，或 WebSocket 查询参数里的令牌与 Cookie 不同 | 清掉站点 Cookie 后重新登录。待合入：`hotfix/2026.12-gateway-tenant-init`(`d13923c67`)在 `common.yml` 设 `sa-token.is-read-cookie: false`，网关不再读 Cookie |
| 503「鉴权服务不可用」 | 网关冷启动时拉不到资源登记 | 查 system 服务 / 网关日志 |
| 业务 403「当前身份没有该平台运维操作的权限」/「当前环境未开启脚本在线调试」 | 网关已放行，后端 `OperationsAccess` 拒绝 | 见 `rule-script-debug.md` |

> 网关鉴权细节见 `thinglinks-cloud` 的 [gateway.md](../../thinglinks-cloud/references/system/gateway.md)(以 cloud 仓 `thinglinks-gateway/README.md` 和 `docs/config/nacos/DEFAULT_GROUP/common.yml` 为准)。

## 加一个 IoT 页面(典型流程)

1. `views/iot/<域>/<entity>/`：`index.vue`(列表，BasicTable)+ `Edit.vue`(BasicModal + BasicForm)+ `detail.vue` + `<entity>.data.tsx`(列 / 搜索 / 表单 schema)；
2. `api/iot/<域>/<entity>.ts` + `model/`；
3. 三语 i18n；
4. 后端配菜单 + 权限点 + **接口登记**(上面的检查单)。前端不硬编码路由。

---

> 📌 核对基线：2026-12-19，商业版 `thinglinks-web-pro`(`feature/2026.12-feature-syncCode`，1.0.9)；开源版 `thinglinks/thinglinks-web`(`feature/202612_v1.5`)抽查；网关与后端校验对照 `thinglinks-cloud-pro-datasource-column`(同分支)。

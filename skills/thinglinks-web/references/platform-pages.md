# 平台与企业管理页面(basic / devOperation / card / open / home / sys)

IoT 页面见 `iot-pages.md`，视频页面见 `video-pages.md`，个人中心与 MCP 凭证见 `project-structure.md`。这里覆盖其余平台页。两版这些目录的代码相同(只有首页 `PlatformTile.vue` 和登录页标题文案不同)。

## 先分清:运营端 vs 企业端

菜单按**当前应用**拉取(`/oauth/anyone/visible/resource`，请求头 `ApplicationId`)。`.env` 里有三个应用编号，取自 Cloud `def_application`:

| 变量 | 默认 | 含义 |
| --- | --- | --- |
| `VITE_GLOB_DEF_APPLICATION_ID` | `1` | 登录后默认进入的应用 |
| `VITE_GLOB_BASE_APPLICATION_ID` | `1` | 基础平台(企业端) |
| `VITE_GLOB_DEV_OPERATION_APPLICATION_ID` | `2` | 开发运营系统(运营端);只有当前应用是它时，才额外挂出 Vben 静态示例 `AfterVbenRoutes` |

| | 运营端 `views/devOperation` | 企业端 `views/basic` |
| --- | --- | --- |
| 所属应用 | 开发运营系统 | 基础平台 |
| 后端服务与前缀 | thinglinks-system `/system`(代码里多写成 `ServicePrefixEnum.TENANT`，与 `SYSTEM` 同值);代码生成 `/generator`;开放平台 `/sopadmin` | thinglinks-base `/base`(`BASE` / `MSG` / `FILE` 同值) |
| 数据范围 | 默认库的 `def_*` 表(1.0.9 升级文档里是 `thinglinks_ds_c_defaults`)，全平台共享 | 当前企业的租户库(`thinglinks_base_{tenantId}`)里的 `base_*` 等表，按 `TenantId` 隔离 |
| 典型对象 | 企业(租户)、全局用户 `def_user`、应用与资源(菜单 / 按钮 / 接口登记)、企业的应用授权、全局字典 / 参数 / 地区 / OAuth 客户端、消息接口与模板、接口日志、在线用户、代码生成、开放平台 | 员工、机构、岗位、角色与授权、企业字典 / 参数、站内消息与通知、登录 / 操作日志、文件、我的应用、我的企业、开放平台密钥 |
| 权限码 | `tenant:*`(历史前缀，`enums/roleEnum.ts` 的 `TENANT_*` / `APPLICATION_*` / `RESOURCE_*` / `SYSTEM_*`);开放平台 `tenant:sop:*`(`enums/perm/devOperation/sop`) | `basic:*`(`RoleEnum` 的 `EMPLOYEE_*` / `ORG_*` / `POSITION_*` / `ROLE_*` / `BASIC_*`;`enums/perm/basic/user`、`basic/open`) |
| 谁在用 | 运营企业(默认企业 `1`)的员工;部分接口后端还要求「可信运营企业 + 精确权限码」(`OperationsAccess`) | 各企业自己的管理员 |

- 同名功能有两份，改之前先确认改哪一边:字典(`devOperation/system/defDict*` 全局 vs `basic/base/dict` 企业)、参数(`defParameter` vs `baseParameter`)、登录日志(`/system/defLoginLog` vs `/base/baseLoginLog`)。文件管理两边都调 `/base/file`:文件表 `com_file` 在默认库(`FileServiceImpl` 标了 `@DS(DEFAULTS)`)，上传时记录当前企业的 `tenant_id`。后端细节见 `thinglinks-cloud` skill 的平台管理篇。
- 运营端字典还有三套页面:`system/dict`(类型 + 条目双栏)、`system/defDict` + `system/defDictItem`、`system/defDictManager`。菜单实际挂哪个，以资源维护里的 `component` 为准(仓内 1.0.9 SQL 只有增量，查不到完整菜单)。企业端 `basic/base/dict/type/def` 是从全局字典导入的弹窗。
- 权限码常量分两处:大部分在 `enums/roleEnum.ts`(`RoleEnum`)，`enums/perm/**`(`PermCode`)只覆盖 basic 的 user / open 和 devOperation 的 sop。新增按钮时跟着所在模块已有的写法走，并同步后端资源。

## 切企业、切应用

| 动作 | 入口 | 做了什么 |
| --- | --- | --- |
| 切换企业 | 头像下拉 `layouts/default/header/components/user-dropdown` → `tenant/SwitchTenant.vue`(多租户模式)或 `company/SwitchCompany.vue`(`NONE` 模式切机构);`TenantList.vue` 设默认企业(`/base/anyone/updateDefaultTenant`) | `userStore.switchTenantAndOrg(tenantId, orgId)` → `POST /oauth/anyone/switchTenantAndOrg` 换回新 token 与 `tenantId` → 重置权限、关闭全部标签 → `router.replace(BASE_HOME)` → 200 ms 后 `location.reload()` |
| 切换应用 | 顶栏 `AppSwitchDropdown.vue`、首页 / 我的应用里的应用卡 | `views/thinglinks/home/hooks/useAppLauncher.ts#launch`:`def_application.url` 是 `http(s)://` 时新窗口打开;否则写入 `applicationId` / `applicationKey` / `applicationName`，清标签和权限缓存，跳到该路径(空则 `/home/welcome`)后**强制** `reload` |

- 切企业、切应用都必须整页重载:动态路由是守卫里按 `applicationId` 拉菜单后 `addRoute` 的，只调 `changePermissionCode` 不会重建路由和左侧菜单。不要改成 `router.push`。
- 切企业只能走这个接口，不要手改 `TenantId` 请求头(网关会 403，见 `api-request.md`)。
- `useAppStaleGuard`:当前应用已不在 `findMyApplication` 结果里(被管理员解绑)时，清掉本地应用信息，避免卡在旧应用。

## 运营端 `views/devOperation`

| 目录 | 做什么 | 接口文件(`src/api/devOperation/…`) |
| --- | --- | --- |
| `tenant/defTenant` | 企业管理:新建、审核(`ToExamineModal`)、绑定企业管理员(`BindUserModal`)、初始化、查看(`view/` 下企业用户与已授权应用) | `tenant/tenant.ts`、`tenant/defUser.ts`、`basic/user/baseEmployee.ts#bindTenantAdmin / bindUser` |
| `tenant/defTenantColumn` | 同一功能的字段隔离版(没有「链接数据源」),菜单挂哪个看部署模式 | 同上 |
| `tenant/defDatasourceConfig` | 自定义数据源连接(测试连接) | `tenant/datasourceConfig.ts` |
| `tenant/defUser` | 全局用户(`def_user`),重置密码 | `tenant/defUser.ts` |
| `application/defApplication` | 应用(`def_application`:appKey、url、图标、是否可见) | `application/defApplication.ts` |
| `application/defResource` | 资源维护:菜单 / 视图 / 功能 / 字段 / 数据资源树,`meta/` 编辑路由 meta,`api/` 登记接口(`ResourceApiSelect.vue` 从服务扫描结果选) | `application/defResource.ts` |
| `application/defTenantApplicationRel` / `defTenantApplicationRecord` | 给企业开通应用(`grant` / `renewal` / `cancel`)和授权记录 | 同名文件 |
| `system/*` | 地区 `defArea`、OAuth 客户端 `defClient`(Web 公共客户端 `thinglinks_web` 就在这里,对应产品清单 `THINGLINKS_WEB_CLIENT_ID`)、全局字典、全局参数、文件、登录日志、在线用户 `online`(踢出 / 注销) | `system/*.ts`;在线用户是 `/system/defUser/onlineUsers/**` |
| `ops/defInterface`(+ `property`) | 消息发送接口:执行方式(实现脚本 / 实现类)与参数 | `ops/defInterface.ts`、`defInterfaceProperty.ts` |
| `ops/defMsgTemplate`(+ `testMsg`) | 全局消息模板与发送测试 | `ops/defMsgTemplate.ts`、`basic/msg/extendMsg.ts` |
| `ops/defInterfaceLog` / `defInterfaceLogging` | 接口调用日志 / 明细,可选目标企业(默认 `1`) | `basic/msg/extendInterfaceLog.ts`、`extendInterfaceLogging.ts`(`/base/…`) |
| `developer/defGenTable`(+ `edit`)/ `genProject` / `defGenTestSimple` / `defGenTestTree` | 代码生成:导入表、编辑字段、预览、同步、生成;项目生成;生成效果示例 | `developer/defGen*.ts`(`/generator`) |
| `developer/db` | 只有一个打开 Druid 监控的链接(`url.mjs`,回归 `tests/db-url.test.mjs`) | — |
| `developer/srever` | 服务监控(目录名就拼成 `srever`) | `developer/defServer.ts`(`/system/defServer`) |
| `sop/*` | 开放平台:API 信息、文档与帮助、ISV(审核 / 分组 / 密钥)、权限分组、回调通知、系统配置 | `sop/*.ts`(`/sopadmin`) |

企业状态 `TenantStatusEnum`(`enums/biz/tenant.ts`):`05` 正常 / `10` 待初始化结构 / `15` 待初始化数据源 / `20` 已撤回 / `25` 待审核 / `30` 已拒绝 / `35` 已同意。行操作按状态和 `VITE_GLOB_MULTI_TENANT_TYPE` 显隐:

- `COLUMN`:状态 `10` 时「初始化数据」直接调 `POST /system/defTenant/initData`;
- `DATASOURCE_COLUMN`:状态 `10` 时弹 `InitData.vue`(选系统或自定义数据源)再 `initData`;状态 `05` / `15` / `35` 时可「链接数据源」(`LinkDataSource.vue`):先 `GET /gateway/findOnlineServicePrefix` 拿在线服务，再对每个服务调 `/{服务前缀}/ds/initDataSource`。服务没在线就链接不上，先确认服务已注册。
- 待合入:`hotfix/2026.12-gateway-tenant-init`(`42e2c0826`)把新企业建表脚本同步到 1.0.9 的视频表结构。合入前，用开发分支初始化的新企业可能缺视频相关表，视频页报表不存在时先查这一点。

**敏感接口**:`/defTenant/updateStatus`、`/defTenant/initData`、`/baseEmployee/bindTenantAdmin|bindUser|toExamineTenantAndBindUser`、`/defUser/onlineUsers/**`、`/extendInterfaceLog/**`、`/extendInterfaceLogging/**` 在网关的特权名单里,`anyone` / `unregisteredApis` 都不放行，必须在资源里按方法显式登记(`routing-permission.md`)。接口日志跨企业查看或清理时，后端 `OperationsAccess.selectLogTenant` 还要求当前企业在可信运营名单内且精确持有对应权限码(查询 `tenant:ops:interface:log`,清理 `tenant:ops:interfaces:log:delete`,明细 `tenant:ops:interfaces:log:logging[:delete]`)。

## 企业端 `views/basic`

| 目录 | 做什么 | 接口文件(`src/api/…`) |
| --- | --- | --- |
| `user/baseEmployee`(+ `employeeRole`) | 员工:新增、邀请已有用户(`basic:user:employee:invitation`)、重置密码、分配角色 | `basic/user/baseEmployee.ts`;查全局用户用 `devOperation/tenant/defUser.ts` |
| `user/baseOrg`(+ `orgRole`) | 机构树、机构角色 | `basic/user/baseOrg.ts` |
| `user/basePosition` | 岗位 | `basic/user/basePosition.ts` |
| `system/baseRole` | 角色;子页 `applicationResource`(按应用勾资源)、`applicationDataScope`(数据权限)、`roleEmployee`(角色成员) | `basic/system/baseRole.ts`(`roleResource` / `roleEmployee` / `findResourceDataScopeIdByRoleId` …) |
| `system/baseFile` / `baseLoginLog` / `baseOperationLog` | 文件、登录日志、操作日志 | 同名文件 |
| `base/dict` / `baseParameter` | 企业字典(可从全局导入)、企业参数 | `basic/base/baseDict*.ts`、`baseParameter.ts` |
| `msg/extendMsg` / `extendMsgTemplate`(+ `def`) / `extendNotice` | 发消息、企业消息模板(从全局模板导入)、我的通知 | `basic/msg/*.ts`;我的通知走 `/base/anyone/extendNotice` |
| `application/appStore` / `myApp` | 应用商店(可开通的应用)/ 我的应用(卡片 + 推荐,点卡片走 `useAppLauncher`) | `devOperation/application/defApplication.ts#pageFindMyApplication`、`thinglinks/profile/userInfo.ts#findMyApplication / findRecommendApplication` |
| `myTenant` | 我的企业:申请创建企业、编辑申请、撤回(`20`)/ 重新提交(`25`),由运营端审核 | `devOperation/tenant/myTenant.ts`(`/system/anyone/defTenant/**`) |
| `open/accessKey` | 本企业的开放平台应用与密钥:增删改(`basic:open:accessKey:*`),`Show.vue` 抽屉查看密钥。开发分支上查看密钥(`getKeys`)和编辑保存(`open/update`)没有租户侧登记,会 403;待合入的 `cloud-ownership-audit` 数据脚本补上。运营端「设置秘钥」弹窗(`devOperation/sop/sopIsvInfo/keys`)在待合入的商业版 `hotfix/2026.12-sop-isv-keys-ui`、开源版 `fix/cloud-ownership-audit` 起不再展示平台私钥输入框(`show: false`,字段仍随表单提交) | `basic/open/accessKey.ts`(`/sopadmin/sopIsvInfo`) |
| `activiti/model` / `deployment` | 工作流模型与部署 | `basic/activiti/*.ts` 调 `/activiti/**` |

- `myTenant` 是前端静态路由 `/myTenant/info`(`AfterMyTenantRoutes`,不挂菜单),接口在 `/system/anyone/defTenant/**`,只能操作自己的申请;首页对还没有员工身份的账号显示「注册企业」按钮跳到这里。
- `basic/activiti` 是遗留页:两版 cloud 都没有 activiti 服务，网关也没有 `/activiti` 路由，菜单挂上也调不通。不要在上面加功能，也不要当可用功能介绍。

## 物联卡 `views/card`

| 目录 | 做什么 | 接口 |
| --- | --- | --- |
| `sim/cardSimInfo` | SIM 卡列表 / 详情 / 编辑,概览 `cardSimOverview` | `api/card/sim/cardSimInfo.ts`(`/card/cardSimInfo`) |
| `channel/cardChannelInfo` | 运营商渠道,详情页里管理渠道配置与授权(`card:channel:cardChannelInfo:detail:channelEmpowerment`) | `api/card/channel/cardChannelInfo.ts` |
| `channel/cardChannelInfoConfig` | 渠道配置编辑 / 详情(从渠道详情进入) | `api/card/channel/cardChannelInfoConfig.ts` |

- 接口前缀写死成 `'/card'`(`ServicePrefixEnum` 里没有 `CARD`),对应网关 `/card/**` → thinglinks-card-server。
- 权限码 `card:sim:cardSimInfo:*`、`card:channel:cardChannelInfo:*`。
- 网关特权名单里的 `/cardSimOpen/**` 是运营商开放能力接口，前端没有页面调用;以后加页面要显式登记。

## 免登录开放页 `views/open`

`/welcome/index`(首页)与 `/doc/api|help|sign|code` 定义在 `router/routes/index.ts` 的 `LoginRoute` 里,用 `DOC_LAYOUT`、`meta.ignoreAuth: true`,属于 `basicRoutes`,不走菜单也不需要登录。数据来自 `api/open/doc/openApi.ts`:`/sopadmin/anyTenant/website/doc/tree|doc/detail|help/tree|app/list`(网关 `anyTenant` 名单)。内容在运营端 `devOperation/sop`(文档、帮助、文档应用)里维护;`sign`(签名算法)、`code`(全局响应码)是静态说明页。

## 首页工作台 `views/thinglinks/home`

静态路由 `/home/welcome`(`BeforeRoutes`,组件名 `Welcome`,标签固定)。当前用户没有员工身份(`employeeId` 为空或 `'0'`)时只显示空态:「注册企业」跳 `myTenantInfo`,「成为员工」提示联系管理员。有员工身份时依次渲染:

| 区块 `sections/` | 内容与数据 |
| --- | --- |
| `HeroSection` | 问候语(`useGreeting` 按时段)、上次登录(`/base/anyone/baseLoginLog/anyOnePage`)、可用应用数、天气 `WeatherChip` |
| `ShortcutsSection` | 收藏(`usePinnedShortcuts`,localStorage `thinglinks_pinned_shortcuts`)、最近访问(`useRecentAccess`:`router/guard/recentAccessGuard.ts` 在每次导航后按用户写入 localStorage,空时回退到当前打开的标签)、我的应用 |
| `MessagesSection` | 我的通知 `myNotice` |
| `ActivityLogSection` | 登录日志 + 操作日志 |
| `PlatformInfoSection` | `PlatformTile`:产品、版本(商业版另带发行名),数据来自 `settings/productSetting.ts` |

- `ApplicationsSection.vue` 目前没有被 `index.vue` 引用;应用卡 `ApplicationCard.vue` 被「我的应用」页复用。
- 天气(`hooks/useWeather.ts`)调高德 Web 服务 `restapi.amap.com`,Key 和签名密钥读租户字典 `TENANT_AMAP__AAPPLICATION_WEB_SERVICES_API_KEY` 并缓存在 localStorage;租户没配就不显示天气 chip。这对 Key 在浏览器里可见，要在高德控制台限制来源。
- 文案在三语言 `locales/lang/*/workbench.ts`。

## 框架页 `views/sys` 与占位页

| 目录 | 说明 |
| --- | --- |
| `login/` | 账号密码(`/oauth/anyTenant/login`,`VITE_GLOB_SHOW_CAPTCHA=true` 时用 `CAPTCHA` 授权类型 + 图形验证码,另有滑块校验)、手机号 / 邮箱注册、找回密码、二维码、会话过期重登(`SessionTimeoutLogin.vue`)。登录时不选企业，进入默认企业后再切换 |
| `lock/` | 锁屏(`store/modules/lock`) |
| `exception/` | 异常页,404 兜底路由用它 |
| `iframe/` | 资源 `meta.frameSrc` 有值的菜单由 `routeHelper` 换成 `FrameBlank.vue` 内嵌打开 |
| `redirect/` | `/redirect/:path` 刷新当前页用 |
| `error-log/` | 前端错误日志列表,只有 `projectSetting.useErrorHandle` 为 true(默认 false)时才注册 `/error-log/list` |
| `about/` | 关于页 |

- `views/thinglinks/more/multiMenu/**`、`views/thinglinks/test/index1~5.vue`:多级菜单的占位页(内容只有一个数字),不是业务页。
- `views/demo/**`:Vben 示例页,通过 `AfterVbenRoutes` 只在开发运营应用下作为「静态示例」挂出(路由在 `router/routes/modules/demo/**`)。**示例页，勿当业务页参考或修改**;路由 name 与业务页冲突时改示例(如 404 示例已改名 `DemoPageNotFound`)。

## 典型改动点

1. **加运营端 / 企业端页面**:按上表放进 `devOperation/` 或 `basic/`,接口前缀跟着服务走(运营端 `/system`,企业端 `/base`),在对应**应用**下建菜单和功能资源，并登记每个接口。运营端页面要在开发运营应用的资源树里建，企业端在基础平台应用里建。
2. **加权限码**:跟所在模块的前缀(`tenant:` 或 `basic:`)和常量文件(`RoleEnum` / `PermCode`)走，再在资源维护里建同 code 的功能资源。
3. **涉及企业切换的逻辑**:复用 `userStore.switchTenantAndOrg`,不要自己拼 token 或头。
4. **改首页**:区块在 `sections/`,数据钩子在 `hooks/`;读产品信息用 `settings/productSetting.ts`,不要写死发行名(`product:check` 会拦截)。
5. **改企业初始化 / 数据源**:先确认部署的 `VITE_GLOB_MULTI_TENANT_TYPE` 与 Cloud 一致，再看 `defTenant/index.vue` 的按状态显隐逻辑。

---

> 📌 核对基线：2026-12-19，商业版 `thinglinks-web-pro`(`feature/2026.12-feature-syncCode`，1.0.9)；开源版 `thinglinks/thinglinks-web`(`feature/202612_v1.5`)抽查；网关与后端校验对照 `thinglinks-cloud-pro-datasource-column`(同分支)。

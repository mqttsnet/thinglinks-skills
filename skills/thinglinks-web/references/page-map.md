# 页面地图:菜单 → 源码 → 注意点

> 官网:[目录与模块划分](https://thinglinks.mqttsnet.com/develop/frontend/directory.md)、[平台管理概览](https://thinglinks.mqttsnet.com/guide/platform.md)、[场景联动](https://thinglinks.mqttsnet.com/guide/linkage.md)、[调试中心](https://thinglinks.mqttsnet.com/guide/debug.md)。本篇只写官网没有的代码细节。

接口在 `src/api/`、文案在 `locales/lang/*/` 的同名域下(不完全一一对应)。视频页见 [video-pages.md](video-pages.md)。标「商业版」的页面开源版 1.5.0 没有。大屏(`view:project:*`)是独立前端,不在这里:开源版 `thinglinks-web-visualize/`,商业版 `thinglinks-web-pro-visualize`。

## 物联网(`views/iot`)

| 页面 | 源码(`views/iot/`) | 注意 |
| --- | --- | --- |
| 产品 / 详情 / 版本总览 | `link/product/{product,detail,versionOverview}` | 版本、变更日志、发布记录是详情里的 Tab(api:`productVersion` / `productVersionChangeLog` / `productPublishRecord`);快速建产品是 `product/quick.vue` |
| 物模型、命令参数、Topic | `link/{productService,productProperty,productCommand,productCommandRequest,productCommandResponse,productTopic}` | 见下「物模型量纲字段」 |
| 设备 / 详情子 Tab | `link/device/{device,detail}`、`running`(影子与趋势图,api `deviceShadow`)、`location`(api `deviceLocation`)、`deviceGroup` 等;绑定码 `claim`(商业版,api `iot/link/deviceClaim`,前缀 `/mobile`) | `link/deviceDebug/index.vue` 在 src 内没有 import 方,改之前核对菜单 component 是否引用 |
| 分组 | `link/group/{deviceGroup,deviceGroupRel}` | |
| OTA 升级包 / 任务 / 记录 | `link/ota/{otaUpgrades,otaUpgradeTasks,otaUpgradeRecords,OtaUpgradeRecordsCardDetail}` | 详情走独立路由;记录列表组件 `components/OtaUpgradeRecords.vue`;图标 `components/iot/ota/svg` |
| 资产统计 / 地图 | `link/dashboard/{assetStats,assetmap}` | 商业版的消息统计是 `assetStats/components/MqttBoard.vue`(api `iot/link/mqttResource`,权限 `link:dashboard:assetStats:mqtt`),数字不按数据范围过滤 |
| 调试中心 | `link/operationMaintenance/debug/{mqtt,webSocket}` | MQTT 只做下行,WebSocket 模拟设备 |
| ACL / CA 证书 | `link/operationMaintenance/{accessControl,cacert}` | `cacert/sslTester` 是 SSL 测试器 |
| 场景联动 / 链式规则 | `rule/engine/{linkage,chained}` | [rule-linkage-notification.md](rule-linkage-notification.md) |
| 告警渠道 / 规则 / 记录 | `rule/alarm/{channel,list,record}` | |
| 规则脚本 | `rule/groovy/ruleGroovyScript` | [rule-script-debug.md](rule-script-debug.md) |
| 插件 | `rule/plugin/{pluginInfo,pluginInstance}` | |
| 数据源 / 桥接 / 订阅源 / 桥接日志 | `rule/integration/{datasource,bridge,subscription,log}` | 数据源协议表单在 `datasource/protocols/`;桥接的目标字段:商业版 `bridge/targets.ts`,开源版 `bridge/protocols/`;统计接口在 `api/iot/rule/dashboard` |
| 协议总线统计 | `mqs/bus/stats` | 手工发消息的测试页和后端测试接口已删除,不要加回 |

### 物模型量纲字段

属性表单 `productProperty.data.tsx` 和快速建产品 `quick.data.ts` 共用 `enums/link/thingModel.ts`,条件只改这一处:

- `NUMERIC_DATATYPES = ['int','decimal']` 才显示单位 / 最小值 / 最大值 / 步长,且 `min` / `max` 必填(后端 `ProductPropertyServiceImpl` 同样要求);
- `LENGTH_DATATYPES = ['string','DateTime','jsonObject']` 要求 `maxlength`;`ENUM_DATATYPES = ['string']` 显示枚举值;
- 单位用 `AutoComplete` + `unitInputProps()`。**不要改成 Select**:存量里不在建议表的单位会在编辑时被清掉。没有单位就留空。

### 只在前端的规则与易错显示

- 「应用场景」= 字段 `appId`(后端注释写「应用ID」),存的是平台字典 `LINK_APPLICATION_SCENARIO` 的 key;产品和设备表单必填。开源版基线只预置 `thinglinks-test`,新场景到全局字典加(各语言名称必填)。
- OTA 任务「计划执行开始时间」只在 `otaUpgradeTasks.data.tsx` 校验:商业版晚于当前即可(可选「立即执行」),开源版至少晚 10 分钟。OTA 升级包「目标产品版本」只列影子版本(`otaUpgrades/Edit.vue`);开源版前端必填,商业版可不选(只升级固件,不切物模型版本),后端都允许为空。后端缺陷见 [ota.md](../../thinglinks-cloud/references/iot/ota.md)。
- MQTT 调试页显示的 topic:商业版按接收方 `deviceSdkVersion` 显示,子设备显示父网关;开源版写死 `/v1/devices/{所选设备}/command`,实际由后端拼,以指令记录和设备收到的为准。

## 运营端 `views/devOperation` 与企业端 `views/basic`

| | 运营端 | 企业端 |
| --- | --- | --- |
| 应用编号(`.env`) | `VITE_GLOB_DEV_OPERATION_APPLICATION_ID`=2 | `VITE_GLOB_BASE_APPLICATION_ID`=1(`VITE_GLOB_DEF_APPLICATION_ID` 是登录默认应用) |
| 前缀 | `/system`(常写 `TENANT`)、`/generator`、`/sopadmin` | `/base` |
| 数据 | 默认库 `def_*`,全平台共享 | 企业租户库 `base_*` |
| 权限码 | `tenant:*`(历史前缀,`RoleEnum` 的 `TENANT_* / APPLICATION_* / RESOURCE_* / SYSTEM_*`);开放平台 `tenant:sop:*`(`enums/perm/devOperation/sop`) | `basic:*`(`RoleEnum`;`enums/perm/basic/{user,open}`) |

- 字典、参数、登录日志两边各有一份,改之前确认改哪边。文件管理两边都调 `/base/file`(`com_file` 在默认库,记录上传时的 `tenant_id`)。
- 运营端字典有三套页面:`system/dict`、`system/defDict` + `defDictItem`、`system/defDictManager`;实际挂哪个以资源维护里的 component 为准。企业端 `basic/base/dict/type/def` 是从全局导入的弹窗。

### 运营端

| 目录 | 做什么 / 接口(`api/devOperation/`) |
| --- | --- |
| `tenant/defTenant`、`defTenantColumn`(字段隔离版) | 企业管理,`tenant/tenant.ts`;绑定管理员走 `api/basic/user/baseEmployee.ts` |
| `tenant/{defDatasourceConfig,defUser}` | 数据源连接(`datasourceConfig.ts`)、全局用户 |
| `tenantResource/mqtt`(商业版) | 菜单「租户资源分配 / MQTT资源」:额度 `QuotaTab.vue`、运行监控 `MonitorTab.vue`(权限 `tenant:resource:mqtt:monitor`);接口 `api/iot/link/mqttResource` |
| `application/{defApplication,defResource}` | 应用、资源维护;接口选择器 `defResource/api/ResourceApiSelect.vue` |
| `application/defTenantApplicationRel` / `Record` | 授权(grant / renewal / cancel)与记录 |
| `system/*` | 客户端 `defClient`、字典、参数、登录日志、在线用户(`/system/defUser/onlineUsers/**`);地区 `defArea` 只有开源版有 |
| `ops/{defInterface,defMsgTemplate,defInterfaceLog,defInterfaceLogging}` | 消息接口、模板、接口日志(接口在 `api/basic/msg/extend*`,走 `/base`;目标企业默认 1) |
| `developer/defGen*`、`genProject` | 代码生成(`/generator`) |
| `developer/db` | 打开 Druid **登录页**(`url.mjs`,回归 `tests/db-url.test.mjs`)。监控页默认停用,后端配 `DRUID_LOGIN_USERNAME` / `DRUID_LOGIN_PASSWORD` 并重启才有(开源版 1.5.0 / 商业版 1.0.9 起) |
| `developer/srever` | 服务监控(目录名就这么拼) |
| `sop/*` | 开放平台管理 |

企业状态 `TenantStatusEnum`(`enums/biz/tenant.ts`):`05` 正常 / `10` 待初始化结构 / `15` 待初始化数据源 / `20` 已撤回 / `25` 待审核 / `30` 已拒绝 / `35` 已同意。行操作按状态和 `VITE_GLOB_MULTI_TENANT_TYPE` 显隐(`defTenant/index.vue`):`COLUMN` 下 `10` 直接调 `initData`;`DATASOURCE_COLUMN` 下 `10` 弹 `InitData.vue`,`25` 弹 `ToExamineModal.vue`(商业版同意后接着调 `bindApplicant`),`05 / 15 / 35` 可「链接数据源」(`LinkDataSource.vue`:先 `/gateway/findOnlineServicePrefix`,再逐服务 `ds/initDataSource`)。视频页报未知列是租户库没升级,见 cloud 的 [video.md](../../thinglinks-cloud/references/video/video.md)。

接口日志跨企业查看或清理,后端 `OperationsAccess.selectLogTenant` 还要求当前企业是平台方企业且精确持有权限码(查询 `tenant:ops:interface:log`,清理 `tenant:ops:interfaces:log:delete`,明细 `tenant:ops:interfaces:log:logging[:delete]`)。敏感接口登记见 [routing-permission.md](routing-permission.md)。

### 企业端

| 目录 | 做什么 / 接口(`api/basic/`) |
| --- | --- |
| `user/{baseEmployee,baseOrg,basePosition}` | 员工、机构、岗位 |
| `system/baseRole` | 角色;子页 `applicationResource` / `applicationDataScope`(数据角色按页面设)/ `roleEmployee`。商业版角色本身的数据范围在 `baseRole.data.tsx` 的 `dataScope` 字段 |
| `system/{baseFile,baseLoginLog,baseOperationLog}` | 文件与日志;商业版日志可导出,列表页通用写法是 `hooks/web/useTableExport.ts` |
| `mqtt/usage`(商业版) | 菜单「MQTT资源 / MQTT用量」,本企业额度和用量,只读;组件 `components/MqttUsage` |
| `base/{dict,baseParameter}`、`msg/*` | 企业字典参数、消息(我的通知走 `/base/anyone/extendNotice`) |
| `application/{appStore,myApp}` | 应用商店、我的应用 |
| `myTenant` | 申请创建企业;静态路由,接口 `/system/anyone/defTenant/**` 只能操作自己的申请 |
| `open/accessKey` | 本企业开放应用(`/sopadmin/sopIsvInfo`) |
| `activiti/*` | **遗留页**:两版 cloud 没有 activiti 服务和路由,挂上也调不通 |

- 企业端查看密钥(`getKeys`)或编辑(`open/update`)报 403,先查租户侧是否登记了对应资源,见 cloud 的 [open-platform.md](../../thinglinks-cloud/references/system/open-platform.md)。

## 切企业、切应用

- 切企业:`userStore.switchTenantAndOrg(tenantId, orgId)` → 换新 token → 重置权限、关标签 → `location.reload()`。入口 `user-dropdown` 下的 `SwitchTenant.vue`(`NONE` 模式是 `SwitchCompany.vue` 切机构)。
- 切应用:`views/thinglinks/home/hooks/useAppLauncher.ts#launch`。`def_application.url` 是 http(s) 时新窗口打开;否则写本地应用信息、清缓存、强制 `reload`。
- 两者都必须整页重载(动态路由是守卫里拉菜单后 `addRoute` 的),不要改成 `router.push`。
- `useAppStaleGuard`:当前应用已被解绑时清掉本地应用信息。

## 物联卡、开放页、首页、框架页

| 页面 | 源码 | 注意 |
| --- | --- | --- |
| SIM 卡 / 渠道 | `views/card/{sim/cardSimInfo,channel/cardChannelInfo,channel/cardChannelInfoConfig}` | 商业版详情可同步、停复机、关联设备(选设备的弹窗 `components/iot/IotProductDevicePicker/IotBindDeviceModal.vue`,视频设备详情也用它);接口前缀写死 `/card`;网关敏感路由 `/cardSimOpen/**` 前端没有调用 |
| 开放文档(免登录) | `views/open` | 路由在 `router/routes/index.ts` 的 `LoginRoute`(`ignoreAuth`);数据 `api/open/doc/openApi.ts`(`/sopadmin/anyTenant/website/**`),内容在 `devOperation/sop` 维护 |
| 首页 | `views/thinglinks/home` | 没有员工身份(`employeeId` 空或 `'0'`)只显示空态。`ApplicationsSection.vue` 未被引用。收藏 / 最近访问存 localStorage(`thinglinks_pinned_shortcuts`、`recentAccessGuard.ts`)。天气读租户字典 `TENANT_AMAP__AAPPLICATION_WEB_SERVICES_API_KEY`,Key 在浏览器可见,要在高德侧限域名;没配就不显示 |
| 登录 | `views/sys/login` | `VITE_GLOB_SHOW_CAPTCHA=true` 时授权类型 `CAPTCHA`;登录时不选企业,进默认企业后再切。商业版微信登录 `useSocialLogin.ts` + `SocialBindForm.vue`,后台启用了才显示 |
| 错误日志 | `views/sys/error-log` | `/error-log/list` 总是注册,但 `useErrorHandle`(默认 false)为 true 才收集错误 |
| 占位与示例 | `views/thinglinks/{more,test}`、`views/demo` | 不是业务页;路由名冲突时改示例 |

> 📌 **最后核对**:2026-12-25,商业版 web `7ad7a5a6`、cloud `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

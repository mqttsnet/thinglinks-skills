---
name: thinglinks-web
description: >
  Use when developing the ThingLinks frontend console — the open-source thinglinks/thinglinks-web
  and the commercial thinglinks-web-pro share the same src (Vue 3.5 + Vben Admin + Ant Design Vue
  3.2 + Vite 4 + TypeScript + Pinia 2, Node 22 / pnpm 10): building IoT pages under src/views/iot
  (device / product / thing-model units and ranges / rule / OTA / operationMaintenance debug /
  accessControl / mqs bus stats), video pages under src/views/video (live preview and two-way
  talk, record playback and download, SIP config, cascade platforms, gateway mapping, media nodes,
  the VideoPlayer with Jessibuca / flv.js / hls.js / WebRTC), and platform pages: the operations
  console src/views/devOperation (tenants and tenant initialization / datasource linking, global
  users, applications and resource / menu / API registration, global dicts, message interfaces,
  interface logs, online users, code generator, SOP open platform) versus the enterprise console
  src/views/basic (employees, orgs, roles and data scope, enterprise dicts, messages, app store,
  my tenant, access keys), IoT SIM cards under src/views/card, the open docs pages, the home
  workbench, switching tenant or application. Also covers defHttp (params vs data,
  FORM_URLENCODED for @RequestParam POSTs, AbortSignal, TenantId header), menu-driven routing +
  v-hasAnyPermission, registering backend resource APIs so the gateway does not return 403 (it
  denies unregistered endpoints by default), shared components (IotProductPicker,
  IotDevicePicker, IotProductVersionPicker, ProductTopicPicker, ScriptDebugPanel,
  BusinessCardList), the rule script Groovy debug panel and its operations permission, Vben
  BasicForm/BasicTable/BasicModal (show vs ifShow vs dynamicRules), vue-codemirror, ECharts, i18n
  (zh-CN/en-US/ja), Jest unit tests, the Web product manifest, license consistency and Vite build
  gates, browser-visible VITE configuration, the scene-linkage detail page and alarm notification
  editor, the personal-centre **MCP credential page with scopes** (the only place an AI client
  gets a ThingLinks MCP credential), or drawing flow diagrams (Excalidraw).
  Trigger whenever the user works on the 前端 / 控制台 / Vue 页面 / 视频播放 / 对讲 / 录像回放 /
  脚本调试面板 / 物模型编辑 / 产品配置 / 通知模板 / 接口 403 / 企业管理 / 租户初始化 / 切换企业 /
  资源维护 / 菜单配置 / 员工角色 / 首页工作台 / 物联卡 / 开放文档 of ThingLinks.
---

# ThingLinks Web (frontend console)

> 适用于 ThingLinks Web 管理控制台源码树：开源版 `thinglinks/thinglinks-web` 与商业版 `thinglinks-web-pro` 的 `src/` 几乎一致，差异见 `references/project-structure.md`。具体工作区映射见 `thinglinks-workspace`。产品身份、版本、发行信息与公开运行标识以根目录 `.thinglinks-product.env` 为准，不从检出目录名推断。

技术栈：**Vue 3.5 + Vben Admin + Ant Design Vue 3.2.20 + Vite 4.5 + TypeScript 4.9 + Pinia 2.3 + vue-i18n 9**；Node 22.23.5(`.nvmrc`)+ pnpm 10.32.1。多租户构建(`VITE_GLOB_MULTI_TENANT_TYPE`:NONE / COLUMN / DATASOURCE_COLUMN，两版 `.env` 默认 DATASOURCE_COLUMN)。

## 工作流

1. **加页面**：在 `src/views/<域>/`(`iot` / `video` / `card` / `basic` 企业端 / `devOperation` 运营端 …)建页；数据/表单 schema 放 `*.data.tsx`；路由**后端菜单驱动**(不硬编码)，菜单建在页面所属的**应用**下(基础平台或开发运营系统)。
2. **调接口**：在 `src/api/<域>/` 定义 `Api` 对象 + 服务函数(`defHttp.request`)；`ServicePrefixEnum` 从 `enums/commonEnum` 导入；类型放 `model/`。
3. **登记权限**：前端按钮权限码 = 资源 code；页面调用的**每个接口都要在资源维护里登记**，否则网关默认 403(管理员也一样)。
4. **复用组件**：优先用 `src/components/iot/`、`src/components/video/`、`BusinessCardList` + Vben 基础组件(BasicForm/Table/Modal)。
5. **加文案**：`src/locales/lang/{zh-CN,en-US,ja}/...` **三处都改**。
6. **改产品/环境配置**：产品公开元数据只改 `.thinglinks-product.env`；真实密钥不进 `VITE_*`。
7. **校验**：`pnpm test:unit`(Jest)+ `pnpm product:test` + `pnpm product:check`；再用 `pnpm exec eslint --fix <file>` / `pnpm exec eslint <file>`，发布前跑 `pnpm build:prod`。`pnpm type:check` 有约 2,400 条存量诊断，只要求自己改的文件不新增。
8. **画图**：流程/架构图一律 **Excalidraw**。

## ⚠️ 重要(反幻觉/踩坑)

- **网关默认拒绝未登记接口**(旧开关 `notConfigUriAllow` 已删除)。新接口 403 时先看响应体：`code 11051`「无权访问该接口」= 没登记或没授权；前端只弹通用 403 文案。规则脚本、接口日志等**敏感路由**连 `unregisteredApis` 过渡名单都不放行。详见 `references/routing-permission.md`。
- 权限点匹配是**通配符**(`module:sub:action` / `module:*:action` / `*`)；指令**默认用 `v-hasAnyPermission`(两百多处)而不是 `v-hasPermission`(二十多处)**，两者在多权限点时语义相反(任意 vs 全部)。
- 返回体是 `{ code, msg, data, … }`，`code === 0` 才算成功；处理逻辑在 `utils/http/axios/index.ts` 的 `transform`(`axiosTransform.ts` 只是类型声明)。**非 GET 只传 `params` 会被当成请求体发送**。不要手改 `TenantId` 请求头，和会话不一致时网关会直接 403。
- 规则脚本保存要求当前企业在发布名单内；在线调试还要求部署开关 `THINGLINKS_SCRIPT_DEBUG_ENABLED`(默认关)。按钮能显示不代表能用，见 `rule-script-debug.md`。
- 协议总线的手工发消息测试入口已前后端一起删除(`mqs/bus` 只剩统计页)，不要再加回来。
- **运营端 `devOperation`(`/system`、默认库 `def_*`、权限码 `tenant:*`)和企业端 `basic`(`/base`、当前企业租户库、`basic:*`)是两套页面**，字典、参数、登录日志都各有一份；切企业(`userStore.switchTenantAndOrg`)和切应用(`useAppLauncher`)都要整页重载。`basic/activiti` 调的 `/activiti` 两版 cloud 都没有服务，`views/demo` 是 Vben 示例。见 `platform-pages.md`。
- 后端是 `@RequestParam` 的 POST(`copy`、`updateStatus` 一类)要在 `Api` 里加 `Content-Type: FORM_URLENCODED`，否则数据被当 JSON 体发出、后端拿不到参数。
- codemirror 的 `EditorView` 从 **`codemirror`** meta 包导入(**不要** `@codemirror/view`，未 hoist)；编辑器用 `vue-codemirror` 的 `Codemirror`。`components/CodeEditor` 只剩 `JsonPreview`。
- 播放地址只用后端给的，经 `resolvePlayUrl` 按页面协议选取，不回退、不改写；HLS 释放用 `removeAttribute('src')` + `load()`。见 `video-pages.md`。
- **所有 `VITE_*` 都是浏览器公开值**；变量名带 `SECRET` 也不能保存机密。Google Maps 只读 `VITE_GOOGLE_MAPS_API_KEY`，缺失或加载失败必须显示三语言兜底。
- Web 版本、包名、授权、公共 clientId 与前端 MQ 命名空间以产品清单为准；直接 Vite 构建必须先过 `product:check`(它还校验 `LICENSE` 与授权模型一致，并扫描源码里的 `商业版` / `开源版` / `-pro` 等发行标识，页面要用发行名就读 `settings/productSetting.ts`)，依赖统一使用已纳入 Git 的 `pnpm-lock.yaml`(`pnpm install --frozen-lockfile`)。
- 规则联动通知渠道编号固定为钉钉 `0` / 企业微信 `1` / 飞书 `2` / 站内信 `3`；接收人、占位符、预览和兼容字段见 `rule-linkage-notification.md`，不要按 Groovy 脚本的 `channelCode` 猜。
- **AntD 全局注册 + tree-shaking 坑**：只在模板用 `<a-xxx>`、没在入口按名 import 的 antd 组件，**生产构建**会被摇掉，运行时退化成原生元素(`a-card` 头部/`#extra` 整块消失等)；**dev 正常、只有生产构建/部署才丢**。`main.ts` 需显式 `app.use(Card).use(Typography)`(详见 `references/conventions.md`)。
- 组件/路径/约定随版本演进，核对真实代码。

## References Index

| File | Content | When to read |
| --- | --- | --- |
| [references/project-structure.md](references/project-structure.md) | 技术栈与版本、开源版/商业版差异、`src/` 与 `views/` 分域、个人中心 MCP 凭证页(作用域)、构建/测试脚本、多租户、i18n、store/字典 | 总体上手、找东西放哪、改 MCP 凭证页 |
| [references/conventions.md](references/conventions.md) | 开发准则：按业务域放文件、页面文件命名、组件约定、代码风格(ESLint/Prettier/Pinia/antd 类型)、Jest 单测约定、**Flexy 设计风格** | 新建页面/组件、写单测、对齐风格 |
| [references/api-request.md](references/api-request.md) | `defHttp`、返回体与错误处理、params/data 隐式规则、AbortSignal、身份请求头、`Api` 对象范式、`ServicePrefixEnum` | 写/改接口调用 |
| [references/routing-permission.md](references/routing-permission.md) | 菜单驱动路由、首次直达/404 兜底、跳详情、权限指令、网关接口登记(默认拒绝)、403 排查 | 加页面/按钮/接口权限、接口 403 |
| [references/ui-components.md](references/ui-components.md) | Vben BasicForm/Table/Modal(show/ifShow/dynamicRules)、ApiSelect、vue-codemirror、ECharts、IoT 共享组件、BusinessCardList | 找组件/表单/表格/弹窗/图表 |
| [references/iot-pages.md](references/iot-pages.md) | `src/views/iot` 模块地图(link/rule/mqs)+ 对应 api/组件、物模型量纲字段 | 在某 IoT 域加页面、改物模型表单 |
| [references/video-pages.md](references/video-pages.md) | `src/views/video` 模块地图、VideoPlayer 与选址、实时预览与对讲、录像回放/下载、云台/媒体节点/告警推送、SIP/级联平台/网关映射/录像计划 | 改视频页面、播放器、对讲、回放 |
| [references/platform-pages.md](references/platform-pages.md) | 运营端 `devOperation` vs 企业端 `basic`、切企业/切应用、企业初始化与数据源、物联卡 `card`、免登录开放文档 `open`、首页工作台 `thinglinks/home`、`sys` 框架页与示例/占位页 | 改企业管理/租户/资源维护/员工角色/字典/首页/物联卡/登录页 |
| [references/rule-script-debug.md](references/rule-script-debug.md) | 规则脚本接口、前端权限 + 网关登记 + 后端运营校验、`ScriptDebugPanel` props、`transformDebug` 字段、codemirror | 改规则脚本页/调试面板、脚本保存或调试 403 |
| [references/product-build-security.md](references/product-build-security.md) | 产品清单、授权一致性与同步保护路径、发行标识扫描、package 派生、Vite 构建门禁、构建产物许可文件、公开环境变量、第三方脚本、地图 Key 与源码密钥扫描 | 改版本/发行配置/授权文件/构建脚本/浏览器配置 |
| [references/rule-linkage-notification.md](references/rule-linkage-notification.md) | 场景联动详情页只读/编辑态、条件组持续时长、触发模式(LEVEL/EDGE)；通知渠道、接收人、预设/变量、预览、提交兼容与统一校验 | 改场景联动编排/告警动作/通知模板 |

## Assets

`assets/page-scaffold.md` — 标准 IoT 列表+编辑页脚手架(api / `data.tsx` / `index.vue`，与现行代码同一写法，复制改名即用)。

## 相关 skill

- **[`thinglinks-cloud`](../thinglinks-cloud/)** — 前端调用的后端：网关鉴权、上行/下行链路、规则脚本契约、物模型、设备影子、视频接入与排障。
- **[`thinglinks-ai`](../thinglinks-ai/)** — MCP 凭证在模型侧的用法与接入排查。

---

> 📌 **最后核对**：2026-12-19，对照商业版 `thinglinks-web-pro`(`feature/2026.12-feature-syncCode`，1.0.9，已含授权规范化 `87b907be` 与移除百度统计 `9fb1052b`)与开源版 `thinglinks/thinglinks-web`(`feature/202612_v1.5`，1.5.0 发布候选，已含 `ef460ba1` / `aa570ed9`)；网关与后端权限对照 `thinglinks-cloud-pro-datasource-column`(同分支)。当日商业版 `pnpm test:unit` 复跑 26 个文件、271 个用例通过，`pnpm type:check` 有约 2,400 条存量诊断。
> 组件、路径和配置契约随版本演进，落地前核对当前源码与根目录产品清单。

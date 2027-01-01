---
name: thinglinks-web
description: >
  Use when changing the ThingLinks web console (thinglinks-web in the Open Source monorepo,
  thinglinks-web-pro in Commercial; Vue 3 + Vben Admin + Ant Design Vue + TypeScript): IoT, video,
  operations (devOperation) and enterprise (basic) pages, defHttp calls, menu-driven routes,
  permission codes and gateway API registration, shared components, rule-script debug panel,
  scene-linkage and notification editors, the MCP credential page, i18n, Jest, product manifest
  and build gates. Gives page-to-source maps, the default UI design rules and shared stylesheet, and
  pitfalls the official docs do not cover. Also use before drawing or restyling any ThingLinks page or
  prototype (Web, Edge, mobile), including when the task began in the backend.
  Trigger on ThingLinks 前端/控制台/Vue 页面, 接口 403/401, 参数传不到后端, 菜单/按钮权限, 播放器/对讲/回放,
  物模型表单, 脚本调试面板, 通知模板, 企业端/运营端页面, 切换企业, 生产构建丢组件, 产品清单,
  页面设计/页面原型/UI 风格/布局/配色/按钮样式/页面改造/做得好看一点/去 AI 味.
---

# ThingLinks Web(管理控制台)

开源版 `thinglinks/thinglinks-web` 与商业版 `thinglinks-web-pro` 目录同构,商业版多出一批页面和接口,差异见 [project-structure](references/project-structure.md) 和 [page-map](references/page-map.md)。

**改代码前先读[通用规则](../thinglinks-cloud/references/coding-rules.md#通用规则)和官网[前端开发规范](https://thinglinks.mqttsnet.com/develop/frontend/standards.md)**。
**做页面、改样式或画原型前必须先读[默认 UI 规则](references/ui-design.md)**:用户没指定风格就按它做,不用再问,也不用让用户发参考模板。公共样式直接用 [`assets/page.less`](assets/page.less),不要每页另写一套。

## 先查官网

步骤和用法官网已写全,直接读下面的页面(都是 Markdown)。这里只写官网没有的代码细节;两者不一致时以当前源码为准。

| 要做什么 | 官网页面 |
| --- | --- |
| 新建页面、列表与表单 | [create-page](https://thinglinks.mqttsnet.com/develop/frontend/create-page.md) · [list-form](https://thinglinks.mqttsnet.com/develop/frontend/list-form.md) |
| 调接口、加菜单和权限 | [request](https://thinglinks.mqttsnet.com/develop/frontend/request.md) · [route-permission](https://thinglinks.mqttsnet.com/develop/frontend/route-permission.md) · [permission-binding](https://thinglinks.mqttsnet.com/develop/new-business/permission-binding.md) |
| 目录、规范、检查与测试 | [directory](https://thinglinks.mqttsnet.com/develop/frontend/directory.md) · [standards](https://thinglinks.mqttsnet.com/develop/frontend/standards.md) · [quality](https://thinglinks.mqttsnet.com/develop/frontend/quality.md) |
| 组件、图表与地图、国际化 | [components](https://thinglinks.mqttsnet.com/develop/frontend/components.md) · [shared-components](https://thinglinks.mqttsnet.com/develop/frontend/shared-components.md) · [charts-map](https://thinglinks.mqttsnet.com/develop/frontend/charts-map.md) · [i18n-style](https://thinglinks.mqttsnet.com/develop/frontend/i18n-style.md) |
| 其他 | [全站目录 llms.txt](https://thinglinks.mqttsnet.com/llms.txt) |

## 容易写错的地方

- **接口 403**:网关默认拒绝未登记的接口,管理员也一样。开源版前端只弹通用文案,要看响应体:`code 11051` = 没登记或没授权。规则脚本、接口日志等敏感路由连过渡名单都不放行。
- **非 GET 请求只传 `params`,或 `data` 是空对象时,`params` 会变成请求体**。后端是 `@RequestParam` 的 POST(`copy`、`updateStatus` 一类)要加 `FORM_URLENCODED` 头。
- 不要手改 `TenantId` 请求头;切企业、切应用都要整页重载。
- 按钮权限默认用 `v-hasAnyPermission`。`v-hasPermission` 是"全部拥有",写错时管理员账号测不出来。
- 运营端 `devOperation`(`/system`、默认库、`tenant:*`)与企业端 `basic`(`/base`、租户库、`basic:*`)是两套页面,字典、参数、登录日志各有一份。
- 规则脚本保存要求当前企业是平台方(商业版固定为企业 1,开源版看名单配置),在线调试还要部署开关(默认关)。按钮能显示不代表能用。
- 只在模板里用、没在入口按名 import 的 antd 组件,**生产构建会被摇掉**,dev 正常。
- 所有 `VITE_*` 都是浏览器公开值,不能放机密。版本、包名、授权只改 `.thinglinks-product.env`。
- 文案必须写 `zh-CN` 和 `en-US`,模块已有 `ja` 时一起补;源码里不写"开源版 / 商业版"字样,构建检查会拒绝。
- 播放地址只用后端给的,经 `resolvePlayUrl` 选取,不改写。
- 协议总线手工发消息的测试页已删除,不要加回。

## References Index

| File | Content | When to read |
| --- | --- | --- |
| [routing-permission.md](references/routing-permission.md) | params / data 规则、动态路由、权限匹配、敏感路由、少见的 401 / 403 / 400 | 写接口调用,查 400 / 401 / 403 |
| [page-map.md](references/page-map.md) | 菜单 → 源码 → 注意点:IoT、MQTT 用量与监控、运营端、企业端、物联卡、首页;切企业与切应用 | 找页面源码,改平台或 IoT 页面 |
| [video-pages.md](references/video-pages.md) | 视频页面与接口、播放器选址、对讲和回放判定 | 改视频页面、播放器、对讲 |
| [ui-design.md](references/ui-design.md) | 默认 UI 规则:五种版式、取值、组件、去掉「AI 味」、动效、移动端、改老页面、画原型、检查清单 | **做任何页面、原型或样式之前** |
| [ui-components.md](references/ui-components.md) | 表单校验与图表陷阱、IoT 组件、卡片列表、codemirror | 用表单、图表、共享组件 |
| [project-structure.md](references/project-structure.md) | 两版差异、测试基建、约定陷阱、tree-shaking、MCP 凭证页 | 上手、两版同步、生产环境丢组件 |
| [product-build-security.md](references/product-build-security.md) | 产品清单、授权一致性、同步保护、浏览器配置安全 | 改发行配置、构建失败 |
| [rule-linkage-notification.md](references/rule-linkage-notification.md) | 场景联动详情页、条件存储缺陷、通知编辑器契约 | 改场景联动或通知模板 |
| [rule-script-debug.md](references/rule-script-debug.md) | 脚本接口、运营权限、调试面板、模板缺陷 | 改脚本页,保存或调试 403 |

## 校验

`pnpm exec eslint --fix <文件>` → `pnpm test:unit` → `pnpm product:test` → `pnpm product:check`,发布前再跑 `pnpm build:prod`。`pnpm type:check` 有约 2,400 条存量诊断,只要求自己改的文件不新增。

后端问题转 [`thinglinks-cloud`](../thinglinks-cloud/SKILL.md),MCP 凭证在模型侧的用法转 [`thinglinks-ai`](../thinglinks-ai/SKILL.md)。

---

> 📌 **最后核对**:2026-12-25,商业版 cloud `32ff0c7c9`、util `0fd2965`、web `7ad7a5a6`(1.0.9)与开源版 `fa656ad7`(1.5.0);各篇页脚写明各自核对的部分。

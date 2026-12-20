# thinglinks-web

ThingLinks **前端控制台**开发辅助 Agent Skill —— 覆盖 IoT 与视频页面、运营端/企业端平台管理页与首页工作台、API/路由/权限（含网关接口登记）、共享组件、i18n、规则脚本调试、场景联动与通知，以及产品配置、授权一致性、构建和浏览器配置安全。

> 同家族:`thinglinks-cloud`(云端业务)、`thinglinks-util`(框架底座)。

## 结构

```
thinglinks-web/
├── SKILL.md
├── references/
│   ├── project-structure.md   # 栈/目录/构建/多租户/i18n/store/两版差异
│   ├── conventions.md         # 文件放置/组件/样式/ESLint/Jest
│   ├── api-request.md         # defHttp / Api 对象范式 / model
│   ├── routing-permission.md  # 菜单驱动路由 / 权限指令 / 接口登记与 403 排查
│   ├── ui-components.md       # Vben 三件套 + JsonPreview + IoT 共享组件
│   ├── iot-pages.md           # views/iot 模块地图
│   ├── video-pages.md         # views/video 页面地图 / 播放器 / 对讲 / 回放 / SIP 与级联
│   ├── platform-pages.md      # devOperation vs basic / 切企业切应用 / card / open / 首页 / sys
│   ├── rule-script-debug.md   # ScriptDebugPanel + transformDebug + 运营权限
│   ├── rule-linkage-notification.md # 场景联动详情页 / 通知渠道与模板
│   └── product-build-security.md     # 产品清单/授权一致性/构建门禁/前端安全
├── assets/page-scaffold.md
└── agents/openai.yaml
```

## 安装

```bash
npx skills add mqttsnet/thinglinks-skills@thinglinks-web -g
```

## 维护约定

- 改完用 `pnpm exec eslint --fix` 再校验；新增文案中/英/日三处。
- 发布前执行 `pnpm product:test`、`pnpm product:check`、`pnpm test:unit` 和 `pnpm build:prod`。
- 内容以真实代码为准;组件/路径核对仓库。

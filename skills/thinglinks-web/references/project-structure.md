# 工程:两版差异、构建测试与约定陷阱

> 官网:[前端工程](https://thinglinks.mqttsnet.com/develop/frontend/overview.md)、[前端开发规范](https://thinglinks.mqttsnet.com/develop/frontend/standards.md)、[代码检查与测试](https://thinglinks.mqttsnet.com/develop/frontend/quality.md)、[国际化与样式](https://thinglinks.mqttsnet.com/develop/frontend/i18n-style.md)。本篇只写官网没有的代码细节。

## 两个发行版本

开源版 `thinglinks/thinglinks-web`(monorepo 子目录)与商业版 `thinglinks-web-pro` 的 `src/` 几乎相同。官网按开源版写。

| 差异 | 开源版 | 商业版 |
| --- | --- | --- |
| 多租户脚本 | 没有 `dev:*` / `build:prod:*`,用环境变量覆盖 | 有 `dev:none|column|datasource`、`build:prod:none|column|datasource` |
| `.env` | `VITE_GLOB_CLIENT_SECRET` 留空 | 带默认值 |
| `_app.config.js`(`build/utils.ts#getEnvConfig`) | 读 `.env`、`.env.local`、`.env.<mode>[.local]` 和进程 `VITE_GLOB_*` | **只读 `.env`、`.env.<mode>` 和命令行覆盖,不读 `.local`** |
| 许可 | `Apache-2.0`;构建多出 `licenses/BUNDLED-DEPENDENCIES.txt` | 另有 `NOTICE`、`licenses/`;没有 `dependencyNotices` 插件 |
| `components/Dict` | 重写版,`useDict()` 多 `selectedOptions` | 源自 jeesite-vue(Apache-2.0,文件头版权必须保留) |
| 其它 | 有 `tests/unit/components/DictLabel.spec.ts`(官网提到的测试样例) | 没有;登录页标题、首页 `PlatformTile` 文案不同 |

- 官网写密钥放 `.env.local`、开发和构建都读取:`pnpm dev` 两版都读;商业版生产构建的 `_app.config.js` 不读它,要写在 `.env` / `.env.production` 或部署后改 `_app.config.js`。
- 共享代码只用两版都有的 `useDict()` 成员:`getDictList / getDictLabel / initGetDictList / getDicListUpgrade / getDictListAsync`。
- 只在一边存在的脚本或文件,不要写成通用步骤。

## 构建与测试

```bash
pnpm test:unit      # Jest,tests/unit/**/*.spec.ts
pnpm product:test   # tests/*.test.mjs:产品清单、构建门禁、密钥扫描、通知配置(单跑 pnpm test:notification)
pnpm product:check  # 见 product-build-security.md
```

- `pnpm type:check` 不是通过门禁:存量约 2,400 条(退出码 2),只要求自己改的文件不新增。
- 两版仓内都不跑 Web 的 CI,提交前本地跑。
- Jest 已处理好(`jest.config.cjs`、`tests/unit/setup.ts`):`/@/`、`/#/` 别名;`lodash-es` 映射到 `lodash`;`import.meta` 由 `tsJestImportMeta.cjs` 换成 `globalThis.__viteImportMeta__`,`glob()` 返回空表(路由模块不会自动收集);每个用例新 Pinia;`matchMedia`、`HTMLMediaElement.play/pause` 已打桩。

## 约定里官网没有的

- **i18n**:选择器只开放 `zh-CN` / `en-US`(必须同时写);`ja/` 目录存在但未开放,现有模块多数三语,改到时顺手补。文案里给代码 `.replace()` 的占位符写法要完全一致(资产地图曾因 `{field}` / `[field]` 不一致失效)。后端可扩展清单用「i18n 优先,取不到回落服务端文案」。
- **字典**:store getter 是 `getDictItemList(type)` / `getDictItemOptionList(type, locale?, disableInvalid?)`(没有 `getDictByCode`);退出登录 `clearAllDicts()`。
- **页面文件**:`<entity>.data.tsx` 的导出名固定为 `columns / searchFormSchema / editFormSchema / customFormSchemaRules / cardFields`,没有 `createFormSchema`。
- **IoT 组件目录**:`components/iot/*` 是 `index.ts` + 同名 `.vue`,**不建 `src/` 子目录**(Vben 通用组件才是 `src/Component.vue`);`withInstall` 统一在 `components/iot/index.ts`。
- 二选一分段切换用 `<a-radio-group :options option-type="button">`,别堆 `<a-radio-button>`。
- Pinia 用 `defineStore('app-xxx', {...})`,旧的对象写法已全部改掉。
- 代码里的「Flexy」指[默认 UI 规则](ui-design.md)那一套。早期的详情和发布页(如 `product/detail/PublishModal.vue`)渐变较多,**不要照着写**;首页 `views/thinglinks/home` 最接近。BasicModal 会 teleport 到 body,弹窗样式要用非 scoped 的类,靠类名前缀隔离。

## AntD 全局注册的 tree-shaking 坑

只在模板里用 `<a-xxx>`、全项目没在入口可达处按名 import 的 antd 组件,**生产构建会摇掉**,运行时退化成原生元素(`a-card` 的 `title` / `#extra` 整块消失)。dev 正常,只有生产产物才丢。已踩中:`Card`、`Typography`。在懒加载页里按名 import 没用,要在 `main.ts`:

```ts
app.use(Antd).use(Card).use(Typography);
```

部署产物的 Console 自查(列出页面用到的 A 前缀组件,结果须为空):

```js
const c = document.querySelector('#app').__vue_app__._context.components;
['ACard','ATypography'].filter(n => !(n in c));
```

## 个人中心 MCP 凭证与 API Key 页

用法见官网 [平台 MCP 服务](https://thinglinks.mqttsnet.com/ai/mcp-server.md);客户端侧见 [client-integration.md](../../thinglinks-ai/references/server/client-integration.md)。

- 代码:`views/thinglinks/profile/McpCredential*.vue` + `mcpCredential.data.ts`;接口 `api/basic/system/defMcpCredential.ts`(`SYSTEM` 前缀);样式 `design/profile/mcp-credential-modal.less`;文案三语 `thinglinks/profile.ts`。
- 静态路由,不挂菜单。开源版的接口在网关 `thinglinks.ignore.anyone` 里**按方法逐条列出**,加接口要同步加「方法 + 路径」,否则默认拒绝;商业版写死在网关 `IgnoreProperties`,整个 `/system/defMcpCredential/**` 只要求登录。
- 列表只下发脱敏串;明文走 `detail`,它同时返回 `clientConfig` 和 `serverEntryConfig`。地址由后端给,前端不要用当前域名拼。
- 作用域:「全部」提交 `'*'`(不是勾上当前全部码);逐项提交逗号分隔;`scope` 为空按全部。清单来自 `GET /system/defMcpCredential/scopes`,不要硬编码;展示名取 `scopeLabel.<code 驼峰>`,缺翻译回落服务端 `label`。
- 商业版的「API Key」页签和它共用这几个组件和接口,靠 `credentialType`(1 MCP / 2 API Key)区分;API Key 没有作用域,`clientConfig` 是一条 curl 示例,`serverEntryConfig` 为空。
- 编辑只能改名称和作用域,有效期签发后不可变;启停走 `updateStatus`。新建与「查看」复用面板,用 `justCreated` 区分。

> 📌 **最后核对**:2026-12-22,i18n 与 `build/utils.ts` 对照商业版 `feature/2026.12-feature-syncCode`、开源版 `feature/202612_v1.5`;其余代码核对 2026-12-19,官网比对 2026-12-22。

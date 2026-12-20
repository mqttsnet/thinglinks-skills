# 项目结构

ThingLinks Web 管理控制台，基于 Vben Admin。产品/发行身份以根目录 `.thinglinks-product.env` 为准。

## 技术栈

Vue 3.5 · Vben Admin · Ant Design Vue 3.2.20 · Vite 4.5 · TypeScript 4.9 · Pinia 2.3 · Vue Router 4.6 · vue-i18n 9 · ECharts 5 · vxe-table 4.3 · Jest 27。播放器依赖 `flv.js` 1.6.2 / `hls.js` 1.7.4,Jessibuca 放在 `public/jessibuca/`。

- 运行环境:Node 以 `.nvmrc` 为准(22.23.5,`engines.node >= 22.23.5`);`packageManager: pnpm@10.32.1`;安装用 `pnpm install --frozen-lockfile`(`pnpm bootstrap` 同理)。
- 具体版本以 `package.json` + `pnpm-lock.yaml` 为准;已移除 Vuetify(`src/plugins/` 目录随之删除)。

## 两个发行版本

开源版 `thinglinks/thinglinks-web`(monorepo 子目录,1.5.0)与商业版 `thinglinks-web-pro`(1.0.9)的 `src/` 业务代码几乎相同。`diff -rq`(排除 node_modules / dist / .git / .claude,2026-12-19)有 19 个文件内容不同;只在开源版有 2 个(`build/dependencyNotices.ts`、`tests/unit/components/DictLabel.spec.ts`),只在商业版有 4 项(`.github/SECURITY.md`、`CONTRIBUTING.md`、`NOTICE`、`licenses/`,来自商业版授权规范化 `87b907be`):

| 差异 | 开源版 | 商业版 |
| --- | --- | --- |
| 产品清单 / LICENSE / README / SUPPORT | 各自维护(跨发行同步时受保护,见 `product-build-security.md`) | 同左;另有 `NOTICE`、`licenses/README.md`、`CONTRIBUTING.md`、`.github/SECURITY.md`,同样受保护 |
| `package.json` | `license: Apache-2.0`;**没有** `dev:none` / `dev:column` / `dev:datasource`、`build:prod:none` / `column` / `datasource` | 有这六个多租户脚本;`license: SEE LICENSE IN LICENSE` |
| `.env` | `VITE_GLOB_CLIENT_SECRET` 留空(在 `.env.local` 里配置);`VITE_GLOB_APP_TITLE=thinglinks` | 带默认值;`VITE_GLOB_APP_TITLE=ThingLinks` |
| `build/utils.ts`(生成运行时配置) | 读取 `.env.local`、`.env.<mode>.local` 和进程里的 `VITE_GLOB_*` | 只读 `.env` + `.env.<mode>` + 命令行覆盖 |
| 第三方许可 | 两版 `public/licenses/`(Apache-2.0 / Jessibuca / TinyMCE / Vben / `NOTICE.txt`)相同,构建都由 `productLicenseAsset` 输出 `licenses/LICENSE`;开源版 `vite.config.ts` 另挂 `dependencyNotices()`,生产构建多出 `licenses/BUNDLED-DEPENDENCIES.txt` | 没有 `dependencyNotices` 插件,构建产物里**没有** `BUNDLED-DEPENDENCIES.txt`(但共用的 `public/licenses/NOTICE.txt` 提到了它,见下) |
| `src/` | `components/Dict` 的 `useDict` / `DictLabel` 是重写版,`useDict()` 多一个 `selectedOptions`(另有 `DictLabel.spec.ts`);登录页标题文案(`locales/lang/*/sys.ts`)不同;`PlatformTile` 显示 `产品名 v版本` | `useDict` / `DictLabel` 源自 jeesite-vue(Apache-2.0,文件头版权必须保留,见 `licenses/README.md`);首页 `PlatformTile` 显示 `组件名 v版本 · 发行名` |

> 共享代码里只用两版都有的 `useDict()` 成员:`getDictList` / `getDictLabel` / `initGetDictList` / `getDicListUpgrade` / `getDictListAsync`。`selectedOptions` 只在开源版存在。

两边 `.env` 默认都是 `VITE_GLOB_MULTI_TENANT_TYPE=DATASOURCE_COLUMN`。改共享代码时两边都要能跑;只在一边存在的脚本或文件,不要写成通用步骤。

## `src/` 目录

| 目录 | 放什么 |
| --- | --- |
| `api/` | 接口定义(按业务分:`iot/link`、`iot/rule`、`iot/mqs`、`video`、`card`、`basic`、`devOperation`、`thinglinks`、`sys`…) |
| `views/` | 页面(对应菜单),按业务域分顶层目录 —— 见下 |
| `components/` | 组件:Vben 基础(Form/Table/Modal…)+ 业务 `components/iot/`、`components/video/`、`components/BusinessCardList` |
| `store/` | Pinia:`modules/` 下 app / user / permission / dict / locale / lock / multipleTab / errorLog |
| `router/` | 路由 + 守卫(动态菜单驱动) |
| `hooks/` | `core/` `web/`(useForm/useTable/useModal/usePermission/useI18n/useECharts…) |
| `directives/` | 全局指令(`permission`/loading/clickOutside…) |
| `locales/lang/` | i18n:`zh-CN` / `en-US` / `ja` |
| `enums/` | 枚举(`commonEnum`(含 `ServicePrefixEnum`、`DictEnum`)/ `httpEnum` / `roleEnum`(平台页大部分权限码 `RoleEnum`)/ `perm`(`PermCode`,只覆盖 basic 的 user/open 与 devOperation 的 sop)/ `link`(含物模型 `thingModel.ts`)/ `video` / `biz`(租户状态、多租户模式、资源类型)…) |
| `utils/` | `http`(axios)/`auth`/`cache`/`iot`/`helper`/`factory`/`thinglinks` |
| `settings/` `design/` | 全局配置 / 样式 token |
| `types/` `logics/` `layouts/` | 类型 / 初始化 / 布局(`src/plugins/` 已删除) |

### `views/` 顶层分域

| 目录 | 放什么 |
| --- | --- |
| `iot/` | 物联网:`link` / `rule` / `mqs`(地图见 `iot-pages.md`) |
| `video/` | 视频监控(地图见 `video-pages.md`) |
| `card/` | 物联卡:`sim`、`channel` |
| `thinglinks/` | 平台自有页:`home` 首页工作台、**`profile` 个人中心**;`more` / `test` 是多级菜单占位页 |
| `basic/` | 企业端(基础平台应用):员工/机构/岗位 `user`、角色与日志 `system`、企业字典与参数 `base`、消息 `msg`、应用商店 `application`、我的企业 `myTenant`、开放平台密钥 `open`、遗留的 `activiti` |
| `devOperation/` | 运营端(开发运营系统应用):企业与全局用户 `tenant`、应用与资源 `application`、全局字典/参数/客户端 `system`、接口与日志 `ops`、代码生成 `developer`、开放平台 `sop` |
| `open/` | 免登录页:开放文档 `doc`、`code`、`help`、`sign`、`welcome` |
| `sys/` | 框架页:登录、锁屏、异常、iframe、重定向、错误日志 |
| `demo/` | Vben 示例页,只在开发运营应用下作为「静态示例」挂出,**不是业务页** |

> 找不到某个页面时先按域猜目录,不要默认「所有业务页都在 `views/iot`」。平台与企业管理页(basic / devOperation / card / open / home / sys)的地图、运营端与企业端的区别、租户切换见 `platform-pages.md`。

### 个人中心的 MCP 凭证页

`views/thinglinks/profile/` 下的 `McpCredential.vue` + `McpCredentialModal.vue` + `mcpCredential.data.ts`(表单 schema、作用域选项),
接口 `api/basic/system/defMcpCredential.ts`(走 `ServicePrefixEnum.SYSTEM`:list / detail / scopes / create / update / updateStatus / remove),
样式 `design/profile/mcp-credential-modal.less`,文案在三语言 `thinglinks/profile.ts`。
个人中心是前端静态路由(`BeforeRoutes` 里的 `/profile/index`),不挂菜单;它的接口在网关 `thinglinks.ignore.anyone` 里**按方法逐条列出**(GET `list` / `detail` / `scopes`,POST 与 PUT 根路径,PUT `status`,DELETE 根路径;登录即可,服务端按当前用户校验归属)。名单没有用 `/**` 通配,给这个页面加接口时,要把新的「方法 + 路径」同步加进 `anyone`,否则会被网关默认拒绝。

这是 AI 客户端接入 ThingLinks MCP 服务的**唯一凭证来源**,页面行为有几条不能想当然:

- **列表不下发明文**,只给脱敏串;明文走单独的 `detail` 接口,由「查看」触发。
  所以凭证**不是只能看一次**,随时可以再查出来
- `detail` 同时返回拼好的 `clientConfig`(带 `mcpServers` 容器)与 `serverEntryConfig`
  (单条目),页面用 Tab 切换并提供复制。**地址由后端给,前端不要用当前域名拼**
- **作用域(`scope`)**:新建和编辑时可选「全部」或逐项勾选。「全部」提交 `'*'`,**不是**把当前所有码都勾上,这样以后新增的能力域会自动包含;逐项勾选提交逗号分隔的码。可选清单来自 `GET /system/defMcpCredential/scopes`,**不要在前端硬编码**;展示名优先取 i18n `thinglinks.profile.mcpCredential.scopeLabel.<code 驼峰>`,缺翻译时回落服务端的 `label`;列表里认不出的码原样显示。`scope` 为空按「全部」展示
- 编辑**只能改名称和作用域** —— 有效期签发后不可变;启停走 `updateStatus` 单独接口,与删除不同
- 新建后的展示与「查看」复用同一块面板,靠 `justCreated` 区分文案

> 模型侧怎么用这些凭证、连不上怎么查,见 [`thinglinks-ai`](../../thinglinks-ai/) skill 的
> `server/client-integration.md`。

## 构建脚本

```bash
pnpm dev                # 开发(按 .env,默认 DATASOURCE_COLUMN)
pnpm dev:column         # 仅商业版:COLUMN 租户(另有 dev:none / dev:datasource)
pnpm build:prod         # product:check 后生产构建(商业版另有 build:prod:none|column|datasource)
pnpm test:unit          # Jest 单测(tests/unit/**/*.spec.ts)
pnpm product:test       # 产品配置/通知/安全等 Node 回归(node --test)
pnpm product:check      # 清单、package、同步边界门禁
pnpm type:check         # vue-tsc;存量诊断很多,见下
pnpm lint:eslint        # 全量 ESLint --fix
```
多租户:`.env.*` 的 `VITE_GLOB_MULTI_TENANT_TYPE`(NONE / COLUMN / DATASOURCE_COLUMN),要和 Cloud 端配置一致。开源版 1.5 去掉了按租户模式区分的脚本,需要时用环境变量覆盖。所有直接 Vite 构建脚本都先执行 `product:check`；细节见 `product-build-security.md`。

- `pnpm type:check` **目前不是通过的门禁**:2026-12-19 在商业版跑出约 2,400 条存量 `error TS`(退出码 2;开源版 1.5.0 发行说明记录 2,393 条),其中一部分来自 `tests/unit` 缺 jest 类型。只要求不在自己改动的文件里新增诊断(按文件路径过滤输出),不要为了清零去大面积改存量代码。
- `pnpm test:unit` 2026-12-19 在商业版复跑:26 个测试文件、271 个用例全部通过(开源版多一个 `DictLabel.spec.ts`,共 27 个文件,发行说明记录 276 个用例)。
- 商业版的旧 Jenkins 流水线(`Jenkinsfile`)已删除,仓内没有 CI 配置;开源 monorepo 的 `.github/workflows/project-checks.yml` 只检查版本元数据,不跑 Web 构建和测试。提交前请在本地跑上面的脚本。

依赖统一由纳入 Git 的 `pnpm-lock.yaml` 固定；`package-lock.json` / `yarn.lock` 被忽略，不要混用包管理器。

## i18n(改文案三处)

`src/locales/lang/{zh-CN,en-US,ja}/<模块>/<文件>.ts`,按模块组织,嵌套 key。页面 `const { t } = useI18n(); t('iot.link.product.productName')`(`.` 连接路径)。**新增文案中/英/日三处都加**。

- 需要插值时优先 `t(key, { field })`。如果文案里留了给代码 `.replace()` 的占位符,代码里的写法必须和语言包完全一致(资产地图曾因代码替换 `{field}`、语言包写 `[field]` 而失效)。
- 后端下发的可扩展清单(作用域、通知变量等)用「i18n 优先、取不到回落服务端文案」的写法,不要因为缺翻译就不显示。

## 状态 / 字典

- Pinia:`useUserStore()`(用户、token、当前企业 `tenantId`、当前应用 `applicationId/applicationKey`)、`usePermissionStore()`(菜单与 `visibleResource`)、`useDictStore()`。
- 数据字典:`main.ts` 用 `dictStore.registerDictTypes([...Object.values(DictEnum)])` + `loadAllRegisteredDicts()` 启动时预拉 `DictEnum`(`enums/commonEnum.ts`)里的全部类型,新字典类型要先加进 `DictEnum`。页面用 `components/Dict` 的 `useDict()`(`getDictList` / `getDictLabel` / `initGetDictList`)或 `<DictLabel dictType=…>`;store 层 getter 是 `getDictItemList(type)` / `getDictItemOptionList(type, locale?, disableInvalid?)`(没有 `getDictByCode`)。退出登录时 `clearAllDicts()`。
- 缓存:`utils/cache`(local/session 包装)。

---

> 📌 核对基线：2026-12-19，商业版 `thinglinks-web-pro`(`feature/2026.12-feature-syncCode`，1.0.9)；开源版 `thinglinks/thinglinks-web`(`feature/202612_v1.5`)抽查。

# 产品配置、构建门禁与浏览器配置安全

## 配置边界

| 配置 | 权威入口 | 是否进入浏览器 |
| --- | --- | --- |
| 产品身份、Web 版本、发行与授权 | 根目录 `.thinglinks-product.env` | 公开子集会进入构建产物 |
| OAuth 公共客户端标识 | `THINGLINKS_WEB_CLIENT_ID` | 会，映射为 `VITE_GLOB_CLIENT_ID` |
| 前端 MQ 命名空间 | `THINGLINKS_MQ_NAMESPACE` | 会，通过 `__THINGLINKS_PRODUCT_INFO__` 暴露 |
| 环境地址、开关、公开浏览器参数 | `.env` / `.env.<mode>` 或部署环境 | `VITE_*` 都会进入客户端 |
| 私钥、服务端令牌、真正的客户端密钥 | 服务端配置或密钥管理系统 | **绝不能进入前端源码或 `VITE_*`** |

`.thinglinks-product.env` 纳入 Git，只保存允许公开的产品元数据。解析器(`build/productManifestCore.cjs`，两版同一份)使用固定的 17 个键白名单，每个键前必须紧邻一行中文注释，只允许空行、注释和 `KEY=VALUE`；不要新增 `SECRET_TOKEN` 一类自定义键。

页面需要产品名、版本或发行名时，从 `src/settings/productSetting.ts` 取(`productInfo` = `__THINGLINKS_PRODUCT_INFO__`，`getProductEditionName(locale)` 返回当前语言的发行名，参考首页 `PlatformTile.vue`)，不要在页面、语言包或构建代码里写死。`product:check` 会扫描 Git 跟踪和未忽略的未跟踪文件(同步保护路径和检查器自身除外)，出现 `商业版` / `开源版`、旧称 `社区版` / `旗舰版`、`thinglinks-xxx-pro`、`WebPro`、`xxx edition` 这类发行标识就中止；第三方的 Jessibuca-Pro 名称和 `public/resource/jessibuca-pro` 目录已单独豁免。

## 清单与受管字段

关键字段：

- `THINGLINKS_COMPONENT_VERSION` / `THINGLINKS_NPM_PACKAGE_NAME`：Web 版本和 NPM 包名；
- `THINGLINKS_EDITION_*` / `THINGLINKS_LICENSE_*`：发行展示与授权。`EDITION_CODE` 只允许 `community`(开源版沿用的编码值)/ `commercial`，`LICENSE_MODEL` 只允许 `open-source` / `commercial`，组合固定为开源版 `community` + `open-source`(展示名"开源版 / Open Source / オープンソース版")、商业版 `commercial` + `commercial`("商业版 / Commercial / 商用版")，展示名与编码不匹配直接报错；`THINGLINKS_LICENSE_FILE` 固定为 `LICENSE`；`package.json` 的 `license` 由授权模型派生(`Apache-2.0` / `SEE LICENSE IN LICENSE`)；
- `THINGLINKS_WEB_CLIENT_ID`：与 Cloud `def_client` 记录一致的浏览器公共客户端 ID；
- `THINGLINKS_MQ_NAMESPACE`：仍由清单校验并注入 `__THINGLINKS_PRODUCT_INFO__.mqNamespace`，但消息总线手工测试页移除后（`d9f3e3ec`）`src/` 已没有读取它的地方；改它不会改变任何页面行为，Cloud 侧命名空间以 Cloud 清单为准；
- `THINGLINKS_SYNC_PROTECTED_PATHS`：各发行版本自有、跨发行同步时双向排除的路径(逗号分隔的规范相对路径，不允许 glob、绝对路径、`..`、重复项，列出的路径必须真实存在)。清单和 `LICENSE` 必须列入；四个语言的 README、`licenses/README.md`、`NOTICE` 这几个授权说明文件**只要仓里存在就必须列入**。现状：商业版列了 `.thinglinks-product.env,LICENSE,licenses/README.md,README*.md(4),SUPPORT.md,NOTICE,CONTRIBUTING.md,.github/SECURITY.md`；开源版 Web 子目录没有 `NOTICE` / `licenses/README.md`(在 monorepo 根)，只列了清单、`LICENSE` 和四个 README。

`pnpm product:render` 只派生 `package.json` 的 `name`、`version`、`license`。Vite 构建通过 `build/productConfig.ts` 读取同一清单，生成 `__THINGLINKS_PRODUCT_INFO__` 和 `VITE_GLOB_CLIENT_ID`；不要手改这些派生值来绕过清单。

```bash
pnpm product:check
pnpm product:render
pnpm product:set-version <version>
pnpm product:test
```

- `product:set-version` 原子更新清单与 `package.json`，并完成一致性校验。
- `product:render` / `product:set-version` 使用 Git ref 写锁和原子替换，不要并发执行或删除活动进程持有的锁。
- `product:check` 校验清单、授权组合与授权一致性、`package.json` 的 name / version / license、同步保护路径、未跟踪文件和发行标识。它通过 `git ls-files --cached --others --exclude-standard` 枚举文件，**必须在 Git 工作区执行**，不支持无 `.git` 的源码归档。
- 所有直接 Vite 构建命令都必须在启动 Vite 前且仅串联一次 `pnpm product:check`；这里的“仅一次”指单条构建脚本内部，完整验证仍可在构建前独立执行门禁。不要新增绕过门禁的构建脚本。
- `pnpm-lock.yaml` 纳入 Git，依赖安装统一用 pnpm；不要提交被忽略的 `package-lock.json` / `yarn.lock`。

跨发行同步时，源仓和目标仓清单中的保护路径都不参与同步：不覆盖目标仓的同名文件，也不把源仓的这些文件带进目标仓。同步共享代码后，在目标仓依次执行 `product:render`、`product:check`、`product:test` 和生产构建。

授权一致性(`assertProductLicenseConsistency`)：

- 开源授权模型：`LICENSE` 去掉 BOM、统一换行后的 SHA-256 必须等于未经修改的 Apache License 2.0 原文；README×4、`licenses/README.md`、`NOTICE`、`public/licenses/NOTICE.txt` 里出现商业版许可名称(`thinglinks 商业版许可协议` / `thinglinks Commercial License` 等)或已停用名称时中止；
- 商业授权模型：`LICENSE` 首行必须是 `thinglinks 商业版许可协议`；四个 README 和 `licenses/README.md`(存在时)必须引用商业版许可名称；上述文件出现已停用的名称(`thinglinks 开源许可协议` 一类)或 `LICENSE-COMMERCIAL` 时中止；
- 报「授权说明文件未引用本发行版本的许可」时，多半是同步把另一版的 README 覆盖过来了，恢复本仓自己的文件，不要改检查器。

构建产物里的许可文件：`build/productConfig.ts#productLicenseAsset` 把本版 `LICENSE` 输出为 `dist/licenses/LICENSE`；`public/licenses/`(两版相同)原样拷贝；开源版另有 `build/dependencyNotices.ts`，输出 `licenses/BUNDLED-DEPENDENCIES.txt`(随包依赖清单与许可原文)。商业版没有这个插件，但共用的 `public/licenses/NOTICE.txt` 写着依赖清单在 `BUNDLED-DEPENDENCIES.txt`，两者目前不一致。

## `VITE_*` 不是密钥存储

Vite 会把客户端可见变量写进静态资源，变量名含 `SECRET` 也不会变成秘密。现有 `VITE_GLOB_CLIENT_SECRET` 是浏览器 OAuth 兼容参数，能够被用户读取，**不得替换成真正的机密凭据**。

Google Maps 示例使用 `VITE_GOOGLE_MAPS_API_KEY`：

- 跟踪的 `.env` 默认留空；本地使用忽略的 `.env.local`，部署时由环境注入。不要把 `AIza...` 值写进组件或提交记录；
- 浏览器必须拿到该 Key，因此还要在供应商侧限制允许的域名和 API；
- 缺少 Key 时不加载脚本，页面显示三语言 `missingApiKey` 提示；
- 脚本加载失败或 `window.google.maps` 不可用时显示三语言 `loadFailed`，不能留下空白画布；
- URL 参数用 `encodeURIComponent`，不要打印完整脚本 URL。

## 第三方脚本

两版 `index.html` 现在只有本地脚本：`window._CONFIG` 占位、同源的 `/jessibuca/jessibuca.js`、暗色主题初始化和入口 `/src/main.ts`。原来写在 `index.html` 末尾的百度统计(`hm.baidu.com/hm.js`)已移除(商业版 `9fb1052b`，开源版 `aa570ed9`)，部署后的访问记录不再上报到外部账号。不要再往 `index.html` 或入口加第三方统计、埋点脚本；地图这类第三方 SDK 只在用到的页面按需加载，Key 走 `VITE_*` 或租户字典，并在供应商侧限制域名。示例页 Google 地图在 `src/views/demo/charts/map/Google.vue`。

## 扫描与日志边界

`pnpm product:test` 包含 `tests/source-secrets.test.mjs`，扫描自有 `src`、`build`、`public`、`scripts` 及根工程配置中的高可信 Google/AWS/GitHub Key 和私钥；第三方大体积资源目录明确排除。扫描通过 Git 纳入已跟踪和未忽略的未跟踪文件，因此完整 `product:test` 必须在 Git 工作区执行，被忽略的 `.env.local` 不在覆盖范围。它只是高可信模式门禁，**不能替代完整的历史/制品密钥扫描**；`product:check` 和生产构建也不能代替它。

构建配置日志只输出：

- 产品组件编码、公开版本、发行编码；
- 命令行覆盖项的键名和数量。

不要输出环境变量值、完整配置对象、Authorization 头或带 Key 的 URL。

推荐提交前顺序：

```bash
pnpm product:test
pnpm product:check
pnpm type:check            # 存量诊断很多，只看自己改动的文件
pnpm exec eslint --fix <changed-files>
pnpm exec eslint <changed-files>
pnpm build:prod
git diff --check
```

---

> 📌 核对基线：2026-12-19，商业版 `thinglinks-web-pro`(`feature/2026.12-feature-syncCode`，1.0.9)；开源版 `thinglinks/thinglinks-web`(`feature/202612_v1.5`)抽查(两版共用 `build/productManifestCore.cjs` 与 `scripts/product-config.mjs`)。

# 产品清单、构建门禁与浏览器配置安全

> 官网:[前端工程](https://thinglinks.mqttsnet.com/develop/frontend/overview.md)、[代码检查与测试](https://thinglinks.mqttsnet.com/develop/frontend/quality.md)、[品牌与主题](https://thinglinks.mqttsnet.com/develop/frontend/branding.md)。本篇只写官网没有的代码细节。

## 产品清单 `.thinglinks-product.env`

- 解析器 `build/productManifestCore.cjs`(两版同一份):固定 17 个键白名单,每个键前紧邻一行中文注释,只允许空行、注释、`KEY=VALUE`。不能加自定义键;内容会进浏览器,不放密钥。
- 版本、包名、授权、`THINGLINKS_WEB_CLIENT_ID`(→ `VITE_GLOB_CLIENT_ID`,须与 Cloud `def_client` 一致)都从清单派生,不要手改派生值。页面要用产品名 / 版本 / 发行名读 `settings/productSetting.ts`。
- `THINGLINKS_MQ_NAMESPACE` 仍校验并注入 `__THINGLINKS_PRODUCT_INFO__`,但 `src/` 已没有读取方,改它不改变页面行为。
- `THINGLINKS_EDITION_CODE` 只能 `community`(开源版)/ `commercial`,与 `THINGLINKS_LICENSE_MODEL`(`open-source` / `commercial`)固定配对,展示名不匹配直接报错;`THINGLINKS_LICENSE_FILE` 固定 `LICENSE`。

```bash
pnpm product:render                 # 只派生 package.json 的 name / version / license
pnpm product:set-version <version>  # 原子更新清单与 package.json 并校验
```

两个写命令用 Git ref 写锁,不要并发,不要删活动进程的锁。新构建脚本必须在 Vite 前串联一次 `pnpm product:check`。

## 同步保护与授权一致性

- `THINGLINKS_SYNC_PROTECTED_PATHS`:跨发行同步双向排除的路径(逗号分隔规范相对路径,无 glob / 绝对路径 / `..` / 重复,且必须存在)。清单和 `LICENSE` 必须列;四语 README、`licenses/README.md`、`NOTICE` 只要存在就必须列。同步后在目标仓依次跑 `product:render`、`product:check`、`product:test`、生产构建。
- 开源授权:`LICENSE`(去 BOM、统一换行)的 SHA-256 必须等于 Apache 2.0 原文;README、`licenses/README.md`、`NOTICE`、`public/licenses/NOTICE.txt` 不得出现商业版许可名称或停用名称。
- 商业授权:`LICENSE` 首行必须是 `thinglinks 商业版许可协议`;四个 README 和 `licenses/README.md` 必须引用该名称;不得出现停用名称或 `LICENSE-COMMERCIAL`。
- 报「授权说明文件未引用本发行版本的许可」多半是同步带来了另一版 README:恢复本仓文件,不要改检查器。
- 发行标识扫描范围是 Git 跟踪 + 未忽略的未跟踪文件(保护路径和检查器除外):`商业版 / 开源版 / 社区版 / 旗舰版`、`thinglinks-xxx-pro`、`WebPro`、`xxx edition`;Jessibuca-Pro 名称与 `public/resource/jessibuca-pro` 已豁免。

产物许可:`productLicenseAsset` 输出 `dist/licenses/LICENSE`。**已知不一致**:商业版不生成 `BUNDLED-DEPENDENCIES.txt`,但共用的 `public/licenses/NOTICE.txt` 写着依赖清单在那里。

## 浏览器配置安全

- `VITE_*` 全部进静态资源。`VITE_GLOB_CLIENT_SECRET` 是浏览器 OAuth 兼容参数,不得换成真正的机密。
- Google Maps 示例只读 `VITE_GOOGLE_MAPS_API_KEY`:跟踪的 `.env` 留空,本地放 `.env.local`,供应商侧限域名和 API;缺 Key 不加载脚本并提示 `missingApiKey`,加载失败提示 `loadFailed`;URL 参数 `encodeURIComponent`,不打印完整脚本 URL。
- `index.html` 只有本地脚本(百度统计已移除:商业版 `9fb1052b`、开源版 `aa570ed9`)。不要再加第三方统计、埋点。
- `tests/source-secrets.test.mjs`(`product:test` 内)只扫高可信的 Google / AWS / GitHub Key 和私钥,不含被忽略的 `.env.local`,不能代替历史和制品扫描;它和 `product:check` 都要在 Git 工作区执行。
- 构建日志只输出组件编码、版本、发行编码、覆盖项键名和数量;不要打印环境变量值、完整配置、Authorization 或带 Key 的 URL。

> 📌 **最后核对**:2026-12-19 代码核对(商业版 `feature/2026.12-feature-syncCode`、开源版 `feature/202612_v1.5` 抽查),2026-12-22 官网比对。

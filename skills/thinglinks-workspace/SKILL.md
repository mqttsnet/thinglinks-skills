---
name: thinglinks-workspace
description: >
  Use when you need to locate the right ThingLinks repository, project directory, or
  file-placement rule across the two product lines: the Open Source monorepo (thinglinks —
  contains thinglinks-cloud / thinglinks-web / thinglinks-web-visualize / thinglinks-job /
  bifromq-plugin, and since 1.5.0 the thinglinks-util source) and the standalone Commercial repos
  (thinglinks-cloud-pro-datasource-column, thinglinks-web-pro, bifromq-plugin-pro,
  thinglinks-web-pro-visualize, thinglinks-job-pro, thinglinks-util-pro), plus the workspace repos
  that sit on neither line (mobile, scada, C SDK, edge, docs site). Covers repo-to-repo mapping,
  **what converged in Open Source 1.5.0 and what still differs** (version numbering, licensing,
  repo shape, fixes not yet synced such as internal service signing), governance-file placement,
  the `.thinglinks-product.env` product manifest as the single source of version truth and the
  six-component `bump-version.sh` orchestrator, the changelogs/ per-release layout, Nacos config
  template placeholder rules, and which local values must never be committed. Also carries the
  cross-project security baseline (hard requirements checklist).
  Trigger whenever the user mentions 开源版/商业版 (formerly 社区版/旗舰版) repo layout, 版本号/升版本, CHANGELOG,
  产品清单/.thinglinks-product.env, 安全基线/安全红线/安全自检, or asks where a project /
  module / config template lives, or which edition a repo belongs to.
---

# ThingLinks Workspace(双产品线仓库结构)

同一工作区下平级存放。**开源版 = 一个 monorepo;商业版 = 按工程拆分的独立仓**,子项目目录树大体同构(模块同名同层级)。
只有这两个发行版本:开源版(`community` / `open-source`)与商业版(`commercial` / `commercial`)。旧称"社区版""旗舰版"分别对应开源版、商业版;`enterprise` 编码和 `dual-license` 授权模型已停用,产品配置脚本会直接拒绝。2026-12 授权规范化之前的检出里,清单可能还是 `enterprise` / 旗舰版,按商业版理解即可。
开源版 1.5.0 起两条线的**代码基本同源**(见 §2),差异主要在版本号、授权和仓库形态;**动手前仍要先确认自己在哪条线、哪个版本上**——开源版 1.4.x 与 1.5.0 差别很大。

## 1. 仓库映射

**六个组件两条线一一对应**,商业版每个组件都是独立仓,不存在"开源版特有组件"。

| 工程 | 开源版(monorepo `thinglinks/` 内) | 商业版(独立仓) |
| --- | --- | --- |
| IoT 微服务后端 | `thinglinks-cloud/` | `thinglinks-cloud-pro-datasource-column` |
| 管理控制台(Vue3) | `thinglinks-web/` | `thinglinks-web-pro` |
| BifroMQ Broker 插件 | `bifromq-plugin/` | `bifromq-plugin-pro` |
| 可视化大屏 | `thinglinks-web-visualize/` | `thinglinks-web-pro-visualize` |
| 任务调度(XXL-Job 调度中心) | `thinglinks-job/` | `thinglinks-job-pro` |
| 基础框架(Maven 库,`com.mqttsnet.basic`) | `thinglinks-util/`(**1.5.0 起**源码进 monorepo;1.4.x 不含源码,按依赖消费) | `thinglinks-util-pro`(独立发版) |

> **任务调度没有独立 skill**:调度中心虽是独立工程,但它是 cloud 的一员,执行器
> (`base-executor` / `iot-executor`)本来就在 cloud 仓里。开发与排查见
> [`thinglinks-cloud` / job-scheduling](../thinglinks-cloud/references/system/job-scheduling.md)。

### 不在双线映射内的仓

工作区里还可能平级放着这些(不一定都在同一份检出里),**它们不参与六组件版本编排,也没有开源版/商业版对偶**:

| 仓 | 是什么 |
| --- | --- |
| `thinglinks-docs` | 官方文档站源码(Rspress 2,私有仓,`main` 分支,线上地址 `thinglinks.mqttsnet.com`;中文正文在 `docs/zh`,`/en/` 部分翻译),开源版与商业版共用一套正文、商业版差异用标签标出,建设中。它是面向用户的说明,不是核对依据:与组件仓代码不一致时以代码为准 |
| `thinglinks-mobile` | UniApp 移动端 |
| `thinglinks-scada-pro` | SCADA 组态(FUXA 派生,NodeJS + Angular) |
| `thinglinks-web-pro-vben` | Vben 5.x 新控制台原型,与在用的 `thinglinks-web-pro` 并存 |
| `thinglinks_sdk` / `thinglinks-mqtt-c` | 设备侧 C SDK / MQTT C 客户端库 |
| `thinglinks-edge` | 独立 Edge 产品：Node-RED 受管实例、协议模板、设备点位、Cloud 上下行及维护；使用 [`thinglinks-edge`](../thinglinks-edge/SKILL.md) |
| `thinglinks-edge-docs` | 历史独立文档仓；状态单独核对，不据此判定当前 Edge 产品已弃用；当前产品文档从 Edge 仓 `docs/README.md` 进入 |

Edge 已有专属 skill，其余上述工程按各仓 README 与代码行事，不套用 cloud/web 约定。Edge 的 `apps/web-console` 是本仓控制台，不是 `thinglinks-web-pro`；Edge/Node-RED 制品版本也不参与六组件版本编排。

## 2. 两条线现在的异同(动手前先确认)

**判定在哪条线:组件根 `.thinglinks-product.env` 的 `THINGLINKS_EDITION_CODE`(`community` / `commercial`)。**
**判定哪个版本:同一文件的 `THINGLINKS_COMPONENT_VERSION`。** 两条线各自编号,开源版 1.5.0 与商业版 1.0.9 是同一代代码,数字不可比较。

开源版 1.4.x 时两边在服务间调用、JDK、util 版本上都已分叉;**开源版 1.5.0 把商业版 1.0.9 的能力整体同步了过来**,
实测两边 cloud 源码几乎一致。现在的对照:

| | 开源版 1.4.x(已发布 `main`) | 开源版 1.5.0 | 商业版 1.0.9 |
| --- | --- | --- | --- |
| 组件 | 五个,util 不含源码 | 六个,含 `thinglinks-util/` 源码 | 六个独立仓 |
| cloud 一级模块 | 20 个 | 21 个(含 `thinglinks-ai`) | 21 个 |
| 服务间调用 | `@FeignClient` | Spring HTTP Interface(`@HttpExchange` + `@ImportHttpServices` + `@HttpServiceFallback`) | 同左 |
| util 依赖 | 1.0.8.x(cloud 1.0.8.3、bifromq 1.0.8.1) | 1.5.0(随组件同版) | 1.0.9(`thinglinks-util-pro`) |
| 后端 JDK | 17 | 25(`maven.compiler.release=25`;BifroMQ 插件另有 pom enforcer,低于即构建失败) | 25 |
| Nacos dataId | 28 | 29(多 `thinglinks-ai-server.yml`) | 29 |
| 授权 | Apache 2.0 | Apache 2.0 | 《thinglinks 商业版许可协议》 |

**仍有差异、要逐项核对的**(同步是批量进行的,两边总有一段时间不一致):

- 服务间签名(网关与服务间调用写 `X-Thinglinks-Internal-Auth`,服务拒绝无签名请求):商业版 2026-12-17 已合入,开源版 1.5.0 发布候选尚未合入(移植在 `fix/security-sync-from-pro`)。见 [`thinglinks-cloud` / service-rpc](../thinglinks-cloud/references/system/service-rpc.md)。
- Groovy 脚本编译期安全检查(按全限定名拦截危险类型、脚本可用类型改为白名单、绑定不再注入 `applicationContext`):商业版 util 2026-12-17 已合入,开源版 util 1.5.0 尚未合入(移植在 `fix/security-sync-from-pro`)。见 [`thinglinks-util` / groovy-engine](../thinglinks-util/references/groovy-engine.md)。
- BifroMQ 认证插件的日志依赖(排除 util 带来的 Spring Boot 日志装配):开源版 1.5.0 已改,商业版尚未同步。见 [`bifromq-plugin`](../bifromq-plugin/SKILL.md)。
- 其余以代码为准:比较同名文件,或看两边 `git log` 的最近同步提交。不要凭版本号推断某个修复在不在。

### 已提交、尚未合入开发分支的修复(2026-12-20 快照)

开发分支是商业版各仓 `feature/2026.12-feature-syncCode`、开源版 `feature/202612_v1.5`、Edge `dev`。下面这些分支已提交但还没合入,
回答"现在是什么行为"时以开发分支为准,并说明这些修复在路上;合入后这张表应删掉对应行。

| 仓 | 分支 | 内容 |
| --- | --- | --- |
| 商业版 cloud | `hotfix/2026.12-gateway-tenant-init` | `sa-token.is-read-cookie=false`(同域多前端共用 Cookie 导致网关 400);服务发现路由排除 Dubbo 接口级注册;新租户建表脚本同步 1.0.9 视频表 |
| 商业版 cloud | `hotfix/2026.12-deploy-templates` | docker-compose 从部署环境读 `NACOS_IP` 等与中间件凭据(必填);镜像补 curl、健康检查带认证;Kafka 模板默认单节点;文件存储默认 LOCAL(`THINGLINKS_FILE_STORAGE_PATH`) |
| 商业版 cloud | `hotfix/2026.12-gateway-actuator-auth` | 网关与开放平台网关自身的 `/actuator/**` 要求 Basic 认证(`ActuatorAuthFilter`,账号未配时全部拒绝);关闭 shutdown 端点;监控中心配 `ACTUATOR_USERNAME` / `ACTUATOR_PASSWORD` |
| 商业版 job | `hotfix/2026.12-job-registry-index` | 执行器注册表 `i_g_k_v` 改唯一索引 |
| bifromq 两版 | `hotfix/2026.12-bifromq-auth-disted` / `fix/bifromq-auth-disted` | 拒绝 MQTT 5 增强认证;DISTED 按消息逐条上报 |
| 开源版 | `fix/security-sync-from-pro` | 移植服务间签名与 Groovy 类型白名单 |
| 开源版 | `fix/gateway-hotfix-from-pro` | 移植上面三个商业版 cloud hotfix 中适用于开源版的部分:两个网关的 actuator 认证与关闭 shutdown、排除 Dubbo 接口级路由、不读 Cookie 令牌、镜像补 curl、compose 必填 `NACOS_IP` / `NACOS_DISCOVERY_IP` / `JOBS_IP`、Kafka 单节点、文件存储默认 LOCAL |
| cloud 两版 | `hotfix/2026.12-cloud-security-batch` / `fix/cloud-security-batch` | 下线规则插件安全扫描(原实现可命令注入);`/datas` 只接受上报设备自身及其子设备的条目;`getKeys` 校验 ISV 归属、不再返回平台私钥 |
| cloud 两版 | `hotfix/2026.12-cloud-ownership-audit` / `fix/cloud-ownership-audit`(叠在上一行之上) | ISV 自助修改、提交审核与运营端改删校验归属;`topo/{add,update,delete,query}` 与 OTA 上行只认上报设备自身及其子设备;数据脚本调整「应用申请」页的接口登记;开源版同分支还含 web「设置秘钥」弹窗改动。部署顺序:sop-admin 先于数据脚本,mqs 不晚于 link |
| 商业版 web | `hotfix/2026.12-sop-isv-keys-ui` | 「设置秘钥」弹窗不再展示平台私钥输入框 |
| cloud + util 两版 | `hotfix/2026.12-rule-trigger-ttl`(商业版两仓同名,要一起发) / `fix/rule-trigger-ttl` | 联动触发索引桶命中时不再续期,新规则对持续上报的设备也能生效;util `incr` 不再每次重设 TTL,冷却与防抖窗口按时结束。开源版已发布的 1.4.0 也有此缺陷,该分支只基于 1.5.0 |
| cloud 两版 | `hotfix/2026.12-command-response-attribution` / `fix/command-response-attribution` | 网关替子设备发的命令回执记到子设备名下(只认挂在该网关下、同租户的子设备) |
| Edge | `fix/cloud-command-reject-trace` | 入库前被拒绝的云端命令写 `command-rejected` 审计并回失败回执 |

Edge 接受并回带 `commandIdentification` 的修复(PR #19)已合入 Edge `dev`,尚未进 `main` 和发行镜像。

cloud 21 个一级模块:ai / public / mqs / rule / broker / link / gateway / oauth / system / base /
tds / video / card / openapi / sdk / generator / view / support / mobile / sop-admin /
dependencies-parent(开源版 1.4.x 没有 ai)。

> `sop-gateway` **不是一级模块**,它是 `thinglinks-gateway` 下的子模块
> `thinglinks-sop-gateway-server`(Gitee SOP 开放平台网关)。Nacos 里
> `thinglinks-sop-gateway-server.yml` 与 `thinglinks-sop-admin-server.yml` 两个 dataId 都是有效的,
> 对应两个不同的应用。

服务间调用的写法见 [`thinglinks-cloud` / service-rpc](../thinglinks-cloud/references/system/service-rpc.md)。
往开源版 1.4.x 维护分支回移代码时要改回 `@FeignClient`,否则编译不过,或编译过了启动时找不到 bean。

## 3. 治理文件存放规则

- **授权文件:每个仓库只有一个 `LICENSE`,只放一份协议。** 开源版是未经修改的 Apache License 2.0 原文,不附加任何条款(品牌规则写在 `TRADEMARKS.md`,署名靠 `NOTICE`);商业版是《thinglinks 商业版许可协议》。`LICENSE-COMMERCIAL` 已废止,不要再创建。thinglinks-job 与 util 内的 `thinglinks-xxl-job-core` 源自 XXL-JOB,两个版本都保持 GPL v3,不附加任何条款。
- **monorepo:** 根目录放 `LICENSE`、`NOTICE`、`TRADEMARKS.md`、`licenses/`(`README.md` 组件许可清单与上游 license 文本)以及 CONTRIBUTING / CODE_OF_CONDUCT / SUPPORT / `.github/` / `.editorconfig` / `.gitattributes`。会单独分发的子项目(util、web、web-visualize、bifromq-plugin)另带同一份 Apache 2.0 `LICENSE`;thinglinks-job 带 GPL v3 `LICENSE` 与 `NOTICE`;Cloud 直接引用根目录 `../LICENSE`。
- **商业版各仓**是独立仓,授权文件布局一致:`LICENSE`(《thinglinks 商业版许可协议》,5 个仓库内容相同;Job 为 GPL v3)、`NOTICE`、`licenses/README.md`(固定五节:本仓库代码 / 随源码分发的第三方组件 / 运行环境中间件 / 随服务包分发的驱动与客户端 / 依赖库)、`licenses/*.txt`、`SUPPORT.md`、`CONTRIBUTING.md`、`.github/SECURITY.md`,前端另有 `public/licenses/`;以上都列入同步保护路径。商业版协议只约束"专有部分"(未在开源版公开的代码),与开源版相同的代码仍适用 Apache 2.0。各组件《产品配置快捷操作》的"授权文件位置"一节说明每个文件改哪里。价格、服务时效不写进任何授权或治理文件,只在官网和合作协议中体现。
- **源码文件头:** BifroMQ 插件两版的 Java 源文件头都是 `Copyright 2019-present MqttsNet` + Apache License 2.0(2026-12 替换掉了插件模板生成的 "The BifroMQ Authors" 头);新文件照此写,不要复制模板头。其他组件的文件头以各仓现有写法为准。
- 子项目保留自己的多语言 README(`README.md` / `.zh-CN` / `.ja` / `.ko`)。发行版本名称(开源版 / 商业版)只写在 README、`LICENSE` 和产品清单这类受保护文件里;共享源码和共享文档保持中性;Util、Job、BifroMQ 插件和 Web 的产品配置检查会扫描并拒绝散落的版本名称。
- **跨版本同步:** 两边清单中 `THINGLINKS_SYNC_PROTECTED_PATHS` 列出的路径双向排除(不覆盖目标仓的同名文件,也不带入源仓的这些文件)。同步后在目标仓执行 `render` / `product:render`、`check` / `product:check` 和测试:render 会按目标仓授权模型改回 POM 许可块,check 校验 `LICENSE` 与授权模型一致(开源版须为 Apache 2.0 原文,商业版首行为商业版许可标题且 README 引用该许可),并拒绝另一版本的授权名称。

## 4. 版本线与产品清单

**下述双产品线组件的版本号以根目录 `.thinglinks-product.env` 为准**,不是 pom 的 `<revision>`、
不是 package.json、更不是检出目录名。那些都是从清单派生出来的产物。
Edge 等上节独立产品使用自己的发布清单、package.json、镜像与组件版本约定，不套用本节六组件升版流程。

| 线 | 当前形态 | 怎么改 |
| --- | --- | --- |
| 开源版 | 1.5.0 起六组件统一版本(util 也是 1.5.0,cloud / job / bifromq 的 `THINGLINKS_UTIL_VERSION` 跟着走);已发布 `main` 仍是 1.4.0 五组件 | monorepo 根 `scripts/bump-version.sh <ver>` |
| 商业版 | 各仓独立(当前 cloud / util / web / web-visualize / job / bifromq 均为 1.0.9) | 各仓产品配置工具,见下 |
| 商业版 util | 独立发版周期 | `thinglinks-util-pro` 发布后,再改各消费方清单的 `THINGLINKS_UTIL_VERSION`,**不随组件版本走** |

### `bump-version.sh` 是编排器,不是批量替换

开源版根脚本是**六组件版本升级编排器**(cloud / job / bifromq-plugin / web / web-visualize / util),
另外同步 cloud / job / bifromq 三处 util 依赖:读各组件 `.thinglinks-product.env`,再逐个委派给
该组件自己的产品配置工具(cloud `set-component-version`;job / bifromq / util 的 `product-config.sh set-version`;
web / web-visualize 的 `product-config.mjs set-version`;三处 util 依赖用 `set-util-version`),
**任一步失败就回滚已改的那几个**。`bump-version.sh check` 只读校验、不写;回归用例在 `scripts/tests/bump-version-test.sh`。

商业版没有总编排器:cloud-pro 的 `scripts/bump-version.sh` 只是转调本仓 `product-config.sh set-component-version`;
其余各仓直接用自己的工具(util / job / bifromq `product-config.sh set-version`,web / web-visualize
`node scripts/product-config.mjs set-version`)。改 util 依赖用各消费仓的 `set-util-version`。

**不要手改 pom `<revision>` / package.json version**,那会让清单与派生产物对不上,
`product-config.sh check` 与前端 `pnpm product:check` 会拦下来。

### util 版本要先说清是哪个组件

`THINGLINKS_UTIL_VERSION` 是每个消费组件各自声明的。开源版 1.5.0 三个消费方都是 `1.5.0`;
开源版 1.4.0 是 cloud `1.0.8.3`、bifromq-plugin `1.0.8.1`;商业版都是 `1.0.9`。
回答"用的哪个 util 版本"必须先说清是哪个版本线、哪个组件。

## 5. 变更日志规则

- 根 `CHANGELOG.md` 只做**索引**(版本表:Version / Date / Highlights 链接行)。
- 每个版本一个文件:`changelogs/v{X.Y.Z}.md`,Keep a Changelog 风格(`# X.Y.Z (YYYY-MM-DD)` + Added/Changed/Fixed/Removed),英文。
- **子项目不放独立 CHANGELOG**,统一归口仓库根;发新版 = 新增一个 `changelogs/vX.Y.Z.md` + 索引表加一行。

## 6. 配置与凭证规则

- Nacos 配置模板在 cloud 仓的 `docs/config/nacos/DEFAULT_GROUP/`(开源版 1.5.0 与商业版都是 29 个 dataId,含 `thinglinks-ai-server.yml`;开源版 1.4.x 是 28 个)。
- 模板内**一律中性占位符**:主机 `127.0.0.1`、口令 `your-mysql-password` / `your-redis-password` / `your-aliyun-access-key-id` / `your-dingtalk-webhook-token` 等;真实 IP、真实口令及其"打乱变体"都不允许入库。
- 需要部署方自备的密钥只在模板里留占位或环境变量引用,不要为了"先跑起来"把示例值改成一个固定串提交:商业版服务间签名的 `THINGLINKS_INTERNAL_AUTH_SECRET` 缺失、短于 32 字符或仍是示例占位值时服务拒绝启动;执行器的 `XXL_JOB_ACCESS_TOKEN` 为空时拒绝启动,且必须与调度中心一致。
- **本地环境值不要提交**:cloud 的 `src/main/filters/config-dev.properties`、web / web-visualize 的 `.env.development` 是以本地默认值(`127.0.0.1`、Nacos 默认账号)入库的模板,改成自己环境的地址和口令后不要 stage;开源版 cloud 的 `docker/.env` 被忽略,只提交 `.env.example`。
- web lockfile:`pnpm-lock.yaml` 入库(两条线都是),`package-lock.json` / `yarn.lock` 被忽略,依赖一律用 pnpm 安装。

## 7. 提交风格

`type(scope): 中文描述`(feat/fix/refactor/docs/build/chore/perf),正文可选短列表;目录移动/类改名用 `git mv` 独立成笔,保证 git 历史记录为 rename。

## References Index

| File | Content | When to read |
| --- | --- | --- |
| [references/security-baseline.md](references/security-baseline.md) | 安全硬性指标 7 组红线:凭证密钥 / 多租户隔离 / 鉴权越权 / 注入校验 / 传输存储加密 / 日志泄露 / 运维面加固 | 写码、评审、发版前自检;任何涉及凭证/租户/鉴权/对外端点的改动 |

---

> 📌 **最后核对**:2026-12-19,对照开源版 thinglinks monorepo(`feature/202612_v1.5`,1.5.0 发布候选;`main` 为 1.4.0)
> 与商业版各仓 `feature/2026.12-feature-syncCode`(1.0.9)。§3 授权与命名按 2026-12 授权规范化方案。
> 模块清单、脚本子命令与版本取值以各仓当前代码和 `.thinglinks-product.env` 为准。
> `thinglinks-docs` 一行 2026-12-20 按文档仓 `main`(`b1b9268`)的 README 与目录更新。

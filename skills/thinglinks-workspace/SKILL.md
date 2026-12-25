---
name: thinglinks-workspace
description: >
  Use to find the right ThingLinks repository, directory or edition: the Open Source monorepo
  (thinglinks) versus the standalone Commercial repos (thinglinks-*-pro), plus
  workspace repos outside both lines (mobile, scada, C SDK, edge, docs site). Covers repo mapping,
  what still differs between Open Source 1.5.0 and Commercial 1.0.9, how to check whether a fix is merged,
  version numbers (.thinglinks-product.env, bump-version.sh), changelog and licence file placement,
  Nacos template placeholders, values that must never be committed, and the security baseline.
  Trigger on 开源版/商业版 (旧称社区版/旗舰版) 仓库结构, 哪个仓/放哪里, 版本号/升版本, CHANGELOG, 产品清单,
  两版差异, 某个修复合入了没有, 安全基线/安全自检.
---

# ThingLinks Workspace(双产品线仓库结构)

**开源版 = 一个 monorepo;商业版 = 按工程拆分的独立仓**,目录树同构。动手前先确认自己在哪条线、哪个版本。

> 官网已讲清的不在这里重复,直接读(地址加 `.md` 就是 Markdown,总目录 <https://thinglinks.mqttsnet.com/llms.txt>):
> [工程结构与模块划分](https://thinglinks.mqttsnet.com/develop/architecture/project-structure.md) ·
> [编译、版本号与发布](https://thinglinks.mqttsnet.com/develop/engineering/release.md) ·
> [同步官方版本](https://thinglinks.mqttsnet.com/develop/engineering/upgrade.md) ·
> [两版授权与服务对比](https://thinglinks.mqttsnet.com/guide/editions.md)。
> 与代码不一致时以当前代码为准。

## 1. 仓库映射

| 工程 | 开源版(monorepo `thinglinks/` 内) | 商业版(独立仓) | skill |
| --- | --- | --- | --- |
| 微服务后端 | `thinglinks-cloud/` | `thinglinks-cloud-pro-datasource-column` | [`thinglinks-cloud`](../thinglinks-cloud/SKILL.md) |
| 管理控制台 | `thinglinks-web/` | `thinglinks-web-pro` | [`thinglinks-web`](../thinglinks-web/SKILL.md) |
| BifroMQ 插件 | `bifromq-plugin/`(与 `thinglinks-cloud/` 并列) | `thinglinks-cloud-pro-datasource-column` 仓内的 `bifromq-plugin/`;原来的独立仓 `bifromq-plugin-pro` 不再提交 | [`bifromq-plugin`](../bifromq-plugin/SKILL.md) |
| 可视化大屏 | `thinglinks-web-visualize/` | `thinglinks-web-pro-visualize` | — |
| 调度中心(XXL-Job) | `thinglinks-job/` | `thinglinks-job-pro` | cloud 的 [job-scheduling](../thinglinks-cloud/references/system/job-scheduling.md) |
| 基础框架 | `thinglinks-util/`(1.5.0 起含源码) | `thinglinks-util-pro` | [`thinglinks-util`](../thinglinks-util/SKILL.md) |

不属于两条产品线、不参与六组件版本编排的仓(不一定都检出):

| 仓 | 是什么 |
| --- | --- |
| `thinglinks-edge` | 独立边缘产品,有自己的版本与发布流程,用 [`thinglinks-edge`](../thinglinks-edge/SKILL.md);它的 `apps/web-console` 不是 `thinglinks-web-pro` |
| `thinglinks-docs` | 官网文档源码(私有仓),线上 `thinglinks.mqttsnet.com`,两版共用正文、差异用标签标出 |
| `thinglinks-mobile` / `thinglinks-scada-pro` | UniApp 移动端 / SCADA 组态(FUXA 派生) |
| `thinglinks-web-pro-vben` | Vben 5 新控制台原型,与在用的 `thinglinks-web-pro` 并存 |
| `thinglinks_sdk` / `thinglinks-mqtt-c` | 设备侧 C SDK / MQTT C 客户端 |
| `thinglinks-edge-docs` | 历史文档仓;Edge 当前文档在 Edge 仓 `docs/README.md` |

除 Edge 外,这些仓按各自 README 与代码行事,不套用 cloud / web 约定。

## 2. 判断版本线与差异

- **哪条线**:组件根 `.thinglinks-product.env` 的 `THINGLINKS_EDITION_CODE`(`community` / `commercial`)。旧编码 `enterprise`(旗舰版)按商业版理解。
- **哪个版本**:同一文件的 `THINGLINKS_COMPONENT_VERSION`,不看 pom、package.json 或目录名。两条线各自编号,**开源版 1.5.0 与商业版 1.0.9 是同一代架构**,数字不能比大小。

| | 开源版 1.4.x(已发布 `main`) | 开源版 1.5.0(RC) / 商业版 1.0.9 |
| --- | --- | --- |
| cloud 一级模块 | 20 个 | 21 个,多 `thinglinks-ai` |
| 服务间调用 | `@FeignClient` | Spring HTTP Interface(见 [service-rpc](../thinglinks-cloud/references/system/service-rpc.md));往 1.4.x 回移代码要改回 Feign |
| util | cloud `1.0.8.3`、bifromq `1.0.8.1`,不含源码 | 开源版 `1.5.0`、商业版 `1.0.9` |
| JDK / Nacos dataId | 17 / 28 个 | 25 / 29 个,多 `thinglinks-ai-server.yml` |

`thinglinks-sop-gateway-server` 是 `thinglinks-gateway` 的子模块,不是一级模块;它与 `thinglinks-sop-admin-server` 是两个应用、两个 dataId。

两版仍不一致的:

- 服务间签名(`X-Thinglinks-Internal-Auth`)与 Groovy 类型白名单是商业版的实现;开源版靠网络隔离,服务端口只在内网开放。
- **BifroMQ 版本不同**:商业版 4.0.1(平台插件加守护插件),开源版 3.3.5(四个独立插件),代码、配置、部署和 Kafka 消息都不能互相照抄,见 [`bifromq-plugin`](../bifromq-plugin/SKILL.md)。与之配套的命令回执、连接诊断、运行指标和租户 MQTT 额度也只有商业版有。
- **商业版 1.0.9 从 2026-12-22 起的大批改动还没有同步到开源版**:数据范围、登录规则、OTA 执行、场景联动、数据桥接、视频、协议验签、util 的锁与重试。同名类的行为可能不同,在一版上得出的结论不要直接用到另一版。
- 其余比较同名文件或看两边 `git log`,不凭版本号推断某个修复在不在。

### 某个修复合入了没有

不凭记忆或文档回答,在对应仓现查(开发分支:商业版 `feature/2026.12-feature-syncCode`、开源版 `feature/202612_v1.5`):

```bash
git fetch origin && git merge-base --is-ancestor <分支或提交> origin/<开发分支> && echo 已合入 || echo 没有合入
```

合入后分支常被删掉,查不到分支时按提交说明找:`git log --oneline origin/<开发分支> --grep='<关键词>'`。
本地开发分支可能领先远端:合入本地但没推送的,对别人来说还没有。

**已发布版本仍有的缺陷**:开源版 1.4.0 与商业版 1.0.8 的场景联动,新规则对持续上报的设备可能长期不生效,冷却与防抖窗口会顺延。细节见 [scene-linkage](../thinglinks-cloud/references/iot/scene-linkage.md)。

## 3. 版本号与变更日志

- **改版本只用脚本**,不手改 pom `<revision>` 或 package.json。开源版在根目录执行 `scripts/bump-version.sh <版本>`,它逐个调用六个组件的产品配置工具,任一步失败就全部回滚;`check` 只校验。
- 商业版没有覆盖全部仓的总脚本:cloud 和 BifroMQ 插件必须同版本,在 cloud 仓根目录用 `scripts/bump-version.sh <版本>` 一起改(单独执行 cloud 的 `set-component-version` 会因版本不一致失败);util / job 用 `scripts/product-config.sh set-version`,前端仓用 `node scripts/product-config.mjs set-version`。
- util 依赖版本由每个消费组件各自声明(`THINGLINKS_UTIL_VERSION`,用 `set-util-version` 改)。商业版先发布 util 再改消费方;商业版的 BifroMQ 插件不依赖 util,它清单里的这一项只供多仓统一升级时核对。回答"用的哪个 util"要说清版本线和组件。
- 根 `CHANGELOG.md` 只做索引,每个版本一个英文文件 `changelogs/v{X.Y.Z}.md`(Added / Changed / Fixed / Removed);子项目不放独立 CHANGELOG。

## 4. 授权与治理文件

- **每仓一个 `LICENSE`,只放一份协议原文**:开源版是未改动的 Apache 2.0,商业版是《thinglinks 商业版许可协议》,Job 两版都是 GPL v3。不再创建 `LICENSE-COMMERCIAL`。
- 品牌规则写 `TRADEMARKS.md`,署名写 `NOTICE`,第三方组件清单写 `licenses/README.md`。价格和服务时效不写进任何治理文件。
- BifroMQ 插件的 Java 文件头用 `Copyright 2019-present MqttsNet` + Apache 2.0,不复制插件模板的文件头。
- "开源版 / 商业版"等字样只出现在 README、`LICENSE` 和产品清单里;util、job、插件和前端的构建检查会拒绝散落在源码里的版本名称。
- 跨版本同步时,清单里 `THINGLINKS_SYNC_PROTECTED_PATHS` 的路径双向排除;同步后在目标仓执行 `render`、`check`(前端 `product:render`、`product:check`)和测试。

## 5. 配置与凭证

- Nacos 模板在 cloud 的 `docs/config/nacos/DEFAULT_GROUP/`,**一律用中性占位符**:主机 `127.0.0.1`,口令 `your-mysql-password` 这类写法。真实 IP、真实口令及其变体都不入库。
- 不要为了先跑起来把示例密钥换成固定串提交:`THINGLINKS_SECURITY_AES_KEY` 所有服务必须相同,缺了启动失败,已有数据后不能随意更换;`XXL_JOB_ACCESS_TOKEN` 为空时执行器拒绝启动,且要与调度中心一致。
- **本地环境值不提交**:cloud `src/main/filters/config-dev.properties`、前端 `.env.development` 只保留默认值。
- 前端只用 pnpm,`pnpm-lock.yaml` 入库。
- 所有工程共用的开发规则(配置默认不加、方案从简、验证与提交)见 [coding-rules](../thinglinks-cloud/references/coding-rules.md);移动或改名用 `git mv` 单独成笔。

## References Index

| File | Content | When to read |
| --- | --- | --- |
| [references/security-baseline.md](references/security-baseline.md) | 安全红线 7 组:凭证 / 多租户 / 鉴权 / 注入 / 加密 / 日志 / 运维面 | 写码、评审、发版前;改动涉及凭证、租户、鉴权或对外端点 |

---

> 📌 **最后核对**:2026-12-25(两版差异),其余 2026-12-22;开源版 `feature/202612_v1.5`(1.5.0 RC)与商业版各仓 `feature/2026.12-feature-syncCode`(1.0.9)。

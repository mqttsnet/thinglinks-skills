# 构建与发行边界

公共 Maven 身份为 `com.mqttsnet.basic:thinglinks-util`(Parent `thinglinks-parent`、BOM `thinglinks-bom`)。检出目录名和产品后缀不得写入 Maven 坐标或 Java 包名。

## 两条发版线

| | 商业版 | 开源版 |
| --- | --- | --- |
| 检出 | 独立仓 `thinglinks-util-pro` | monorepo `thinglinks` 下的 `thinglinks-util/`(1.5.0 起源码进仓) |
| 当前版本 | `1.0.9`(未打 tag,最新 tag 是 1.0.8) | `1.5.0`(发布候选,与其余五个组件同版) |
| 消费方锚定 | 商业版 cloud / job / bifromq 仓,`THINGLINKS_UTIL_VERSION=1.0.9` | 同 monorepo 的 cloud / job / bifromq,`THINGLINKS_UTIL_VERSION=1.5.0` |
| 改版本 | 本仓 `scripts/product-config.sh set-version` | monorepo 根 `scripts/bump-version.sh <版本>` |
| 发行编码 / 授权模型 | `THINGLINKS_EDITION_CODE=commercial`、`THINGLINKS_LICENSE_MODEL=commercial` | `THINGLINKS_EDITION_CODE=community`(机器编码没改名,展示名才是「开源版 / Open Source」)、`THINGLINKS_LICENSE_MODEL=open-source` |
| 授权文件 | `LICENSE` 为《thinglinks 商业版许可协议》,另有 `NOTICE`、`licenses/README.md`、`licenses/Apache-2.0.txt`;`LICENSE-COMMERCIAL` 已移除(`2dd632c`) | `LICENSE` 为未修改的 Apache License 2.0 原文 + `NOTICE`(`ef460ba1`) |
| CI | 根 `Jenkinsfile`:`mvn clean ${MAVEN_COMMAND} -T8 -Dmaven.compile.fork=true -Dmaven.test.skip=true` | 没有 Jenkinsfile;monorepo 的 GitHub Actions(`.github/workflows/project-checks.yml`)只跑 `bump-version.sh check` 与 `scripts/tests/bump-version-test.sh`,不跑 Maven 构建 |

- 开源版 1.4.x(已发布的 `main`)不含 util 源码,依赖外部 util 1.0.8.x(cloud / job 1.0.8.3、bifromq 1.0.8.1)。
- 两条线**坐标相同、版本号各自编号,数字大小不代表新旧**。1.5.0 与 1.0.9 是同一代代码;2026-12-17 的 Groovy 白名单目前只在商业版,
  开源版待合入 `fix/security-sync-from-pro`(见 [groovy-engine](groovy-engine.md))。
- 两边代码差异很小(`diff -rq`,排除 target / .git / .claude / `.flattened-pom.xml`):版本号、产品清单、授权文件与 POM 许可块、仓库元文件
  (商业版独有 `.github/`、`Jenkinsfile`、`SUPPORT.md`、`CONTRIBUTING.md`、`licenses/`)之外,只有 Groovy 引擎安全实现、
  腾讯云 SDK(商业版 `tencentcloud-sdk-java` 4.0.11 / 开源版 `tencentcloud-sdk-java-sms` 3.2.65)、验证码字体(开源版 `Captcha`
  用 JRE 逻辑字体,商业版内置 10 个 ttf)。`scripts/product-config.sh` 与 `scripts/tests/product-config-test.sh` 两边已逐字相同。
  改共性代码时两条线都要同步。
- 商业版 1.0.9 的版本号在 12-17 前后没变:下游本地仓里的 1.0.9 含不含新改动取决于何时 `mvn install` 的。排查两边行为不一致,先重新安装 util。

## 运行基线

两条线一致,以 `thinglinks-parent/pom.xml` 为准:JDK 25(`maven.compiler.release=25`)、Spring Boot 4.1.0(`spring-boot-starter-parent`)、Groovy 5.0.6。

## 产品配置

组件根目录 `.thinglinks-product.env` 是组件版本与发行元数据的校验来源，但不得存放密码、令牌或仓库凭据。
发行编码等字段以该文件为准,不要在文档或代码里硬编码。两条线的 `scripts/product-config.sh` 是同一份脚本,按清单里的
`THINGLINKS_LICENSE_MODEL` 分支处理。

| 操作 | 命令 | 作用 |
| --- | --- | --- |
| 只读检查 | `scripts/product-config.sh check` | 见下表,全部通过才输出「产品配置、Maven 坐标、版本引用和发行边界检查通过。」 |
| 修改版本 | `scripts/product-config.sh set-version <version>` | 改清单 `THINGLINKS_COMPONENT_VERSION`,同步 Parent/BOM 的 `revision`,并按授权模型重写根/Parent/BOM 的 `<licenses>` 块 |
| 重新渲染 | `scripts/product-config.sh render` | 按当前清单刷新 Parent/BOM 的 `revision` 和三份受管 POM 的 `<licenses>` 块(授权模型改了以后跑它) |

`set-version` / `render` 先在临时目录 stage,再在 git ref 锁 `refs/thinglinks/product-config-lock` 下逐个替换文件,替换后重跑一次 `check`;
任一步失败按备份回滚。版本号格式 `x.y.z[.n][-后缀]`。不要分别手改 Parent/BOM 的 `revision`,也不要手改 `<licenses>` —— `check` 会拦。
`render` 只刷新脚本实际管理的字段(`revision`、受管 POM 许可块),不是任意产品配置的全文生成器。

`check` 的检查项(`check()` 依次调用):

| 检查 | 规则 |
| --- | --- |
| 清单格式 | 只允许 18 个已知键、不可重复;每个配置项前一行必须是含中文的注释;含空白的值要加双引号 |
| 必填与取值 | 全部键非空;`EDITION_CODE` ∈ `community` / `commercial`,`LICENSE_MODEL` ∈ `open-source` / `commercial`,且只能成对出现(`community:open-source`、`commercial:commercial`);`LICENSE_FILE` 必须是 `LICENSE`;组件编码 = artifactId,Java 包前缀 = groupId;产品/组件/坐标等稳定身份字段不得带 pro / community / 商业版 等发行标识 |
| 同步保护路径 | `THINGLINKS_SYNC_PROTECTED_PATHS` 必须含 `.thinglinks-product.env` 与 `LICENSE`,每项都要真实存在、是规范化相对路径 |
| 授权一致性 | 开源授权:`LICENSE` 去 BOM、统一换行后 SHA-256 必须等于 Apache 2.0 原文;商业授权:`LICENSE` 首行必须是「thinglinks 商业版许可协议」,四语 README 与 `licenses/README.md` 必须引用商业版许可。任何版本的 README/NOTICE/`licenses/README.md` 都不得出现另一版本或已停用的许可名(含 `LICENSE-COMMERCIAL`),这些文件还必须在同步保护路径里 |
| POM 许可块 | 根 `pom.xml`、`thinglinks-parent`、`thinglinks-bom` 必须各有且只有一个与授权模型一致的 `<license>`(开源:`Apache License, Version 2.0` / `repo`;商业:`thinglinks Commercial License` / `https://mqttsnet.com` / `manual` / `Proprietary software. See LICENSE.`);其余 POM 不得再声明 thinglinks 许可(`thinglinks-xxl-job-core` 声明的 GPL v3 不受此限) |
| Maven 坐标 | 根/Parent/BOM 的 groupId、artifactId 与清单一致,`version` 为 `${revision}`;根 POM 声明的每个模块都以根聚合工程为 parent;带内部 parent 的 POM 必须写 `relativePath` |
| 版本 | Parent 与 BOM 的 `revision` = `THINGLINKS_COMPONENT_VERSION` |
| 发行标识 | 扫描 git 跟踪与未忽略的全部文件(同步保护路径与脚本自身除外)的**路径和内容**,出现 `*-pro`、`thinglinksPro`、`商业版` / `开源版` / `社区版` / `旗舰版`、`commercial edition` 之类即失败 |

⚠️ 最后一项意味着:**在 util 仓里(受保护路径之外)写代码注释、README 或测试名时不能出现发行版本标识**,否则下一次
`mvn validate` 就失败。需要区分两条线的说明只能放在受保护文件(README*、CHANGELOG、NOTICE 等)里。

**开源版不要单独对 `thinglinks-util/` 执行 `set-version`。** 根 `scripts/bump-version.sh` 是六组件(Cloud / Job / BifroMQ 插件 / Web / 可视化大屏 / Util)
统一升版的编排器:依次调用各组件的产品配置工具,另用 `set-util-version` 同步 cloud / job / bifromq 的 `THINGLINKS_UTIL_VERSION`;
中途失败按相反顺序回滚。`bump-version.sh check` 要求这九处版本全部一致,单独改 util 会让它失败。

## 构建验证

商业版,从 `thinglinks-util-pro` 根聚合工程执行：

```bash
scripts/tests/product-config-test.sh
scripts/product-config.sh check
mvn --batch-mode -DskipTests clean install
git diff --check
git status --short
```

开源版,在 monorepo 根先用 JDK 25 构建 Util reactor,再构建 Cloud / Job / BifroMQ 插件(发行说明 `changelogs/v1.5.0.md`):

```bash
scripts/bump-version.sh check
mvn -f thinglinks-util/pom.xml clean install -DskipTests
```

根 POM 在 `validate` 阶段自动执行产品配置检查(`maven-antrun-plugin` 的 `thinglinks-product-check`,`inherited=false`,
所以只在从根聚合工程构建时执行,单独构建子模块不会跑)。`install` 只把工件放入本地 Maven 仓；下游仓库还需更新依赖版本并重新构建。

## 工件里的授权文件

根 `pom.xml` 的 `<resources>` 把 `${project.basedir}/${thinglinks.license.path}` 下的 `LICENSE`、`NOTICE` 打进**每个模块 jar 的 `META-INF/`**
(两条线一致,商业版 `2dd632c`、开源版同结构):

| 模块 | `thinglinks.license.path` | 打进去的是 |
| --- | --- | --- |
| 普通模块(默认) | `..` | 仓根 `LICENSE` / `NOTICE` |
| `thinglinks-all`、`thinglinks-sop-support` 的子模块 | `../..` | 仓根 `LICENSE` / `NOTICE` |
| `thinglinks-xxl-job-core` | `.` | 模块自带的 GPL v3 `LICENSE` 与 `NOTICE`(XXL-JOB 3.4.2 源码原样同步,POM 另声明 GPL v3) |

`thinglinks-log-starter` 自己重写了 `<resources>`,所以单独又声明了一遍这段 —— **新模块若重写 `<resources>`,要把 LICENSE/NOTICE 那段一起抄上**,
否则 jar 里会缺授权文件。`NOTICE` 里列了上游归属(Baidu UIDGenerator、Druid、MyBatis-Plus、smart-doc、EasyCaptcha、XXL-JOB)。

## 发布边界

- release profile(`thinglinks-parent` 里的 `release`:source / javadoc / gpg 签名 + `central-publishing-maven-plugin`,`publishingServerId=oss`)必须显式启用；普通 `install/package` 不代表已发布。
- 签名口令与仓库凭据只从外部环境或 Maven settings 注入。
- 未得到明确发布授权时，只做配置检查、构建和本地安装，不执行 `deploy`。

---

> 📌 **最后核对**:2026-12-19,对照商业版 `thinglinks-util-pro`(`feature/2026.12-feature-syncCode`,已合入 `2dd632c build(license)`)
> 与开源版 monorepo `thinglinks`(`feature/202612_v1.5`,已合入 `ef460ba1`;`scripts/bump-version.sh`、`.github/workflows/project-checks.yml`)。

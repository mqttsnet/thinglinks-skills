# 构建与发行边界

> 官网:[编译、打包与发布](https://thinglinks.mqttsnet.com/develop/engineering/release.md)。本篇只写官网没有的代码细节。

Maven 身份固定 `com.mqttsnet.basic:thinglinks-util`(Parent `thinglinks-parent`、BOM `thinglinks-bom`),目录名和发行版后缀不进坐标。

## 两条发版线

| | 商业版 | 开源版 |
| --- | --- | --- |
| 检出 | 独立仓 `thinglinks-util-pro` | monorepo `thinglinks/thinglinks-util/` |
| 版本 | `1.0.9`(未打 tag) | `1.5.0` |
| 改版本 | 本仓 `scripts/product-config.sh set-version` | 根 `scripts/bump-version.sh`;**不要单独改 util**,`check` 要求九处版本一致 |
| 发行编码 / 授权 | `commercial` / `commercial` | `community` / `open-source` |
| CI | 根 `Jenkinsfile` | GitHub Actions 只跑版本检查,不跑 Maven |

- 开源版 1.4.x 不含 util 源码,依赖外部 util 1.0.8.x(cloud / job 1.0.8.3、bifromq 1.0.8.1)。
- 商业版的 BifroMQ 4.x 插件不依赖 util。改 ACL 匹配(`MqttAclMatcher`)时,要同步改插件仓里的同名规则判断,见 [`bifromq-plugin` 的 v4/plugin](../../bifromq-plugin/references/v4/plugin.md)。
- 坐标相同、各自编号,数字大小不代表新旧。**两边代码已经分叉**:协议验签、字段加密、缓存锁、Kafka 重试、灰度、databridge、condition、异步上下文、
  操作日志、Groovy 安全等实现都不同,商业版另有 `thinglinks-social-starter`;腾讯云 SDK(商业版 4.0.11 / 开源版 `-sms` 3.2.65)和验证码字体也不同。
  回答问题和移植改动前先看那一边的源码,不能互相推断。
- 商业版 1.0.9 版本号长期不变,本地仓里含不含新改动取决于何时 `mvn install`;两边行为不一致先重装 util。
- 基线:JDK 25、Spring Boot 4.1.0、Groovy 5.0.6(`thinglinks-parent/pom.xml`)。

## product-config.sh

两条线是同一份脚本,清单 `.thinglinks-product.env`(不放密钥)。子命令 `check` / `set-version <x.y.z[.n][-后缀]>` / `render`
(授权模型改后重渲染 `revision` 与 `<licenses>`)。写操作在锁 `refs/thinglinks/product-config-lock` 下进行,失败回滚。
不要手改 Parent/BOM 的 `revision` 和 `<licenses>`。

`check` 查:清单只含已知键且每项前有中文注释;`community:open-source` / `commercial:commercial` 成对;`LICENSE` 内容与授权模型一致;
根 / Parent / BOM 各有且只有一个对应 `<license>`(`thinglinks-xxl-job-core` 的 GPL v3 除外);坐标与 `revision`。

⚠️ 还扫描受保护路径(`THINGLINKS_SYNC_PROTECTED_PATHS`)以外全部文件的路径和内容:出现 `*-pro`、`商业版` / `开源版` / `社区版`、
`commercial edition` 等即失败。**util 仓的代码注释、测试名里不能写发行版本标识。**

只在从根聚合工程构建时于 `validate` 执行(`thinglinks-product-check`,`inherited=false`)。

## 构建验证

```bash
scripts/tests/product-config-test.sh && scripts/product-config.sh check   # 商业版,util 仓根
mvn --batch-mode -DskipTests clean install
# 开源版:monorepo 根先 scripts/bump-version.sh check,再 mvn -f thinglinks-util/pom.xml clean install -DskipTests
```

## jar 里的授权文件

根 `pom.xml` `<resources>` 按 `thinglinks.license.path` 把 `LICENSE` / `NOTICE` 打进每个 jar 的 `META-INF/`
(默认 `..`;`thinglinks-all`、`thinglinks-sop-support` 子模块 `../..`;`xxl-job-core` 为 `.`,打它自带的 GPL v3)。
**模块重写 `<resources>` 时要把这段抄上**(`thinglinks-log-starter` 就是单独又声明了一遍)。

## 发布边界

发布到中央仓库要显式启用 `release` profile(source / javadoc / gpg + `central-publishing-maven-plugin`,serverId `oss`);
`install` / `package` 不代表已发布。签名口令与仓库凭据只从外部注入。没有明确授权不执行 `deploy`。

---

> 📌 **最后核对**:2026-12-25,商业版 util `0fd2965`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

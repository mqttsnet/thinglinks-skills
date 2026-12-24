# 构建与发行

**只适用于开源版(BifroMQ 3.3.5)**;商业版看 [v4](../v4/plugin.md)。

> 官网:[BifroMQ 插件](https://thinglinks.mqttsnet.com/develop/extend/bifromq-plugin.md)、[编译、打包与发布](https://thinglinks.mqttsnet.com/develop/engineering/release.md)。本篇只写官网没有的代码细节。

## product-config.sh

清单 `.thinglinks-product.env`(版本、`THINGLINKS_BIFROMQ_VERSION` 限 3.x、`THINGLINKS_UTIL_VERSION`、Java ≥ 17、发行与授权;不放密钥)。

| 子命令 | 作用 |
| --- | --- |
| `check`(默认)/ `render` | 只读校验 / 手改清单后重渲染 POM |
| `set-version` / `set-bifromq-version` / `set-util-version` / `set-java-version` | 插件版本 / BifroMQ / util / Java |

- SLF4J、Logback 版本**不在清单里**,在四个插件父 POM 手工保持一致;没有 `set-logging-versions`。
- `set-util-version` 前先把目标 util 装到本地。写操作持锁 `refs/thinglinks/product-config-lock`,不要并发。
- 开源版脚本在 monorepo 的 `bifromq-plugin/`;发版号走根 `scripts/bump-version.sh`,BifroMQ 与 Java 版本仍用插件自己的脚本。
- `check` 还校验 `KAFKA_TOPIC_PREFIX = "mqtt"`、`TOPIC_MAP` 写法、受保护路径外不含发行标识、Markdown 不写死「当前版本」;
  根 POM 在 `validate` 阶段也执行。
- 升 BifroMQ 大版本前先确认 SPI 和包名兼容,只改清单不够。

## 发布前验证

```bash
REPO_ROOT="$(git rev-parse --show-toplevel)"   # 开源版加 /bifromq-plugin
"$REPO_ROOT/scripts/tests/product-config-test.sh" && "$REPO_ROOT/scripts/product-config.sh" check
mvn --batch-mode -f "$REPO_ROOT/pom.xml" -DskipTests clean package
for zip in "$REPO_ROOT"/bifromq-*-plugin/target/*.zip; do unzip -l "$zip"; done
```

仓内只有脚本回归测试,**没有 JUnit,也没有日志安全或包内容检查脚本**,ZIP 要人工看:

- `conf/` 下只应有 `config.yaml`、`logback.xml`(`conf/**/*` 全部会被打进去,别放环境配置或凭据)。
- `lib/` 里 SLF4J / Logback(auth 还有 Spring Boot)版本符合预期。
- `LICENSE` / `NOTICE`:1.5.0 起打进 ZIP。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(开源版脚本与 assembly),官网比对 2026-12-22。

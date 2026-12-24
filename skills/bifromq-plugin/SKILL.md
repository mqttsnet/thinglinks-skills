---
name: bifromq-plugin
description: >
  Use when changing, configuring, packaging or troubleshooting the ThingLinks BifroMQ 3.3.5 PF4J
  plugins (bifromq-plugin in the Open Source monorepo, bifromq-plugin-pro in Commercial): MQTT
  authentication and ACL, broker events to Kafka for thinglinks-mqs, setting and resource-throttler
  providers, plugin config.yaml versus ./conf/standalone.yml, Logback assembly, product-config.sh
  versions, JDK 25 target and release ZIP contents. Trigger on BifroMQ 插件, 设备认证被拒, ACL 不生效/一直被拒,
  上行丢消息/DISTED, PING_REQ 心跳, 插件配置不生效, UnsupportedClassVersionError, 插件打包.
---

# ThingLinks BifroMQ 插件

四个 PF4J 插件,对应 BifroMQ 3.3.5。两版代码基本相同,差异在版本、授权文件、auth 插件的日志依赖和 `DISTED` 的处理。
商业版开发分支另有面向 BifroMQ 4.0.1 的 `bifromq-platform-plugin` 与 `bifromq-guard-plugin`,本 skill 还没有覆盖,以仓内 README 和源码为准。

**改代码前先读[通用规则](../thinglinks-cloud/references/coding-rules.md#通用规则)**。

> 先查官网(页面都是 Markdown):[插件开发](https://thinglinks.mqttsnet.com/develop/extend/bifromq-plugin.md) ·
> [部署 MQTT 服务](https://thinglinks.mqttsnet.com/deploy/bifromq.md) ·
> [Topic 访问控制](https://thinglinks.mqttsnet.com/develop/mqtt/acl.md) ·
> [消息主题参考](https://thinglinks.mqttsnet.com/develop/reference/kafka-topic.md)。
> 这里只写官网没有的代码细节;不一致时以当前源码为准。

| 模块 | SPI | 现状 |
| --- | --- | --- |
| `bifromq-auth-provider-plugin` | `IAuthProvider` | MQTT 3/5 认证与发布、订阅、取消订阅的 ACL |
| `bifromq-event-collector-plugin` | `IEventCollector` | broker 事件写 Kafka,供 `thinglinks-mqs` 消费 |
| `bifromq-setting-provider-plugin` | `ISettingProvider` | 四个**全局**内存配置,不分租户 |
| `bifromq-resource-throttler-plugin` | `IResourceThrottler` | 只接通了 SPI,`hasResource()` 恒为 `true`,不限流 |

## 工作规则

1. `report`、`provide`、`hasResource`、`auth` / `check` 的入口都在 broker 线程上,不能加阻塞 I/O;现有 `INFO` 日志也是同步写文件。
2. 先查实际生效的配置:`classpath:/config.yaml` 加 `./conf/standalone.yml` 的顶层覆盖。ZIP 里的 `conf/config.yaml` 不是配置来源。
3. 改事件要同时看 `EventType`、`TOPIC_MAP`、处理器、`EventTypeEnum`、消息头和 mqs。
4. 版本只用 `scripts/product-config.sh` 改(开源版发版号走根 `bump-version.sh`);仓内不写发行版本名称。
5. 没有 JUnit 用例,也没有包内容检查脚本,发布前手工 `unzip -l` 并在真实 BifroMQ 里冒烟。

## 容易写错的地方

- SPI 包名:三个是 `com.baidu.bifromq.plugin.*`,限流是 `com.bifromq.plugin.resourcethrottler.*`。3.3.5 的插件不要照抄 4.x 的 `org.apache.bifromq.*`。
- 认证只认 2xx 且 `certificationResult=true`,其余一律拒绝。不要说平台支持 MQTT 5 增强认证。
- ACL 默认关闭;拒绝结果也会缓存;缓存键不含租户;`refreshAfterWrite` 不生效。
- `report()` 必须先 `clone()` 事件并取好 `hlc()` / `utc()` 再入队。
- 一次 `DISTED` 带多条消息时,开源版 1.5.0 只发出一条记录,其余丢失;商业版 1.0.9 逐条发。
- `-Dsetting_provide_init_value=true` 必须带,否则自定义配置和 `PING_REQ` 心跳都不生效。
- 1.5.0 / 1.0.9 的插件要 JDK 25,社区镜像自带 JDK 17,要按官网部署页换基础镜像。
- 不在日志里输出完整配置、口令、证书、ACL 元数据和 JAAS。

## References Index

| File | Content | When to read |
| --- | --- | --- |
| [auth-acl.md](references/auth-acl.md) | 认证拒绝、增强认证、ACL 判定、缓存与错误语义 | 改认证或 ACL,查设备被拒 |
| [event-collector.md](references/event-collector.md) | `report()` 路径、`DISTED`、producer 两套默认值、可靠性边界 | 改事件、查上行丢失 |
| [setting-throttler.md](references/setting-throttler.md) | 四个配置的默认值与范围、限流器现状 | 改 broker 参数或限流 |
| [deploy-config.md](references/deploy-config.md) | 配置读取顺序与静默回退、注册、部署后检查 | 配置不生效 |
| [runtime-safety.md](references/runtime-safety.md) | 日志装配风险、不得写日志的内容、热路径 | 改日志,做性能或安全评审 |
| [build-release.md](references/build-release.md) | `product-config.sh` 子命令、ZIP 人工检查 | 升版本、发包 |

`assets/standalone-register.yml` 是三个 provider 的注册片段和必需的 JVM 参数,不含凭据。

---

> 📌 **最后核对**:2026-12-24(`DISTED`、增强认证、模块清单),其余 2026-12-22;商业版 `feature/2026.12-feature-syncCode`(1.0.9)与开源版 `feature/202612_v1.5`(1.5.0 RC),各篇页脚写明各自核对的部分。

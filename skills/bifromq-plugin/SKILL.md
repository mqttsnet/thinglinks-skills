---
name: bifromq-plugin
description: >
  Use when changing, configuring, deploying or troubleshooting the ThingLinks BifroMQ (MQTT broker)
  plugins. Commercial (bifromq-plugin directory of the cloud repo) targets BifroMQ 4.0.1 with a
  platform plugin plus a guard plugin; Open Source (bifromq-plugin directory of the monorepo) still
  targets BifroMQ 3.3.5 with four plugins. Covers device authentication, ACL modes, broker events and command receipts to Kafka,
  tenant quotas, node metrics, standalone.yml, Nginx entry and clustering, upgrading from 3.x,
  product-config.sh and packaging. Trigger on BifroMQ 插件, 设备认证被拒/服务不可用, ACL 不生效/一直被拒,
  上行丢消息/重复, 命令回执, 租户额度, 节点停机/集群, 插件配置不生效, 3.x 升级 4.x, 插件打包.
---

# ThingLinks BifroMQ 插件

**改代码前先读[通用规则](../thinglinks-cloud/references/coding-rules.md#通用规则)**。

## 先分清版本

两版插件都在 `bifromq-plugin/` 目录,但代码、配置和部署方式都不同,不要混用。看该目录 `.thinglinks-product.env` 的 `THINGLINKS_BIFROMQ_VERSION`:

| | 商业版 cloud 仓 `bifromq-plugin/` | 开源版 monorepo `bifromq-plugin/` |
| --- | --- | --- |
| BifroMQ | 4.0.1-incubating | 3.3.5 |
| 模块 | `bifromq-platform-plugin`(认证、访问控制、事件、额度、指标)+ `bifromq-guard-plugin`(启动保护) | 认证、事件、setting、限流四个独立插件 |
| SPI 包名 | `org.apache.bifromq.plugin.*` | `com.baidu.bifromq.plugin.*`,限流是 `com.bifromq.plugin.resourcethrottler.*` |
| 配置 | `standalone.yml` 的 `thinglinks` 段 | 包内 `config.yaml` 加 `./conf/standalone.yml` 顶层覆盖 |
| 读哪里 | [v4/plugin.md](references/v4/plugin.md)、[v4/deploy.md](references/v4/deploy.md) | `references/v3/` |

> 官网页面目前按 3.3.5 写:[插件开发](https://thinglinks.mqttsnet.com/develop/extend/bifromq-plugin.md) ·
> [部署 MQTT 服务](https://thinglinks.mqttsnet.com/deploy/bifromq.md) ·
> [Topic 访问控制](https://thinglinks.mqttsnet.com/develop/mqtt/acl.md) ·
> [消息主题参考](https://thinglinks.mqttsnet.com/develop/reference/kafka-topic.md)。商业版以仓内 README 和源码为准。

## 两版都要遵守

1. 认证、权限检查、额度、setting 和事件入口都在 broker 线程上,只读内存,不加阻塞 I/O。
2. 事件对象会被 BifroMQ 复用,入队前先取值或 `clone()`。
3. Kafka 主题和字段是和 mqs 的约定,改了要同时改平台。
4. 不支持 MQTT 5 增强认证。认证出错时不放行;开启访问控制后,权限检查出错也不放行(商业版的 `observe` 只记录,不拒绝)。
5. 发版号在仓库根目录用 `scripts/bump-version.sh` 改(商业版和 cloud 一起改,开源版六个组件一起改);BifroMQ 和 Java 版本用插件自己的 `scripts/product-config.sh`。
6. 日志不输出完整配置、口令、证书、访问控制规则和 JAAS。

## 开源版(3.3.5)容易写错的地方

- 认证只认 2xx 且 `certificationResult=true`,其余一律拒绝。
- ACL 默认关闭;拒绝结果也会缓存;`refreshAfterWrite` 不生效。
- `-Dsetting_provide_init_value=true` 必须带,否则自定义配置和 `PING_REQ` 心跳都不生效。4.x 同样要带。
- 一次 `DISTED` 带多条消息时只发出一条记录,其余丢失。
- setting 四个值是全局的,不分租户;限流器只接通了 SPI,不限流。
- 1.5.0 的插件要 JDK 25,社区镜像自带 JDK 17,要按官网部署页换基础镜像。

## References Index

| File | Content | When to read |
| --- | --- | --- |
| [v4/plugin.md](references/v4/plugin.md) | 商业版:认证结果、ACL 三种方式、事件与回执、额度、构建 | 改商业版插件,查认证或上行 |
| [v4/deploy.md](references/v4/deploy.md) | 商业版:必须遵守的部署要求、配置、集群、从 3.x 升级、节点状态 | 部署、扩容、升级、节点异常 |
| [v3/auth-acl.md](references/v3/auth-acl.md) | 开源版:认证拒绝、ACL 判定、缓存与错误语义 | 改认证或 ACL,查设备被拒 |
| [v3/event-collector.md](references/v3/event-collector.md) | 开源版:`report()` 路径、`DISTED`、producer 两套默认值 | 改事件、查上行丢失 |
| [v3/setting-throttler.md](references/v3/setting-throttler.md) | 开源版:四个配置的默认值与范围、限流器 | 改 broker 参数 |
| [v3/deploy-config.md](references/v3/deploy-config.md) | 开源版:配置读取顺序与静默回退、注册、部署后检查 | 配置不生效 |
| [v3/runtime-safety.md](references/v3/runtime-safety.md) | 开源版:日志装配风险、不得写日志的内容、热路径 | 改日志,做评审 |
| [v3/build-release.md](references/v3/build-release.md) | 开源版:`product-config.sh` 子命令、ZIP 人工检查 | 升版本、发包 |

`assets/standalone-register.yml` 是开源版(3.3.5)的注册片段;商业版直接用 `bifromq-platform-plugin/deploy/standalone.yml`。

---

> 📌 **最后核对**:2026-12-25,商业版 cloud 仓提交 `e791790da`;开源版 `feature/202612_v1.5`(1.5.0 RC),各篇页脚写明各自核对的部分。

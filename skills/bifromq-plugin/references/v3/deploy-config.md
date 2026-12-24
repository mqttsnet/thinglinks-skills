# 运行配置与部署

**只适用于开源版(BifroMQ 3.3.5)**;商业版看 [v4](../v4/plugin.md)。

> 官网:[部署 MQTT 服务](https://thinglinks.mqttsnet.com/deploy/bifromq.md)、[BifroMQ 插件](https://thinglinks.mqttsnet.com/develop/extend/bifromq-plugin.md)。本篇只写官网没有的代码细节。

## 配置实际从哪读(各插件 `ConfigUtil.getPluginConfig()`)

1. context JAR 根上的 `classpath:/config.yaml`;缺失则插件加载失败。
2. `new File("./conf/standalone.yml")`:**相对 broker JVM 的工作目录**,不是插件目录,也不是传给 BifroMQ 的路径。
   不在含 `conf/` 的目录启动,覆盖被静默跳过。
3. 只按顶层键整体覆盖,未知属性忽略。`getOverwriteConfig()` 吞掉所有读取和解析错误,写错 YAML 就静默用默认值
   (认证:ACL 关;事件:Kafka `127.0.0.1:9092`)。部署后要核对实际行为。

| 插件 | 顶层键 | 注意 |
| --- | --- | --- |
| auth | `authProviderConfig` | `auth`、`acl` 缺一个就是 `null`,provider 构造抛异常 |
| event | `eventCollectorConfig` | 见 [event-collector](event-collector.md) |
| setting | `debugModeEnabled`、`maxTopicFiltersPerSub` 等四个 | 见 [setting-throttler](setting-throttler.md) |
| throttler | `isEnableHasResource` | 解析了,从不使用 |

ZIP 里的 `conf/config.yaml` 从不被 `ConfigUtil` 读取,只在启动时按行打 `INFO`(往里加内容会进日志)。

## 注册与运行

- 三个 FQN 写进 `standalone.yml`(见官网部署页或 `../../assets/standalone-register.yml`)。事件插件**没有 FQN 键**,BifroMQ 加载找到的全部
  `IEventCollector`(依据插件 README,需对照 3.3.5 验证)。
- JVM 版本不低于 `.thinglinks-product.env` 的 `THINGLINKS_JAVA_VERSION`(1.5.0 为 25,1.4.x 为 17)。
- 插件日志目录:`conf/logback.xml` 写的是 `${LOG_DIR:-/var/log/bifromq/plugins}/<pluginId>/`。官网写 `logs/<插件标识>/`,
  两处都找一下;`pluginId` 可能串目录,见 [runtime-safety](runtime-safety.md)。

## 部署后检查

- broker 日志确认生效的认证提供者是本插件;`authProviderFQN` 缺失或插件构造失败时不能落到放行默认(需对照 3.3.5 验证)。
- ACL 开关和租户白名单是有意为之;MQTT 5 增强认证被拒(见 [auth-acl](auth-acl.md))。
- context 会把完整配置(含 JAAS)打进日志,限制日志访问权限。
- 运行环境里不要混入 4.x 的 `org.apache.bifromq.*` 类;连接、发布、订阅、`PING_REQ` 事件各冒烟一次。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(开源版 `ConfigUtil`、`logback.xml`),官网比对 2026-12-22。

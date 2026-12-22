# 运行时与日志安全

> 官网:[BifroMQ 插件](https://thinglinks.mqttsnet.com/develop/extend/bifromq-plugin.md)。本篇只写官网没有的代码细节。

## 日志现在怎么装配(四个插件代码相同)

1. context 构造器 `initPluginLogger()`:新建私有 `LoggerContext`,`System.setProperty("pluginId", …)`,加载相对路径
   `conf/logback.xml` —— JAR 里没有,失败并打「using fallback」。这个私有 context 从没人用,是死代码。
2. 入口类 `configureLoggerContext`:对 `LoggerFactory.getILoggerFactory()` 直接 `doConfigure(<插件目录>/conf/logback.xml)`,**不 reset**。

这个 context 是插件自己的还是 broker 的,仓内无法确定(ZIP 自带 slf4j/logback,PF4J 默认插件优先)。**两种结论都要在真实 BifroMQ 里验证后再说。**

## 风险

- `pluginId` 是 JVM 全局属性,之后任何重配置都解析成最后加载的插件。
- `scan="true"`(30 秒):改一个插件的 `logback.xml` 会 reset 整个 context,日志可能跑到别的插件目录;若是 broker 的 context,连 broker 日志配置一起丢。
- 若与 broker 共享:插件配置把 `com.baidu.bifromq` 设为 `WARN` 且无 appender(等于静音)、root 设为 `WARN`,四个插件叠加重复 appender。
- 每条 `INFO` 写 `trace.log`、`debug.log` 和两次 `info.log`,root 那路是**在调用线程同步写**(`report()`、`auth()`、`provide()`、`hasResource()`
  都是 broker 线程)。`ASYNC_TRACE` 队列 8192 满了会阻塞调用方。
- 各插件父 POM 固定 `slf4j.version` / `logback.version`,又另管一份 `slf4j-api` 2.0.16,以构建出的 `lib/` 为准。
- 商业版 auth ZIP 经 `thinglinks-core` 带进 Spring Boot 日志装配,普通 JVM 里首次 `LoggerFactory` 调用即抛 `AbstractMethodError`
  (`RootLogLevelConfigurator`)。开源版 1.5.0 已排除并直接声明 `logback-classic`。**发布商业版前在真实 BifroMQ 里测,或移植该排除。**

改造方向(都未实现):每插件只配一个自己的 context、`pluginId` 改为 context 属性、生产关 `scan`、删死代码、和 broker 日志一起四插件联测。

## 不得写进日志的内容

改到日志或做评审时逐项检查,已有的一并删掉:

- 完整 `PluginConfig`(事件插件的含 SASL JAAS 密码)和 `conf/config.yaml` 原文。
- 客户端证书、`attrsMap`(设备信息与 ACL 规则)、增强认证数据。

事件插件会把 `aclRule` 放进 Kafka 消息体,相关 topic 按敏感数据管理。

## 热路径

逐次 `INFO` 的有:`report()` 及 worker 内最多 4 次、`hasResource()`、`provide()` 的 `DebugModeEnabled` 分支、每次 `auth()`。
改到这些代码时降到 `DEBUG` 或采样指标。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(两版),官网比对 2026-12-22。

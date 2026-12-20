# 线程池与异步上下文(dynamic-tp-starter / boot 异步配置)

cloud 里有三种异步执行方式,**只有一种会自动带上租户上下文**。两条线 util 代码逐字相同,Nacos `dynamictp.yml` 模板
两边只差告警接收人与日志路径。

| 方式 | 来源 | 带不带 `ContextUtil` 上下文 |
| --- | --- | --- |
| `ContextAwareExecutor.executeWithContext(...)` | `thinglinks-dynamic-tp-starter` | **带**(深拷贝提交线程的 LocalMap 与 MDC) |
| 直接往 dynamic-tp 线程池(`@Qualifier("xxxExecutor") ThreadPoolExecutor`)提交 | dynamic-tp | 不带(`taskWrapperNames` 的 `ttl` / `mdc` 只传 TTL 变量和 MDC) |
| `@Async` | `thinglinks-boot` 的 `DefaultAsyncTaskConfig` | 不带 |

原因:`ContextUtil` 底层是普通 `ThreadLocal`(源码里换成 `TransmittableThreadLocal` 的那行被注释掉了,注释说与 `@Async` 配合有问题)。
所以**在异步线程里查库、调其他服务时,租户、用户、库池名都是空的** —— 下游会切到默认库或按匿名处理,症状是「数据不对」而不是报错。
需要上下文就用 `ContextAwareExecutor`,或者在任务里手动 `ContextUtil.setLocalMap(...)` 并在 `finally` 里清理。

## dynamic-tp(thinglinks-dynamic-tp-starter)

这个模块只做依赖聚合 + 一个上下文执行器:

- 依赖 `dynamic-tp-spring`、`dynamic-tp-spring-cloud-starter-nacos`、`dynamic-tp-extension-agent`(版本 `dynamic-tp.version` = `1.2.2-x`,在 `thinglinks-parent`)。
- `AutoConfiguration.imports` 是空文件。线程池由 dynamic-tp 自己按配置注册成 bean,需要服务主类标 `@EnableDynamicTp`
  (商业版 cloud:link、mqs、rule、video、broker、iot-executor)。
- 配置在 Nacos `dynamictp.yml`,服务的 `spring.config.import` 写成 `nacos:dynamictp.yml?group=${thinglinks.nacos.group}&refreshEnabled=true`,
  改 Nacos 即动态生效(核心/最大线程数、队列容量等),不用重启。
- 模板里定义的池:`systemDefaultExecutor`、`linkDefaultExecutor`、`linkOtaUpgradeTaskExecutor`、`mqsMqttExecutor`、`mqsWebSocketExecutor`、
  `mqsBusDefaultExecutor`、`mqsBridgeOutboundExecutor`、`videoDefaultExecutor`、`ruleDefaultExecutor`、`ruleBridgeLogExecutor`。
  全局默认 `CallerRunsPolicy`、`VariableLinkedBlockingQueue`、`taskWrapperNames: ["swTrace", "ttl", "mdc"]`;单池多为 core 32 / max 64、
  `runTimeout` 5000ms、`queueTimeout` 30000ms、`notifyEnabled: false`。告警平台是钉钉(`DTP_DINGTALK_URL_KEY` / `DTP_DINGTALK_SECRET`),
  指标走 `micrometer`。新增一个池 = 在 `executors` 里加一段,再用 `@Qualifier("<threadPoolName>")` 注入。

### `ContextAwareExecutor`

包 `com.mqttsnet.thinglinks.context`(注意不是 `com.mqttsnet.basic`),`@Component`,靠 cloud 扫描 `com.mqttsnet.thinglinks` 注册。

- 构造注入 `@Qualifier("systemDefaultExecutor") ThreadPoolExecutor`,**依赖 dtp 已注册 `systemDefaultExecutor`**:classpath 上有本模块、
  但没开 dynamic-tp 或 Nacos 没导入 `dynamictp.yml` 的服务会启动失败(找不到 bean)。
- `executeWithContext(Supplier)` / `(Runnable)`:走默认池,外加 `Semaphore(100)` 并发上限(在工作线程里 acquire);
  `executeWithContext(task, executor)`:指定池,不限流;`executeBatchWithContext` / `executeBatchAndWaitAll` 批量提交。
- 提交时 `new ConcurrentHashMap<>(ContextUtil.getLocalMap())` 深拷贝,执行时 `ContextUtil.setLocalMap` + `MDC.setContextMap`,
  结束后**恢复**执行线程原来的上下文与 MDC(而不是清空)—— 池被 `CallerRunsPolicy` 退化成调用方线程内联执行时,清空会抹掉调用方自己的上下文。
- 异常包成 `RuntimeException` 从 `CompletableFuture` 抛出;中断会恢复中断标志。
- 商业版 cloud 主要在 video 模块用它(ZLM hook、RTSP 代理保活、录像、GB28181 信令、对讲调度等)。

`AbortPolicyWithReport`(包 `com.mqttsnet.thinglinks.config`)当前没有被引用。⚠️ 它继承 `AbortPolicy` 却只打 warn、**不抛异常**:
任务被静默丢弃,配合 `CompletableFuture.supplyAsync` 使用时 future 永远不会完成,调用方 `join()` 会一直挂住。要用拒绝策略就用 dtp 配置里的
`CallerRunsPolicy` / `AbortPolicy`。

## `@Async` 默认线程池(thinglinks-boot)

`DefaultAsyncTaskConfig`(`@Configuration` + `@EnableAsync(proxyTargetClass = true)`,实现 `AsyncConfigurer`;没有登记自动配置,
靠扫描 `com.mqttsnet.basic` 生效),开关 `thinglinks.async.enabled`(默认 true)。`ThreadPoolTaskExecutor` 参数来自 `thinglinks.async.*`:

| 属性 | 默认(Nacos `common.yml` 相同) |
| --- | --- |
| `core-pool-size` / `max-pool-size` | 2 / 50 |
| `queue-capacity` | 10000 |
| `keep-alive-seconds` | 300 |
| `thread-name-prefix` | `thinglinks-async-executor-` |

拒绝策略 `CallerRunsPolicy`,未捕获异常由 `SimpleAsyncUncaughtExceptionHandler` 打日志。队列很长、核心线程只有 2,
`@Async` 任务多时会排队很久而不是扩线程(队列满之前不会超过核心线程数)。操作日志的 `SysLogListener` 也是 `@Async`,用的就是这个池。

---

> 📌 **最后核对**:2026-12-19,对照商业版 `thinglinks-util-pro` 的 thinglinks-dynamic-tp-starter / thinglinks-boot / thinglinks-core `ContextUtil`
> (与开源版逐字相同)、商业版 cloud 各 `*ServerApplication` 与 Nacos `dynamictp.yml` / `common.yml`。

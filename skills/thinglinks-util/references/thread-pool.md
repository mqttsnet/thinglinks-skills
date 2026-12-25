# 线程池与异步上下文

> 官网:[异步、锁与事务](https://thinglinks.mqttsnet.com/develop/backend/async-lock-transaction.md)。本篇只写官网没有的代码细节。

`ContextUtil` 是普通 `ThreadLocal`(`TransmittableThreadLocal` 那行被注释掉)。直接向 dynamic-tp 池 `submit` 也**不带**上下文:
`taskWrapperNames` 的 `ttl` / `mdc` 只传 TTL 变量和 MDC。漏带时下游切默认库,现象是「数据不对」而不是报错。

## `ContextAwareExecutor`

在 `thinglinks-dynamic-tp-starter`,包名是 `com.mqttsnet.thinglinks.context`(不是 `com.mqttsnet.basic`)。

- 构造注入 `systemDefaultExecutor`;classpath 有本模块但没开 dynamic-tp 或没导入 `dynamictp.yml` 会启动失败。
- `executeWithContext(task)` 走默认池,另有 `Semaphore(100)` 并发上限;指定池的重载不限流;还有 `executeBatchWithContext` / `executeBatchAndWaitAll`。
- 深拷贝 LocalMap 与 MDC,结束后**恢复**执行线程原上下文(不是清空),`CallerRunsPolicy` 内联执行时不会抹掉调用方的。

⚠️ `com.mqttsnet.thinglinks.config.AbortPolicyWithReport`(当前无引用)继承 `AbortPolicy` 却只打 warn 不抛异常:任务静默丢弃,
`supplyAsync` 的 future 永不完成,`join()` 挂死。要拒绝策略用 dtp 配置的 `CallerRunsPolicy` / `AbortPolicy`。

收不到线程池告警:商业版没填告警地址(`dynamictp.yml` 的 `platforms[].urlKey` 或 `webhook`)就不发,见 `UnconfiguredPlatformFilter`。

## `@Async` 默认池

`thinglinks-boot` 的 `DefaultAsyncTaskConfig`(靠包扫描生效,`thinglinks.async.enabled` 默认 true):core 2 / max 50 / 队列 10000、
`CallerRunsPolicy`,线程名前缀 `thinglinks-async-executor-`。队列没满不会扩线程;操作日志 `SysLogListener` 也用这个池。

商业版这个池装了 `ContextTaskDecorator`,自动带上提交时的企业、登录人和 MDC;开源版 1.5.0 不带(官网写的是这一版)。
`@Async("线程池名")` 指定的 dtp 池两版都不带,要自己传。

---

> 📌 **最后核对**:2026-12-25,商业版 util `0fd2965`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22(`@Async` 部分 2026-12-25)。

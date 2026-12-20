# RocketMQ starter

包 `com.mqttsnet.basic.rocketmq`。只有主类标注 `@EnableRocketmqStarter` 且配置 `rocketmq.name-server` 时装配。

> **现状**:两条线的 cloud 目前都**没有**服务标 `@EnableRocketmqStarter`,也没有代码用 `RocketmqTemplate` /
> `AbstractTenantAwareRocketmqListener`;Nacos `rocketmq.yml` 模板是 `rocketmq.enabled: ${ROCKETMQ_ENABLED:false}`、
> `name-server: ${ROCKETMQ_NAMESRV:127.0.0.1:5060}`。规则桥接里的 RocketMQ 目标是 databridge 的 `RocketmqSink` 按用户配置直连,
> 不经过本 starter。下面描述的是 starter 本身的契约,接入前先确认要不要真的启用。

## 装配与开关

- 官方 `RocketMQAutoConfiguration` 默认被 `RocketmqAutoConfigurationExcludeFilter` 排除,标了 `@EnableRocketmqStarter` 才由 `RocketmqGatedConfiguration` 重新引入(opt-in)。
- 运维开关 `rocketmq.enabled`(缺省为开)。设为 `false` 时 `RocketmqEnvironmentPostProcessor` 把 `rocketmq.name-server` 覆盖成 `"false"`,
  让业务侧以 `@ConditionalOnProperty(prefix="rocketmq", name="name-server")` 挂载的组件一起不注册 —— Nacos 模板给 name-server 留了默认值,
  只关 starter 不够。
- 开关开着但 `rocketmq.name-server` 为空:`RocketmqNameServerValidator` 启动期抛 `RocketmqMisconfiguredException`,
  `RocketmqMisconfiguredFailureAnalyzer` 给出「配地址或关开关」的提示。
- 这三个扩展点(ImportFilter / EnvironmentPostProcessor / FailureAnalyzer)登记在 `META-INF/spring.factories`,不在 `AutoConfiguration.imports`。
- 关着(`rocketmq.enabled=false`)且标了注解时,`RocketmqDisabledReporter` 只打一条「已按配置关闭」日志。
- 装配成功后 `RocketmqAutoConfiguration` 会把 producer 与每个 push consumer 的 `mqClientApiTimeout` 统一设为 10s。

## 发送

优先使用框架 `RocketmqTemplate`：sync/async/one-way/orderly 方法都会把 `ContextUtil.getLocalMap()` 序列化到 `MessageHeaders.LOCAL_MAP`。

- 序列化失败降级为 `{}`，不阻断发送。
- header 超过 `MessageHeaders.MAX_LOCAL_MAP_SIZE_BYTES`(8KB)只告警，不截断；不要把大对象放入 LocalMap。
- orderly 发送使用稳定业务标识作为 `hashKey`，保证同一标识进入同一队列。
- one-way 无 ack，只用于允许丢失的日志或统计。
- `getRaw()` 是高级能力逃生口，不自动注入 LocalMap；需要上下文时先调用 `buildContextHeaderMessage()` 或显式设置 header。

## 消费

租户感知消费者继承 `AbstractTenantAwareRocketmqListener<T>`：

1. `onMessage` 从 header 恢复 LocalMap。
2. `parseBody` 默认按 `getBodyClass()` 做 JSON 反序列化，可覆盖为其他编码。
3. `onTenantMessage` 执行业务逻辑，此时租户、链路和动态数据源上下文已就绪。
4. `finally` 清理 `ContextUtil` 与 MDC；业务异常重新抛出，让 RocketMQ 触发重试。

header 缺失或损坏时会使用空上下文继续消费。依赖租户身份的消费者必须在业务入口显式校验必需字段，不能把“恢复为空”当成合法租户。

---

> 📌 **最后核对**:2026-12-19,对照商业版 `thinglinks-util-pro` `thinglinks-rocketmq-starter`、两条线 cloud 的启用情况与 Nacos `rocketmq.yml`。

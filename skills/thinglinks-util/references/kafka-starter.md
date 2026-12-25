# Kafka / RocketMQ starter

> 官网:[消息队列与事件](https://thinglinks.mqttsnet.com/develop/backend/messaging.md)、[消息主题参考](https://thinglinks.mqttsnet.com/develop/reference/kafka-topic.md)。本篇只写官网没有的代码细节。

## Kafka(`com.mqttsnet.basic.kafka`)

`@EnableKafkaStarter` + spring-kafka + `spring.kafka.bootstrap-servers` 才装配(没登记 `AutoConfiguration.imports`),bean 可覆盖。

- `thingLinksKafkaTemplate` 设了 `setAllowNonTransactional(true)`,配了事务前缀后事务外普通 send 也不报错。
- `KafkaSendResultHandler`:成功只打 debug;失败**每秒最多一条 error**(带累计 `failTotal` / `sinceLastLog`),堆栈要开 DEBUG。
- 发送返回 `CompletableFuture`,主链路禁止 `.get()/join()`。失败只记日志(at-most-once),要不丢自己做 outbox。
- 事务是 opt-in(配 `spring.kafka.producer.transaction-id-prefix`),开了强制 `acks=all`,事件投递场景不要配。
- Nacos `kafka.yml` 模板:`acks=1`、`enable.idempotence=false`、`max.in.flight=16`、`max.block.ms=1000`(默认 60s 会拖死上行线程)。
  这组参数下重试有**乱序窗口**。
- 通用日志处理器 bean `myKafkaListenerErrorHandler`。

### 重试与死信(`KafkaConsumerAutoConfiguration`)

退避期间同一消费线程的其他消息都在等。两版次数不同(spring-core 7.0.8 实跑确认),官网写的是开源版:

| | 商业版 1.0.9 | 开源版 1.5.0 |
| --- | --- | --- |
| 退避 | **3 次**:1、2、4 秒(`setMaxAttempts(3)`) | **6 次**:1、2、4、8、16、30 秒(`maxElapsedTime` 60s);启动日志写的 ×3 不准 |
| 模板 `max-poll-interval` | 不设,用 Kafka 默认 5 分钟 | 60s,改退避时一并核对 |
| 消费指标 | 有 `MeterRegistry` 时登记(`MicrometerConsumerListener`) | 无 |

`IllegalArgumentException`、`NullPointerException` 不重试,直接进 `<原 Topic>.DLT`。取不到 `KafkaTemplate` 时退化为重试后打日志跳过,不投 DLT。

## RocketMQ(`com.mqttsnet.basic.rocketmq`)

两条线 cloud 都**没有启用**;桥接的 RocketMQ 目标走 databridge `RocketmqSink` 直连,与本 starter 无关。

- `@EnableRocketmqStarter` 才装配;官方 `RocketMQAutoConfiguration` 默认被排除。扩展点登记在 `META-INF/spring.factories`。
- 开关 `rocketmq.enabled`(缺省开)。设 `false` 时 `RocketmqEnvironmentPostProcessor` 把 `rocketmq.name-server` 覆盖为 `"false"`,
  让按 name-server 条件挂载的业务组件也不注册。开着但地址为空,启动抛 `RocketmqMisconfiguredException`。
- `RocketmqTemplate` 把 `ContextUtil.getLocalMap()` 写进消息头 `LOCAL_MAP`(超 8KB 只告警);`getRaw()` 不注入。
- 租户消费者继承 `AbstractTenantAwareRocketmqListener<T>`。header 缺失或损坏时**用空上下文继续消费**,依赖租户的要自己校验。
- 装配后 `mqClientApiTimeout` 统一为 10s。

---

> 📌 **最后核对**:2026-12-25,商业版 util `0fd2965`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22(重试部分 2026-12-25)。

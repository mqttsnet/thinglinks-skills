# kafka-starter(生产/消费通用装配)

`com.mqttsnet.basic.kafka.*`。装配条件:主类标 `@EnableKafkaStarter`(它 `@Import` 生产/消费两个配置类,`AutoConfiguration.imports` 里没有登记)
+ classpath 有 spring-kafka + 配了 `spring.kafka.bootstrap-servers`。bean 都带 `@ConditionalOnMissingBean`(多数按 bean 名),业务可覆盖。
商业版 cloud 里标了 `@EnableKafkaStarter` 的是 mqs、rule、broker 三个服务。

## 生产侧 bean

| Bean | 作用 |
| --- | --- |
| `thingLinksKafkaTemplate`(KafkaTemplate) | 自动 attach 发送回调;`setAllowNonTransactional(true)`——即便工厂配了事务前缀,事务外普通 send 也按非事务发送,不会抛 `No transaction is in process` |
| `KafkaProducerService` | 业务统一入口,两个重载(见下) |
| `KafkaSendResultHandler`(ProducerListener) | 成功只打 **debug**(防高 TPS 日志洪峰);失败 **每秒最多一条 error**,只含异常类型与 message,附累计 `failTotal` / `sinceLastLog`,堆栈要把本类调到 DEBUG 才输出 |
| `KafkaTransactionManager` | **仅当**配了 `spring.kafka.producer.transaction-id-prefix` 才装配 |

## 发送规范(硬规则)

```java
// 无序场景(粘性分区随机落盘)
kafkaProducerService.thingLinksKafkaTemplateSendMsg(topic, msg);
// 按实体保序:同 key 同分区。设备消息一律用 clientId / deviceIdentification 作 key
kafkaProducerService.thingLinksKafkaTemplateSendMsg(topic, key, msg);
```

- 返回 `CompletableFuture<SendResult>`;**主链路禁止 `.get()/join()`** 同步等待(等于把异步发送变同步阻塞)。
- 投递语义 = **at-most-once 旁路**(失败仅回调记日志);要不丢需业务自建 outbox/重投。
- 旁路失败不得阻断主路:producer 配 `properties.max.block.ms`(Nacos 模板基线 1000)——buffer 满/集群不可用时 send() 默认阻塞 60s,会拖死上行线程。

## 事务策略(防回潮)

事务是 **opt-in**:配 `transaction-id-prefix` 才开。开了的代价 = 强制 `acks=all` + `max.in.flight≤5` + 每次 send 走事务协调器,吞吐大降;事件投递场景**不要配**。

## 生产参数基线(Nacos `kafka.yml`,两条线模板相同)

`acks=1` · `retries=3` · `enable.idempotence=false` · `compression-type=lz4` · `batch-size=64KB` · `buffer-memory=128MB` · `linger.ms=20` ·
`max.in.flight.requests.per.connection=16` · `max.block.ms=1000` · `delivery.timeout.ms=30000` · `request.timeout.ms=15000`。
消费侧:`enable-auto-commit=false`、`max-poll-records=500`、`max-poll-interval=60s`、`CooperativeStickyAssignor`;`listener` 见下节。
⚠️ 该组合下重试存在**乱序窗口**;按设备保序依赖"带 key + 分区内"语义,跨重试严格序需 `in.flight=1`(吞吐换序,默认不做)。

## 消费侧

`KafkaConsumerAutoConfiguration`:并发 / AckMode / poll 超时 / 批量监听取 `spring.kafka.listener.*`(基线 `concurrency=16`、`manual_immediate`、批量监听);`KafkaListenerLoggingErrorHandler`(bean `myKafkaListenerErrorHandler`)统一日志。

`kafkaCommonErrorHandler`(`DefaultErrorHandler` + `DeadLetterPublishingRecoverer`):

- 退避 `ExponentialBackOff(1000, 2.0)`,单次间隔上限 30s,总时长上限 60s(即 1s→2s→4s→…,累计超 60s 停);耗尽后投 `<原 topic>.DLT`,**分区号与原记录相同**(DLT topic 分区数不能少于原 topic)
- 总重试时长要小于 `max-poll-interval`(模板 60s),否则重试期间消费者会被踢出组
- `IllegalArgumentException` / `NullPointerException` 不重试,直接进 DLT
- 容器里拿不到 `KafkaTemplate` 时退化为「重试后打日志并跳过 offset」,不投 DLT

---

> 📌 **最后核对**:2026-12-19,对照商业版 `thinglinks-util-pro` `thinglinks-kafka-starter` 与商业版 / 开源版 cloud 的 `docs/config/nacos/DEFAULT_GROUP/kafka.yml`。

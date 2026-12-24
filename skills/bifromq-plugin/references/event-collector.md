# 事件采集

> 官网:[消息主题参考](https://thinglinks.mqttsnet.com/develop/reference/kafka-topic.md)、[消费设备事件](https://thinglinks.mqttsnet.com/develop/integration/device-event.md)、[BifroMQ 插件](https://thinglinks.mqttsnet.com/develop/extend/bifromq-plugin.md)。本篇只写官网没有的代码细节。

`BifromqEventCollectorPluginEventProvider implements IEventCollector`。

## `report()` 路径

- broker 在 `report()` 返回后复用事件对象,所以先 `clone()`,并在 broker 线程读好 `hlc()` / `utc()` 再入 `TaskQueue`。worker 里不要读原对象。
- `TOPIC_MAP` 与 `EventProcessorFactory` 各登记同一批 29 种事件(工厂 Javadoc 仍写 27)。没登记的丢弃:`DELIVERED`、`PUB_ACKED`、
  `MATCHED` 等高频事件每条白白打一个 `INFO` 加一个 `WARN`;`OUT_OF_TENANT_RESOURCE`、`OVERFLOWED` 等也丢。
- 消息体 `eventType`:`CONNECT` / `DISCONNECT` / `KICKED` / `CLOSE`(18 种被动断开)/ `SUBSCRIBE` / `UNSUBSCRIBE` / `PUBLISH` /
  `DISPATCH_ERROR` / `PING`;认证失败和会话起止三类是空串。
- `mqtt.client.unauthorized`、`mqtt.session.start` / `stop` **没有 `.topic` 后缀**,改名要同步改 mqs 审计消费者。
  前缀 `KAFKA_TOPIC_PREFIX = "mqtt"` 是跨服务协议常量,`product-config.sh check` 会校验它和 `topic("suffix")` 写法。
- key 为 clientId;64 个 worker 会打乱顺序,下游只能按 `eventHlc` 排序。`aclRule` 随每条客户端事件进 Kafka,按敏感数据对待。

## ⚠️ `DISTED` 带多条消息

- **开源版 1.5.0**:处理器把一次 `Disted` 事件的多条消息写进同一个 `HashMap`,只发出内容不确定的一条,**其余上行丢失**。
- **商业版 1.0.9**:`AbstractEventProcessor.buildEventDataList` 允许一个事件发多条,`DistedEventProcessor` 按消息逐条顺序发,多条记录共享 `reqId`。

`payload`(Base64)和 `payloadHex` 各带一份。

## Producer 配置

两套默认值不一样(`KafkaMessageSender` 先套 Java 默认,再用生效配置里显式写的字段覆盖):

| | Java `applyProductionDefaults` | 打包的 `classpath:/config.yaml` |
| --- | --- | --- |
| `acks` / 幂等 | `1` / false | `all` / true |
| `linger.ms` / `batch.size` | 20 / 131072 | 50 / 16384 |
| 压缩 / 缓冲 | lz4 / 256 MiB | snappy / 32 MiB |

`standalone.yml` 里一旦有 `eventCollectorConfig`,就整段替换打包配置,**没写的字段回到左列**。
`transactionIdPrefix`、序列化器字段解析了但不生效。SASL 协议必须同时给 `sasl.jaas.config`。

## 可靠性边界

`TaskQueue` 是 64 个 worker + **无界队列**(过载只涨内存);`close()` 用 `shutdownNow()` 丢弃排队事件;发送失败只打 `ERROR`,
没有本地 outbox。不要说端到端不丢。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(两版 Java 源码相同),`DistedEventProcessor` 与合入状态 2026-12-22 复查。

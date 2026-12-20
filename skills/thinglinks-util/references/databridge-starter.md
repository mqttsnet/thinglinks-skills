# databridge-starter(北向桥接通用层)

`com.mqttsnet.basic.databridge.*`。cloud 侧 `rule-biz-bridge`(桥接规则引擎)的 SPI 底座;`DatabridgeAutoConfiguration` 登记在 `AutoConfiguration.imports`。开关:`thinglinks.databridge.enabled`(缺省开,`DatabridgeAutoConfiguration`);全部 bean `@ConditionalOnMissingBean`,业务可替换任一实现。

## SPI

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `Sink` | `ConnectorType supports()`;`SendResult send(ConnectorPayload, ConnectorConfig)`;`boolean testConnection(ConnectorConfig)`;`void close(ConnectorConfig)` | 出方向:一个目标协议一个实现 |
| `Source` | `supports()`;`void start(ConnectorConfig, Consumer<SourceMessage>)`;`void stop(String identifier)`;`testConnection(...)` | 入方向:回调式投递 |
| `Serializer` | `String name()`;`byte[] serialize(Object)`;`<T> T deserialize(byte[], Class<T>)` | `name()` 与 `ConnectorConfig.getSerialization()` 匹配 |

`SinkErrors` 不是接口,是 `spi` 包里的工具类:`causeChain(Throwable)` 把异常链(最多 8 层)拼成一段文字,各 Sink 的失败日志用它输出根因;`SendResult.fail(e, costMs)` 另行携带异常。

发现机制:`ConnectorRegistry(List<Sink>, List<Source>, List<Serializer>)` —— **Spring 注入全部 bean,按 `supports()` 返回的 `ConnectorType` / 序列化名建索引**;新增实现 = 写实现类 + 注成 bean,零改注册代码。连接复用走 `ConnectionPoolManager`。

## 内置覆盖矩阵

- **Sink ×17**(与 `ConnectorType` 一一对应):JDBC 族 7 个共用 `AbstractJdbcSink`(mysql / postgresql / clickhouse / dm / kingbase / iotdb / tdengine)· InfluxDB v2 单独实现(influxdb-client,Line Protocol)· MQ 族(kafka / rocketmq / rabbitmq / pulsar / mqtt)· http / webhook / redis / mongodb
- **Source ×3**:http / kafka / mqtt
- **Serializer ×4**:json / string / binary / avro
- 命名常量:`BridgeNamingConstant`;模型:`ConnectorConfig` / `ConnectorType` / `ConnectorPayload` / `SourceMessage` / `SendResult`

## 扩展一个新 Sink(最短路径)

1. 在 `ConnectorType` 加枚举值,实现 `Sink`,`supports()` 返回它;
2. 声明为 Spring bean(或在业务侧 @Bean 覆盖同 type 默认实现);
3. cloud 侧桥接规则选择该 ConnectorType 即生效——路由、序列化、执行轨迹(`rule_bridge_execution_trace` / `rule_bridge_execution_step`,trace 表按 `(trace_id, bridge_rule_id)` 唯一防 MQ 重投)由 cloud 引擎层处理。

---

> 📌 **最后核对**:2026-12-19,对照商业版 `thinglinks-util-pro` `thinglinks-databridge-starter`(与开源版逐字相同)与 cloud `thinglinks_base.sql` 的桥接轨迹表。

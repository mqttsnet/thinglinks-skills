# tds-starter 与扩展库(时序库)

> 官网:[设备影子与时序数据](https://thinglinks.mqttsnet.com/develop/business/iot/timeseries.md)。本篇只写官网没有的代码细节。

`com.mqttsnet.basic.tds.*` 只做超表/子表/字段的 SQL 构造与类型映射;落库在 cloud `DeviceDataProcessingService`。

## 驱动

`clickhouse-jdbc` 0.9.0、`iotdb-jdbc` 2.0.8、`taos-jdbcdriver` 3.8.3,由 `thinglinks-databases` **非 optional** 依赖
(optional 不会传到业务服务,运行期 `ClassNotFoundException`)。

## 建库选项按引擎分开

`DatabaseProperties.ExtendSqlParameters`(`thinglinks.database.extend-sql-parameters`):`tdengine-` / `clickhouse-` /
`iotdbCreateDatabaseOptions`。cloud `DynamicDataSourceServiceImpl.extendCreateDatabaseOptions` **按扩展库 URL 判定**用哪项
(认不出按 TDengine)。⚠️ 整段不配时字段是 `null`,TDengine 拿不到 `precision 'ns'`,模板里这段要保留。

## IoTDB

- server 端 `timestamp_precision` 必须先设为 `ns`,否则写入报 `701 The timestamp is unexpectedly large`,不要去改建库选项。
- JDBC URL **必须带 `?sql_dialect=table`**,缺了连的是树模型。控制台数据源页的 URL 后缀要人工填,漏填无提示。

## 平台自己加的行字节上限

`validateRowBytes`(商业版在 `ProductSuperTableBuilder`,开源版在 `ProductVersionPublishOrchestrator`)累加一个服务的字段字节数,超过 `TdSchemaInspector.TD_ROW_MAX_BYTES`
(65531,NCHAR 每字符按 4 字节)抛 `BizException`。**三种引擎一视同仁**,换 ClickHouse 不解除;后端若放开,前端百分比与告警色要同步改。

## 改引擎或类型时的坑

- `DbPlusUtil`(core)认 `mysql` / `taos-rs` / `taos-ws` / `clickhouse` / `ch` / `iotdb` / `dm` / `sqlserver` 等;不在清单里的 URL 在 `addSystem`
  抛 `Invalid JDBC url.`,现象是**新建租户失败**。
- `TdDataTypeEnum.DATA_TYPE_MAPPING` 键统一小写,手补别名也要小写;变长类型带不带长度由类型的 `quoted` 决定。
- 商业版写入前用 `TdDataTypeEnum.tryConvert(值, 最大长度)` 按类型转换,转不了返回空,只丢这一个属性;`convertValue` 转不了时返回原字符串,写库才报错。
- 标签列名一律取 `TdsConstants` 常量:ClickHouse / IoTDB 的 `INSERT` 要写列名,手写字面量在 TDengine 上不炸,切引擎才炸。

---

> 📌 **最后核对**:2026-12-25,商业版 util `0fd2965`、cloud `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

# 设备数据落库与影子(代码)

> 官网:[设备影子与时序数据](https://thinglinks.mqttsnet.com/develop/business/iot/timeseries.md)、[属性上报](https://thinglinks.mqttsnet.com/develop/mqtt/property-report.md)、[设备消息链路](https://thinglinks.mqttsnet.com/develop/business/iot/device-message.md)。本篇只写官网没有的代码细节。

入口 `DeviceDataProcessingServiceImpl.processDeviceDataReport(TopoDeviceDataReportParam)`(`thinglinks-mqs-biz/.../mqs/service/impl`),一次上报组一个批量写入计划。

## 写入链路与日志锚点

- 版本:`device.boundProductVersionNo`;为空取灰度稳定版或 `activeVersionNo`,并**异步回写** device 表(`[boundProductVersionNo-backfill]`)。都拿不到记 error `boundProductVersionNo cannot be resolved` 并跳过。
- 物模型缺失:warn `Product Model not found (cache + DB miss)`;`productType` 为空也跳过。
- 服务不在该版本物模型(含停用):debug `reported service is not present in product model`。
- 超表名 `ProductTdsNamer.superTableName(...)`(版本为空抛 `BizException`;javadoc 仍写「走老命名」,以代码为准),子表 `TdsUtils.subTableName`;`ts` 取 `DateUtils.nanosecondStampL()`。
- 一次 `tdsApi.batchInsertTableData`;失败上抛 `batch insert table data failed`,记录直投 DLT(见 [uplink-pipeline.md](uplink-pipeline.md))。
- 写成功后才跑 `DeviceDataReportPostProcessor` 链;默认实现发 `THING_MODEL` 事件(场景联动、桥接),受 `thinglinks.mqs.bridge.enabled` 控制。

## 影子读取

- `DeviceShadowServiceImpl.queryDeviceShadow`:版本取入参 `versionNo` ?: `boundProductVersionNo`(都没有返回空对象)→ 每服务 `tdsApi.getDataInRangeOrLastRecord`。
- 不带时间:TDengine `select last(*)`(`TDengineManager` 把列标签归一回原名),CH / IoTDB 逐列最新;`ts` 是最近一次上报时间。
- 从没上报返回空列表(`TdsServiceImpl.dropEmptyAggregateRow` 丢掉 1970 行)。
- Redis 的 `def_device_data_collection_pool` 只剩常量,已不写。

## 表不存在排查

- 写入报表不存在 = 超表没建(超表只由版本发布建):查 `product_publish_record` 的 `ddl_summary` / `failed_reason`,见 [product-version-publish.md](product-version-publish.md)。
- CH / IoTDB **没有子表对象**,按 `device_identification` 区分(CH 另登记子表寻址索引);IoTDB 报 `550: Table … does not exist`。
- **切换引擎后**存量产品要各重新发布一次版本,否则全部上报失败。IoTDB 运维客户端要用 `sql_dialect=table`,不要和数据桥接 IoTDB 连接器(树模型)共用 URL。见 [`tds-extend-db`](../../../thinglinks-util/references/tds-extend-db.md)。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(两版一致),官网比对 2026-12-22。

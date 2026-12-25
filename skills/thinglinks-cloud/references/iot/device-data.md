# 设备数据落库与影子(代码)

> 官网:[设备影子与时序数据](https://thinglinks.mqttsnet.com/develop/business/iot/timeseries.md)、[属性上报](https://thinglinks.mqttsnet.com/develop/mqtt/property-report.md)、[设备消息链路](https://thinglinks.mqttsnet.com/develop/business/iot/device-message.md)。本篇只写官网没有的代码细节。

入口 `DeviceDataProcessingServiceImpl.processDeviceDataReport`(`thinglinks-mqs-biz`),一次上报组一个批量写入计划。

## 写入链路与日志锚点

- 版本:`device.boundProductVersionNo`;为空取灰度稳定版或 `activeVersionNo`,并**异步回写** device 表(`[boundProductVersionNo-backfill]`)。都拿不到记 error `boundProductVersionNo cannot be resolved` 并跳过。
- 物模型缺失:warn `Product Model not found (cache + DB miss)`。服务不在该版本物模型(含停用):debug `reported service is not present in product model`。
- 商业版 1.0.9 逐个属性校验类型和长度,只丢不合法的那个,记到设备动作(`UplinkRejectReason.PROPERTY_INVALID`);表名不合法的设备只丢该条(warn `invalid table name`)。开源版 1.5.0 一个值写不进,整批失败。
- 超表名 `ProductTdsNamer.superTableName(...)`,子表 `TdsUtils.subTableName`。`ts` 是入库时间,设备填的采集时间在 `event_time`。
- `TDengineMapper.xml` 写入语句的 `VALUES` **必须写在一行**:折行后 `event_time` 后面的负数会被当成时间运算,整条丢失(`0x216`)。
- 商业版经 `DeviceDataBatchWriter` 写入:同一企业同时到达的上报合并成一次(最多约 500 行),合并写失败就各自重写(warn `[device-data] 合并写入失败`),一条坏数据不影响别人。TDengine 按超级表写,**升级要先更新 tds 再更新 mqs**。
- 写入接口 `tdsApi.batchInsertTableData`;失败上抛 `batch insert table data failed`,记录直投 DLT(见 [uplink-pipeline.md](uplink-pipeline.md))。
- 写成功后才跑 `DeviceDataReportPostProcessor` 链;默认实现发 `THING_MODEL` 事件(场景联动、桥接),受 `thinglinks.mqs.bridge.enabled` 控制。

## 影子读取

`DeviceShadowServiceImpl.queryDeviceShadow`:版本取入参 `versionNo` ?: `boundProductVersionNo`(都没有返回空对象),再逐服务查时序库;不带时间时各列独立取最新非空值。

- **商业版 1.0.9**(`tdsApi.queryShadow`):
  - 补传的旧数据不会顶掉新值:入库比采集晚 1 秒以上的属性,再到之前 10 分钟入库的数据里找采集时间更新的(`ShadowLatest`)。
  - 时间范围默认按入库时间,`timeField=event_time` 按采集时间;明细最多 5000 行(`echoTruncated`)。更长的用 `/deviceShadow/queryPropertyTrend`(31 天)。
  - 读取失败时照常返回物模型,原因在各服务的 `queryError`;要直接报错用 `requireDeviceShadow`。
  - ⚠️ 表不存在也按「没上报过」返回空,**影子为空不能排除超表没建**。时序查询仍报错,除非传 `emptyIfTableMissing`。
- **开源版 1.5.0**(`getDataInRangeOrLastRecord`):按入库时间取最新,补传的旧数据会成为最新值;区间明细没有条数上限。

## 表不存在排查

- 写入报表不存在 = 超表没建(超表只由版本发布建):查 `product_publish_record` 的 `ddl_summary` / `failed_reason`,见 [product-version-publish.md](product-version-publish.md)。
- CH / IoTDB **没有子表对象**,按 `device_identification` 区分(CH 另登记子表寻址索引);IoTDB 报 `550: Table … does not exist`。
- **切换引擎后**存量产品要各重新发布一次版本,否则全部上报失败。数据桥接的 IoTDB 连接器是树模型,不要共用 URL。见 [`tds-extend-db`](../../../thinglinks-util/references/tds-extend-db.md)。

---

> 📌 **最后核对**:2026-12-25,商业版 `e791790da`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

# 设备数据落库 + 设备影子

入口 `DeviceDataProcessingServiceImpl.processDeviceDataReport(TopoDeviceDataReportParam)`(`thinglinks-mqs-biz/.../mqs/service/impl`)。`DeviceDatasHandler` 解密、解析标准信封后调它;自定义 `TopicHandler` 也可复用(见 `topic-handler.md`)。两版一致。

## processDeviceDataReport:一次上报 = 一个批量写入计划

1. **逐设备解析上下文**(保持上报顺序,依赖租户上下文):
   - 设备缓存 `linkCacheDataHelper.getDeviceCacheVO(deviceId)`,查不到跳过该设备(debug 日志);
   - **版本**:取 `device.boundProductVersionNo`;为空才兜底 —— 灰度态取 `product.previousFullVersionNo`,否则 `activeVersionNo`,并**异步回写** device 表(日志 `[boundProductVersionNo-backfill]`)。都拿不到 → error `boundProductVersionNo cannot be resolved`,跳过;
   - **物模型** `resolveProductModelByVersionNo(productId, 版本)`(灰度时读旧版本快照,与影子同口径);缺失 → warn `Product Model not found (cache + DB miss)`;`productType` 为空同样跳过。
2. **逐服务生成写入项**:上报的 `serviceCode` 不在该版本物模型里(含**停用**的服务 —— 运行时物模型只保留启用服务)、或没有任何属性命中 → 跳过;只取物模型里定义且本次值非 null 的属性列,列类型按属性 `datatype` 映射(见 `thing-model.md`)。
   - 超表名 `ProductTdsNamer.superTableName(产品类型描述, productIdentification, 版本, serviceCode)` = `{common|gateway|unknown}_{产品标识}_{版本号}_{服务编码}`(版本为空直接抛 `BizException`,不回落无版本命名;该方法 javadoc 仍写着「为空走老命名」,以代码为准);子表名 `TdsUtils.subTableName(超表, deviceId)` = `{超表}_{设备}`;Tag `device_identification`(BINARY 64)。
   - 列:`ts` = 写入时刻纳秒(`DateUtils.nanosecondStampL()`),`event_time` = 报文 `eventTime` 转纳秒(缺失取 `ts`),其后是属性列。
3. **一次 `tdsApi.batchInsertTableData(...)`** 提交整批,写入用 `USING/TAGS`:TDengine 子表不存在时首写自动建。
   - **失败会上抛**(`batch insert table data failed`)→ bus 消费端(`AbstractProtocolKafkaInboundConsumer`)把这条记录**直接自投 `<源 topic>.DLT`** 后再 ACK;DLT 投递也失败才退回容器重试。不会静默 ACK 丢数据,也没有先重试几次再进 DLT 这一步。
4. **写入成功后**才触发后置处理器链 `DeviceDataReportPostProcessor`:默认 `DataReportDeviceEventPostProcessor` 把物模型结构化结果以 `THING_MODEL` 形态发到 Kafka `thinglinks-device-event`(场景联动与桥接消费,见 `scene-linkage.md`);受 `thinglinks.mqs.bridge.enabled`(`MqsBridgeProperties`,默认 true,可运行期刷新)控制;关掉后场景联动也收不到 `THING_MODEL` 事件。处理器异常只 warn。

## 设备影子 = 时序库最新值(无独立影子表,也不再写 Redis 采集池)

- **读**:`DeviceShadowServiceImpl.queryDeviceShadow` → 版本路由(入参 `versionNo` ?: `device.boundProductVersionNo`)→ 每个服务 `tdsApi.getDataInRangeOrLastRecord(子表, start, end)` → 按物模型组装 `ProductResultVO`。
- **不带时间范围 = 每列各自最新的非空值**:TDengine 走 `select last(*)`(列标签 `last(x)` 由 `TDengineManager` 归一回原列名),ClickHouse / IoTDB 走等价的逐列最新聚合。所以一行影子里的各属性**可能来自不同的上报**,`ts` 是最近一次上报的时间,不代表每列都来自这次上报。
- 从没上报过的设备,时序查询返回**空列表**(`TdsServiceImpl.dropEmptyAggregateRow` 丢掉空集合聚合回来的那行 1970 记录),影子里该服务的 `echoList` 为空、属性值为空,不是一条 1970 的记录。设备没有绑定版本(且入参没给 `versionNo`)时整个影子返回空对象。
- 带 `startTime` / `endTime`(19 位纳秒,成对,controller 限制跨度 ≤60 分钟)= 区间内各行按 `ts` 倒序。
- `def_device_data_collection_pool` 只剩常量定义,上报链路已不写;Redis 里仍在用的是 link 维护的**设备动作池** `def_device_action_collection_pool`(Sorted Set,24h,给场景联动的设备动作触发取值),它不是影子。

## 表不存在排查

- `insert … failed` / 表不存在 = 该版本服务的**超表未建** → 重新发布产品版本(建表 DDL 全绿,见 `thing-model.md` / `product-version-publish.md`)。超表只由版本发布建。
- TDengine 的子表按 `USING/TAGS` 首写自动建;ClickHouse / IoTDB **没有子表对象**,设备靠 `device_identification` 区分,数据直接写进超表对应的那张表(CH 另登记子表寻址索引)。三种引擎下超表缺失都会写失败,IoTDB 报 `550: Table … does not exist`。
- 先看该版本的发布记录:`product_publish_record` 为 FAILED 时 `ddl_summary` / `failed_reason` 会写明哪张超表没建成;兜底任务会在重试上限内重跑(见 `product-version-publish.md`)。
- **切换扩展库引擎后**(TDengine / ClickHouse / IoTDB),新引擎里一张超表都没有,存量产品必须**各重新发布一次版本**,否则上报全失败、历史查询报表不存在。IoTDB 运维客户端要用表模型方言(`sql_dialect=table`),不要与数据桥接 IoTDB 连接器(树模型)共用 URL。引擎差异见 `thinglinks-util` skill 的 `tds-extend-db.md`。
- 服务被跳过但无报错:看 debug 日志 `reported service is not present in product model`(服务编码与该版本物模型不一致、服务被停用,或设备绑定的是旧版本)。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`,含 `a56a617be` / `af17fbd7f` 最新记录、`686f9f4cb` / `08ef998bf` IoTDB 写入与区间投影)mqs / mqs-biz-bus / tds / link(影子)与 `thinglinks-util-pro` tds-starter;开源版 `thinglinks`(`feature/202612_v1.5`)对应源码相同。

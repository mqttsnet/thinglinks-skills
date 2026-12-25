# 产品版本发布编排(代码)

> 官网:[产品、物模型与版本机制](https://thinglinks.mqttsnet.com/develop/business/iot/thing-model.md)、[产品管理](https://thinglinks.mqttsnet.com/guide/product.md)。本篇只写官网没有的代码细节。

相关:建表限制见 [thing-model.md](thing-model.md),缓存见 [cache.md](cache.md),OTA 切版本见 [ota.md](ota.md)。

## 代码位置(`thinglinks-link`)

| 关注点 | 类 |
| --- | --- |
| 接口 `/productVersion` | `ProductVersionController`(`listByProduct` / `currentDraft` / `detailByVersionNo` / `publish` / `rollback` / `purgeHistory` / `diff` / `statistics`) |
| 受理 | `ProductVersionServiceImpl`(商业版另有 `activatePublishedVersion` / `markPublishFailed`) |
| 编排 | `productversion/publish/orchestrator/ProductVersionPublishOrchestrator`(`runPublish` / `runRollback` / `runPurge`);入口监听 `ProductVersionSchemaSyncListener`(AFTER_COMMIT,`linkDefaultExecutor`) |
| 建表结构与校验 | 商业版 `publish/schema/ProductSuperTableBuilder`;开源版在编排类里 |
| 改绑策略 | `publish/strategy/{Full,Canary,Shadow}DeviceRebindStrategy`、`DeviceRebindStreamer` |
| 草稿维护 | `ProductSnapshotMaintainer` 监听 `ProductModelChangedEvent` |

`publish` 把当前 DRAFT 行原地升级(`version_no` 在草稿创建时就已分配),再建新草稿。

## 何时切换版本(两版不同)

| | 商业版 1.0.9 | 开源版 1.5.0 |
| --- | --- | --- |
| 受理时 | 版本置 `PUBLISHING`(6),产品当前版本不变;行字节超限、服务全停用、灰度没选设备当场拒绝;上一次发布或回滚没完成(1 小时内)也拒绝 | 版本直接置为目标状态,产品当前版本已切到新版本 |
| 建表全部成功 | `activatePublishedVersion` 切换 → 刷缓存 → 改绑 | 刷缓存 → 改绑 |
| 建表失败 | 版本置 `PUBLISH_FAILED`(7),产品和设备继续用原版本 | 产品已指向没有表的版本,设备未改绑;全量发布时新设备会绑到它 |

两版的 `runPublish` 都是:读 `product_snapshot_json`(缺失直接 `markFailed`)→ 逐服务建超表并反查结构,写 `ddl_summary` → **任一失败就停**,等兜底重跑 → 结果写 `canary_result_json` → `markSuccess`。缺租户上下文或异步异常也 `markFailed`。

## 改绑

- FULL:`streamFull` 按主键游标分页(2000)`bulkRebindByIds`。策略缺失回退 FULL。
- CANARY:只按名单改绑,命中网关带上**同产品**子设备。百分比灰度已删除,`StrategyResultDTO.CanaryResult.percent` 是历史残留。
- SHADOW:恒返 0,不切产品当前版本;靠 `switchBoundProductVersion` 切流。

## 回滚、归档与灰度指针

- 回滚只改绑绑在回滚前版本上的设备(`bulkRebindByProductAndVersion`),结果写 `remark`。
- 商业版只能回滚到发布过且没归档的版本;还有设备绑定时不能归档,删表前再查一次。⚠️ 开源版 1.5.0 两项都不检查:别回滚到草稿或已归档版本,归档前先看 `GET /device/versionDistribution/{productIdentification}`。
- 归档都拒绝当前版本和灰度稳定版。
- `product.previous_full_version_no`:灰度发布时记下原版本,全量 / 回滚清空。清空必须走 `ProductManager.clearPreviousFullVersion`(`updateById` 写不掉 null)。
- 商业版删除产品可带 `deleteHistoryData=true` 在后台删超表;没删掉的只在 error 日志里列出表名,没有重试。

## 重试

- 整条记录幂等重跑,不做分项续跑。商业版重跑前先看是否又发布或回滚过(`findLatestSwitch`),是就标失败不再继续。
- 扫描:RUNNING 回溯 24h(超 1h 判卡死 `markFailed`,不再重试);FAILED 只捞 1h 内;每状态限 100。
- 上限:发布取用户配置 1~10(缺省 3),回滚 / 归档按 3。
- 任务 `flushProductVersionPublishRetryJobHandler` 在 iot-executor 进程内直接跑编排代码,**调度中心没建就没人重跑**(见 `../system/job-scheduling.md`)。⚠️ 开源版 1.5.0 的 iot-executor 在进程内访问时序库,默认配置又不给它建时序连接池,重跑会失败,要重新发布。
- `product_publish_record` 没有 `publishStrategy` 列,重跑时从 `product_version` 反查。`intent` PUBLISH / ROLLBACK / PURGE_HISTORY;`status` 0 执行中 / 1 成功 / 2 失败。

---

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

# 产品版本发布编排(代码)

> 官网:[产品、物模型与版本机制](https://thinglinks.mqttsnet.com/develop/business/iot/thing-model.md)、[产品管理](https://thinglinks.mqttsnet.com/guide/product.md)。本篇只写官网没有的代码细节。

相关:建表限制见 [thing-model.md](thing-model.md),缓存见 [cache.md](cache.md),OTA 切版本见 [ota.md](ota.md)。

## 代码位置(`thinglinks-link`)

| 关注点 | 类 |
| --- | --- |
| 接口 `/productVersion` | `ProductVersionController`(`listByProduct` / `currentDraft` / `detailByVersionNo` / `publish` / `rollback` / `purgeHistory` / `diff` / `statistics`) |
| 受理 | `ProductVersionServiceImpl`(`publish` / `rollback` / `purgeHistory` / `demoteSupersededCanary` / `resolvePublishMaxRetry`) |
| 编排 | `productversion/publish/orchestrator/ProductVersionPublishOrchestrator`(`runPublish` / `runRollback` / `runPurge`);入口监听 `productversion/event/listener/ProductVersionSchemaSyncListener`(AFTER_COMMIT,`linkDefaultExecutor`) |
| 改绑策略 | `publish/strategy/{Full,Canary,Shadow}DeviceRebindStrategy`、`DeviceRebindStreamer` |
| 草稿维护 | `ProductSnapshotMaintainer` 监听 `ProductModelChangedEvent` |
| 灰度配置 / 结果快照 | `productversion/vo/canary/{CanaryConfigDTO,CanaryGroup}`、`productpublishrecord/vo/result/StrategyResultDTO` |

`publish` 把当前 DRAFT 行原地升级(`version_no` 在草稿创建时就已分配),再建新草稿。

## `runPublish` 顺序

1. 读 `product_snapshot_json`,缺失直接 `markFailed`;
2. 逐服务建超表并 `describeSuperOrSubTable` 反查,结果写 `ddl_summary`(`PublishDdlItemVO`);
3. **任一 DDL 失败 → 不刷缓存、不改设备**,等兜底重跑;
4. 全绿 → `refreshProductModelCache` → 按策略改绑 → 写 `canary_result_json` → `markSuccess`。

缺租户上下文或异步异常也 `markFailed`。行字节超 65531 的异常不在逐项捕获内:`ddl_summary` 不写,原因只在 `failed_reason`,重跑必然再失败。

## 改绑实现

- FULL:`streamFull` 按主键游标分页(2000)小事务 `bulkRebindByIds`。策略缺失回退 FULL。
- CANARY:只按名单 `bulkRebindByIdentificationsIncludingSubDevices`(命中网关带上**同产品**子设备);名单空返 0 只 warn,配置整段缺失抛 `BizException`。
- SHADOW:恒返 0;靠 `switchBoundProductVersion` 切流。
- **百分比灰度已删除**(`CanaryRuleMatcher` 已删,`CanaryConfigDTO` 无 `percent`);`StrategyResultDTO.CanaryResult.percent` 是历史残留。分组在发布时展开成设备标识,`source` / `groups` 只作展示。

## 回滚、清理与灰度指针

- 回滚只改绑绑在回滚前版本上的设备(`bulkRebindByProductAndVersion`),结果写 `remark`。⚠️ **不校验目标版本状态**,别回滚到已归档(超表已 DROP)或草稿版本。
- 清理拒绝当前版本和灰度稳定版,但**不检查设备绑定**;先看 `GET /device/versionDistribution/{productIdentification}`。
- `product.previous_full_version_no`:灰度发布时记下原 `activeVersionNo`(`switchActiveVersionForPublish(..., true)`),全量 / 回滚清空。清空必须走 `ProductManager.clearPreviousFullVersion`(`updateById` 的 NOT_NULL 策略写不掉 null)。
- `demoteSupersededCanary`:被取代的旧版本若仍是 CANARY,降为 PUBLISHED。

## 重试

- 整条记录幂等重跑(`CREATE STABLE IF NOT EXISTS`、改绑同值、`DROP STABLE IF EXISTS`),不做分项续跑。
- 扫描:RUNNING 回溯 24h(超 1h 判卡死 `markFailed`,不再重试);FAILED 只捞 1h 内;每状态限 100。
- 上限:发布取用户配置 clamp 1~10(缺省 3),回滚 / 清理按 3。
- 任务 `flushProductVersionPublishRetryJobHandler`(iot-executor `LinkJob`)→ `/inner/cache/retryProductVersionPublish`,**调度中心没建就没人重跑**,见 `../system/job-scheduling.md`。
- `product_publish_record` 没有 `publishStrategy` 列,重跑时从 `product_version` 反查。`intent` PUBLISH / ROLLBACK / PURGE_HISTORY;`status` 0 执行中 / 1 成功 / 2 失败。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(两版 link 一致),官网比对 2026-12-22;子设备同产品条件另对照商业版 `b270f47e0` `DeviceManagerImpl`。

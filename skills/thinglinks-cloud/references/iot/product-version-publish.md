# 产品版本发布编排(策略 / 灰度名单 / 重试)

物模型版本发布的执行层:解快照 → 建时序超表 → 刷物模型缓存 → **按策略改绑设备** → 回写发布记录。入口 `ProductVersionPublishOrchestrator`(`thinglinks-link-biz/.../productversion/publish/orchestrator`),三种生命周期动作统一收口:`runPublish` / `runRollback` / `runPurge`。

> 建表细节(超表 schema / Tag / 字节上限)见 `iot/thing-model.md`;物模型缓存按版本号见 `iot/cache.md`;升级包驱动的设备版本迁移见 `iot/ota.md`。

## 版本行与草稿

- `product_version` 一行一个版本:`version_no`(雪花 ID 串,**草稿创建时就已分配**)、`version_status`(`ProductVersionStatusEnum`:0 草稿 / 1 已发布 / 2 灰度中 / 3 影子 / 4 已回滚 / 5 已归档)、`product_snapshot_json`、`publish_strategy`(0 FULL / 1 CANARY / 2 SHADOW)、`canary_config_json`。
- 物模型 CRUD 只刷新当前 DRAFT 的快照(`ProductSnapshotMaintainer` 监听 `ProductModelChangedEvent`);`publish` 把这条 DRAFT **原地升级**为目标状态,再起一条新 DRAFT(快照拷贝自刚发布的版本)。
- 产品上的指针:`product.active_version_no`(当前生效)、`product.previous_full_version_no`(灰度期稳定版,见下文)。

## 编排器入口与执行流

`ProductVersionPublishOrchestrator.runPublish(ProductVersionLifecycleEventSource)`(返 `boolean`):
1. `findByProductIdentificationAndVersionNo` 取版本行 → 反序列化 `product_snapshot_json` → `ProductSnapshotVO`;快照缺失直接 `markFailed`;
2. 逐 service `ProductTdsNamer.superTableName(...)` → `tdsFacade.createSuperTableAndColumn` → `describeSuperOrSubTable` 反查真实 schema(create + describe 作为一个整体,任一步失败该项失败),每个 service 一条 `PublishDdlItemVO`(含 success / errorMsg / durationMs / 真实列与行字节),`attachDdlItems` typed 写 `ddl_summary`;
3. **任一 DDL 失败 → 不刷缓存、不改设备、`markFailed`**,等兜底 job 幂等重跑到全绿才闭环(此时刷缓存会让设备改绑到一个缺表的版本);
4. DDL 全绿 → 先 `refreshProductModelCache`(确保新版本 entry 就绪)→ `rebindDevices(...)` 按策略改绑 → `attachStrategyResult` 写策略快照 → `markSuccess`。

> 触发口径:`ProductVersionServiceImpl.publish`(`@Transactional`)落 `RUNNING` 记录 + 发 `publishPublished` 事件;`ProductVersionSchemaSyncListener`(`@TransactionalEventListener(AFTER_COMMIT)`,线程池 `linkDefaultExecutor`)异步跑 `runPublish`,缺租户上下文直接 `markFailed`、异步异常也 `markFailed`。兜底 job 跑同一份 `runPublish`(见"重试")。**事件入口与 job 共享逻辑** = 幂等可重跑的前提。

> ⚠️ 行字节超 65531 时 `validateRowBytes` 抛的 `BizException` 不在逐项捕获范围内:本次 `ddl_summary` 不写,整条记录直接 FAILED,原因在 `failed_reason`;兜底重跑也必然再失败 —— 要缩短字符串属性的 `maxlength` 后重新发布。

## 三种发布策略(`publish/strategy`)

按 `publishStrategy` 路由到 `DeviceRebindStrategy` 实现(`rebind(productIdentification, newVersion, canaryConfigJson)` 返改绑数);构造时 List→`EnumMap`,缺失策略回退 FULL。

| 策略 | 实现类 | 改绑行为 | 产品指针 |
| --- | --- | --- | --- |
| **FULL** | `FullDeviceRebindStrategy` → `DeviceRebindStreamer.streamFull` | **游标分批流式改绑**:`listRebindCursorPageByProduct` 按主键游标翻页(恒定内存)、有界 IN(PAGE_SIZE 2000)、小事务 `bulkRebindByIds`(按本批设备标识失效缓存),无全表锁 / OOM | 切到新版本,清 previous |
| **CANARY** | `CanaryDeviceRebindStrategy` | 取 `CanaryConfigDTO` 白名单(分组 / 指定设备两种来源拍平成 `deviceIdentifications`)→ `bulkRebindByIdentificationsIncludingSubDevices` **按网关粒度改绑**(命中网关连带子设备,保不变式"子设备版本=所属网关版本");名单空返 0 + warn,配置整段缺失抛 `BizException` | 切到新版本,previous = 切换前 active |
| **SHADOW** | `ShadowDeviceRebindStrategy` | **`rebind` 恒返 0、不改绑任何设备**。只预建超表占位,设备照各自绑定版本写表 ── 启用靠外部 `switchBoundProductVersion` 把设备切到影子版本(见 `iot/ota.md`) | 不切 |

### ⚠️ 灰度已去百分比(percent 移除)

- 灰度**只按明确设备名单**:`CanaryConfigDTO{mode="whitelist", deviceIdentifications, source("group"/"manual" 仅展示), groups:List<CanaryGroup>}`(`thinglinks-link-entity` 的 `productversion/vo/canary`);`CanaryGroup{groupId, groupName, deviceCount}` 冻结发布那刻所选分组。
- **`CanaryConfigDTO` 无 `percent` 字段**;一致性哈希取模的 `CanaryRuleMatcher` 已删除。新设备不再按哈希随机入灰度 ── 灰度跟着名单 / 固件版本走。
- 注意:执行结果快照 `StrategyResultDTO.CanaryResult` 仍残留一个 `percent` 字段(历史 schema,灰度路径不再产出),勿当作仍支持百分比灰度。

## 回滚与历史清理

| 动作 | 入口(`/productVersion/...`) | 同步部分(`ProductVersionServiceImpl`) | 异步部分(编排器) |
| --- | --- | --- | --- |
| 回滚 | `POST rollback` | 目标版本须存在且不是当前生效版;`rollbackActiveVersion` 切指针 + 清 previous;目标行标 PUBLISHED,原 active 行标 ROLLED_BACK | `runRollback`:**只改绑原绑 sourceVersion(回滚前的 active)的设备**到目标版本(`bulkRebindByProductAndVersion`,按产品失效设备缓存),结果写 `remark`;TD 不动;改绑 0 台也算成功 |
| 历史清理 | `POST purgeHistory` | 拒绝清理当前生效版与灰度稳定版(`previousFullVersionNo`);版本行标 ARCHIVED | `runPurge`:逐 service `DROP STABLE`,结果写 `ddl_summary` |

> ⚠️ 历史清理**不检查**是否还有设备绑定在该版本:绑在上面的设备上报会因表不存在而失败。清理前先看 `GET /device/versionDistribution/{productIdentification}`,有设备就先切走(`switchBoundProductVersion`;ARCHIVED 版本本身不能再作为切换目标)。
> 同理,回滚**不校验目标版本状态**(只要求存在且非当前生效版):不要回滚到已归档(超表已 DROP)或草稿(从未建表)的版本。

## 重试:整条记录幂等 rerun

发布异步执行遇服务异常 / JVM 重启会让 `product_publish_record` 卡 `RUNNING` / `FAILED`。兜底 **不做分项部分重试**,而是 `retryRunningRecordsForTenant` 周期扫描后按 intent **整条记录幂等重跑** `runPublish` / `runRollback` / `runPurge`:

- **幂等三件套**:`CREATE STABLE IF NOT EXISTS`(重复建表无副作用)+ 设备 `SET` 改绑到同值幂等 + `DROP STABLE IF EXISTS`,重跑已成功的部分是 no-op,无需 per-item 断点续跑;
- **扫描窗口**:RUNNING 回溯 24h(创建超 1h 仍 RUNNING 判永久卡死 → `markFailed` 不再重试);FAILED 只捞 1h 内新近失败;每状态单次限 100 条;
- **记录级上限**:`rerun` 前查 `retryCount >= maxRetryCount` 则不再实际重跑(保持 FAILED,窗口老化后不再被捞 = 双重兜底),否则 `incrementRetryCount` 后重跑。发布记录的 `maxRetryCount` 取用户配置 **clamp 到 1~10**(`ProductVersionServiceImpl.resolvePublishMaxRetry`,未填 3);回滚 / 清理记录不配,重跑时按缺省 3。
- 兜底是**独立 XXL-Job** `flushProductVersionPublishRetryJobHandler`(iot-executor `LinkJob`,逐租户调 facade `LinkJobHandlerFacade.retryProductVersionPublish(tenantId)` → link `/inner/cache/retryProductVersionPublish`),与缓存预热解耦,任务清单见 `../system/job-scheduling.md`。没在调度中心建这个任务,卡住的记录就没人重跑。

### 发布记录 `product_publish_record`(关键列)

| 列 | 用途 |
| --- | --- |
| `intent` / `status` | `ProductPublishRecordIntentEnum`(PUBLISH / ROLLBACK / PURGE_HISTORY)/ `ProductPublishRecordStatusEnum`(0 执行中 / 1 成功 / 2 失败) |
| `ddl_summary` | DDL 明细数组(`PublishDdlItemVO` JSON:每超表 create + describe 真实 schema 快照、attemptCount、durationMs) |
| `canary_result_json` | **策略执行结果快照** `StrategyResultDTO`(发布那刻冻结,不随后续切流/晋升变):`strategy` + `affectedDeviceCount` + `productTotalAtPublish`(占比基数)+ 灰度补 `CanaryResult{source,groups,deviceIdentifications,targetCount}` / 影子补 `ShadowResult{preBuiltStableCount}` |
| `failed_reason` | 失败原因(DDL 失败汇总 / 异常根因 / 重试超时) |
| `retry_count` / `max_retry_count` | 累计重试数 / 记录级重试上限(1~10,缺省 3) |

> 记录表无 `publishStrategy` 列 ── 兜底 `reconstructEventSource` 从 `product_version` 反查策略。

## 灰度期稳定版 `previousFullVersionNo`

灰度发布时把"切换前的 `activeVersionNo`"记入 `product.previous_full_version_no`,作为灰度期间**新设备 / 导入 / 遥测回退**应绑的稳定版(避免未入灰度组的存量设备落到灰度超表)。镜像到 `ProductCacheVO.previousFullVersionNo`(见 `iot/cache.md`)。

| 动作 | 入口(`ProductServiceImpl`) | 对 `previousFullVersionNo` |
| --- | --- | --- |
| 灰度发布 | `switchActiveVersionForPublish(..., recordCurrentAsPrevious=true)` | **set** = 切换前 active(非空 → 进入灰度态) |
| 全量发布 | `switchActiveVersionForPublish(..., false)` | **clear**(`clearPreviousFullVersion` 显式 `SET NULL`) |
| 回滚 | `rollbackActiveVersion` | **clear**(同上) |
| 影子发布 | 不调用 | 不动 |

切指针后发 `ProductCacheEvictEvent`(AFTER_COMMIT 失效产品基础缓存)。

> ⚠️ `updateById` 在全局 `NOT_NULL` 更新策略下写不掉 null,清空必须走 `ProductManager.clearPreviousFullVersion`(`LambdaUpdateWrapper.set(col, null)`)── 否则灰度晋升/回滚后残留 previous,新设备长期绑老稳定版 +"灰度中"统计误判。

**`demoteSupersededCanary`**(`ProductVersionServiceImpl`,`publish` 内切指针后调):被取代的上一个 active 版本若仍是瞬态 `CANARY`,demote 为 `PUBLISHED`(历史态);否则灰度晋升/放量后版本列表残留 `CANARY` 标签,误导"仍在灰度中"(实际 active 指针已指向新版本)。仅当前状态为 CANARY 时才降级,幂等。

## 涉及代码

| 关注点 | 类 / 路径(`thinglinks-link`) |
| --- | --- |
| 控制器 | `ProductVersionController`(`/productVersion`,经网关 `/link/productVersion`):`listByProduct` / `currentDraft` / `detailByVersionNo` / `publish` / `rollback` / `purgeHistory` / `diff` / `statistics` |
| 编排器 + 事件入口 | `productversion/publish/orchestrator/ProductVersionPublishOrchestrator`、`productversion/event/listener/ProductVersionSchemaSyncListener` |
| 策略 SPI + 实现 | `productversion/publish/strategy/{DeviceRebindStrategy, FullDeviceRebindStrategy, CanaryDeviceRebindStrategy, ShadowDeviceRebindStrategy, DeviceRebindStreamer}` |
| 灰度配置 | `productversion/vo/canary/{CanaryConfigDTO, CanaryGroup}` |
| 策略结果快照 | `productpublishrecord/vo/result/StrategyResultDTO`(内嵌 `CanaryResult` / `ShadowResult`) |
| 发布记录实体 | `productpublishrecord/entity/ProductPublishRecord`(`ddl_summary` / `canary_result_json` / `retry_count` / `max_retry_count`) |
| 发布 service / 指针 | `productversion/service/impl/ProductVersionServiceImpl`(`publish` / `rollback` / `purgeHistory` / `demoteSupersededCanary` / `resolvePublishMaxRetry`)、`product/service/impl/ProductServiceImpl`(指针切换 / 清 previous)、`product/manager/impl/ProductManagerImpl.clearPreviousFullVersion` |

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)link / iot-executor;开源版 `thinglinks`(`feature/202612_v1.5`)link 源码与之相同。类名/包名/行号随版本演进,落地前请核对真实代码 `com.mqttsnet.thinglinks.*`。

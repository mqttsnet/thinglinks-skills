# OTA 升级驱动物模型版本切换 + 设备版本切换原语

OTA 升级包可配置**目标产品版本**(影子版本);升级成功 / 设备上报版本时,`OtaModelVersionSwitcher` 把设备绑定的产品版本迁到该目标版本。底层复用通用的设备版本切换原语 `switchBoundProductVersion`(影子发布的"外部切流"入口),它与版本分布统计 `countDeviceVersionDistribution` 一起对外暴露。

> 发布编排 / 影子策略 / 灰度期稳定版见 `iot/product-version-publish.md`;下行 OTA 命令 topic 见 `iot/downlink-command.md`;改绑触发的缓存失效见 `iot/cache.md`。

## 升级包目标版本字段

`OtaUpgrades.productVersionNo`(`ota/entity`,列 `product_version_no`,SQL `ota_upgrades.product_version_no`):升级包预先配置的目标产品版本号(影子版本)。设备升完按它迁绑 → 灰度跟着固件 / 软件版本走,而非随机哈希。为空则不驱动切换。

## 升级范围(圈设备)

OTA 任务执行(`processOtaUpgradeTasksJobHandler` 驱动状态机,`BaseOtaUpgradeAction` 经 `UpgradeScopeStrategyFactory` 取策略)时按 `OtaUpgradeScopeEnum`(0 全部 / 1 定向 / 2 分组 / 3 区域)选 `ota/service/statemachine/strategy/scope/impl` 下的策略圈设备,四种都只取**该产品、已启用、在线**且过了 `DeviceVersionFilterStrategy` 版本过滤的设备:

- 定向:`ota_upgrade_targets` 里存的设备标识;
- 分组升级取 `device_group_rel` 的成员(`GroupUpgradeScopeStrategyImpl`,目标表存的是分组 ID);
- 区域升级按 `device_location.city_code` 圈设备(`RegionalUpgradeScopeStrategyImpl`,从目标区域编码里解析市级编码),没有位置的设备选不中。

分组 / 位置的维护见 [device-product-admin.md](device-product-admin.md)。离线设备不会被选中,圈不到设备先查在线状态。

⚠️ **全部设备(0)目前一台也圈不到**(商业版 1.0.9 / 开源版 1.5.0 开发分支):`saveUpgradeTask` 对 `ALL_DEVICES` 不写 `ota_upgrade_targets`,而 `AllDevicesScopeStrategyImpl` 要从目标表读产品标识,读不到返回空。整产品升级改用分组 / 区域,或定向选全部设备。

## 任务节奏与已知缺陷(商业版 1.0.9 / 开源版 1.5.0 开发分支,两版代码相同)

- **推进靠调度**:`processOtaUpgradeTasksJobHandler` cron `0 0/5 * * * ?`。开源版 1.5.0 调度中心基线里它默认停止,不启动任务就一直「待发布」,见 [../system/job-scheduling.md](../system/job-scheduling.md)。
- **开始时间 ≥ 当前 + 10 分钟只是前端限制**(web `otaUpgradeTasks.data.tsx`),接口不校验;控制台建的任务最快 10–15 分钟后才下发。
- **目标产品版本**:控制台升级包表单必填,且只列影子策略版本(web `otaUpgrades/Edit.vue`);接口允许为空(为空不切版本)。固件不改物模型时,把当前草稿原样影子发布即可(2026-12-20 开发环境实测)。
- **版本号查重不带产品**:`validateOtaUpgradesSaveVO` 按 `packageType + version` 查重,另一个产品已有同类型 `1.3.0` 时报「升级版本号已存在」。
- **版本提前改写**:`handleAndPersistOtaUpgradeRecord` → `updateDeviceInfo` 对任何 `otaCommandResponse`(含进度、失败)都把 `fwVersion` / `swVersion` 写成包版本,只有迁绑才看成功状态;设备失败或回滚后要再 `otaReport` 一次真实版本。
- **设备报失败后不会自动重发**:命令已 `SENT_SUCCESS` 的记录在后续轮次直接跳过(`isCommandAlreadySentAndNoFurtherProcessNeeded`);`maxRetryCount` 只计本轮平台侧派发异常,`retryIntervalMinutes`、`upgradeRate` 只存不用。重发要在控制台对该记录点「升级」。
- **重试成功后旧错误还在**:`updateOtaUpgradeRecordsDO` 把回报里的 `errorCode` / `errorMessage` / `failureDetails` 原样赋值,而全局 `update-strategy: NOT_NULL`(Nacos `database.yml`),成功回报不带这三项时库里保留上次失败的值;成功回报里传空字符串才会清掉(2026-12-20 开发环境实测)。
- **禁用升级包不拦已建任务**:只有北向查可升级版本(`getAvailableUpgradeVersionsByNorthbound`)按启用状态过滤,建任务和调度执行都不看升级包状态,禁用后照常下发(按代码,未实测)。
- **任务删不掉**:`deleteOtaUpgradeTask` 连续断言状态等于待发布、进行中、已完成三者,任何状态都失败;控制台也没有取消入口。
- **下载地址**:对象存储返回预签名地址,有效期取 `FileServerProperties` 对应存储的 `expiry`(默认 3600 秒);过期让设备发 `otaPull` 换新地址(实测应答回带 `mid`、给出新地址)。`OtaTaskExecutionHandler` 里的 `expirySeconds=3600` 是 MQTT 消息过期,不是下载地址。
- **超时**:只有 `deviceUpgradeTimeout`(分钟)到期由平台判失败,记录错误信息「设备升级超时，超时时长: N分钟」;其余成败都按设备回报。

## OtaModelVersionSwitcher(`ota/service/support`)

`@Component`,注入 `DeviceService` + `OtaUpgradesService`。两种触发口径、三个调用点,都在 `OtaUpgradeTasksServiceImpl`:

| 触发口径 | 方法 | 语义 |
| --- | --- | --- |
| **升级成功**(hook A) | `switchOnUpgradeSuccess(productIdentification, deviceIdentification, productVersionNo)` | `handleAndPersistOtaUpgradeRecord`:设备回执的 `upgradeStatus` = 成功时,直接用该任务升级包的 `productVersionNo` 切该设备绑定版本 |
| **版本上报**(hook B) | `syncByReportedVersion(productIdentification, deviceIdentification, reportedVersion, packageType)` | `handleOtaReport`(设备主动上报版本)与 `handleOtaResponse`(平台读取版本的回执)先把 `fwVersion` / `swVersion` 写回设备,再 `otaUpgradesService.resolveProductVersionNo(...)` 反查:同产品、`version` = 上报版本(带包类型时再按 `packageType` 过滤)、目标版本非空的升级包,取 id 最大一条的 `productVersionNo` 切换(兼容升完直接上报、不走人工确认) |

两者经私有 `doSwitch` 收口:**三要素(产品标识 / 设备标识 / 目标版本)任一为空直接 return(不驱动切换)**。

### ⚠️ 幂等 + fail-soft

- **幂等**:底层 `switchBoundProductVersion` 对"已在目标版本"的设备重复切换是同值写入,无副作用;
- **fail-soft**:`doSwitch` try/catch 吞异常,目标版本非法 / 已被清理(drop stable)等**只记 `log.warn`,绝不中断 OTA 上报与升级记录落库**。

## 设备版本切换原语(`DeviceService` / `DeviceServiceImpl`)

OTA 与影子切流都靠这两个方法,对外经 link 的 `DeviceController`(`/device`,经网关为 `/link/device/...`)暴露。

### switchBoundProductVersion

```java
int switchBoundProductVersion(String productIdentification, List<String> deviceIdentifications, String targetVersionNo);
```
- **网关粒度带子设备**:复用 `bulkRebindByIdentificationsIncludingSubDevices`,命中网关连带其子设备一并切(保不变式"子设备版本=所属网关版本");返回实际改绑行数(含子设备,无匹配返 0);
- **校验目标版本状态**:`assertSwitchableTargetVersion` 要求目标版本存在且状态 ∈ {`PUBLISHED`, `CANARY`, `SHADOW`},否则抛 `BizException`(草稿没建表、已回滚 / 已归档的可能已被 DROP)。注意版本状态在发布**受理时**就同步改写,建表是异步的:发布记录 FAILED 的版本状态照样合法,切过去仍可能无表可写 —— 切之前看一眼该版本的 `product_publish_record`;
- **发 `DeviceRebindEvent` 清缓存**:改绑后按 `productIdentification` 发事件,`DeviceCacheEvictListener.onDeviceRebind`(AFTER_COMMIT)失效**该产品下全部设备**的缓存(以此覆盖连带的子设备;大产品单台切换也会扫全产品),见 `iot/cache.md`;
- 参数任一为空抛 `BizException`(三者必填)。
- 同一校验口径也用在**设备新建**(显式填了 `boundProductVersionNo` 时)与**设备编辑**:编辑时改了绑定版本会走 `switchBoundProductVersion`,通用 update 不映射这个字段。

### countDeviceVersionDistribution

```java
DeviceVersionDistributionVO countDeviceVersionDistribution(String productIdentification);
```
- 一次 `GROUP BY bound_product_version_no` 统计该产品下各绑定版本的设备数(MyBatis-Plus `listMaps` 自动带逻辑删除条件);未绑定归到空串 key;
- 供发布管理 / 版本列表展示"灰度/影子铺开到啥程度"(各版本当前多少台、占比)。发布编排也用它取 `productTotalAtPublish` 作占比基数。

## DeviceController 端点(link `/device`,经网关 `/link/device`)

| 方法 | 端点 | 入参 / 出参 |
| --- | --- | --- |
| `switchBoundProductVersion` | `PUT /device/switchBoundProductVersion` | `@RequestBody DeviceVersionSwitchVO` → `R<Integer>`(改绑数) |
| `getVersionDistribution` | `GET /device/versionDistribution/{productIdentification}` | `@PathVariable productIdentification` → `R<DeviceVersionDistributionVO>` |

## VO / DTO(`thinglinks-link-entity`)

| 类型 | 路径 | 字段 |
| --- | --- | --- |
| `DeviceVersionSwitchVO` | `device/vo/update` | `productIdentification`(必填)、`deviceIdentifications`(必填,命中网关连带子设备)、`targetVersionNo`(必填,须为该产品 已发布/灰度/影子 版本) |
| `DeviceVersionDistributionVO` | `device/vo/result` | `total`(产品设备总数,含未绑定)、`versionCounts`(`Map<版本号, 设备数>`,未绑定归空串) |
| `DeviceVersionCountDTO` | `device/dto` | `versionNo`、`deviceCount`(当前没有调用方,分布统计直接用 `listMaps`) |

## 涉及代码

| 关注点 | 类 / 路径 |
| --- | --- |
| 切换器 | `thinglinks-link-biz .../ota/service/support/OtaModelVersionSwitcher` |
| 触发点 | `thinglinks-link-biz .../ota/service/impl/OtaUpgradeTasksServiceImpl`(`handleAndPersistOtaUpgradeRecord` / `handleOtaReport` / `handleOtaResponse`) |
| 反查目标版本 | `thinglinks-link-biz .../ota/service/impl/OtaUpgradesServiceImpl.resolveProductVersionNo` |
| 升级包实体 | `thinglinks-link-entity .../ota/entity/OtaUpgrades`(`product_version_no`) |
| 切换原语 | `thinglinks-link-biz .../device/service/{DeviceService, impl/DeviceServiceImpl}` |
| 改绑事件 | `thinglinks-link-biz .../device/event/{DeviceRebindEvent, source/DeviceRebindEventSource}` |
| 控制器 | `thinglinks-link-controller .../device/controller/DeviceController` |
| SQL | `thinglinks-tenant-datasource-init .../schema/{mysql,dm}/thinglinks_base.sql`(`ota_upgrades.product_version_no`;同目录的 oracle / sqlserver 脚本没有 IoT 表) |
| 任务下发 | iot-executor `LinkJob` 的 `processOtaUpgradeTasksJobHandler`(逐租户调 `LinkJobHandlerFacade.otaUpgradeTasksExecute`),清单见 `../system/job-scheduling.md` |

---

> 📌 **最后核对**:2026-12-20,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode` `2faf2f0bb`)link / iot-executor;开源版 `thinglinks`(`feature/202612_v1.5` `824e1c78`)link 源码与之相同。「任务节奏与已知缺陷」另对照 `thinglinks-web-pro`(同分支 `a5d4937a`)OTA 页面、两版调度中心基线,并与文档站 2026-12-20 开发环境 OTA 实测一致。类名/包名/行号随版本演进,落地前请核对真实代码 `com.mqttsnet.thinglinks.*`。

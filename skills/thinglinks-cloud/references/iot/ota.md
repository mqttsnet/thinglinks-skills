# OTA(代码入口、版本切换原语、缺陷根因)

> 官网:[OTA 升级协议](https://thinglinks.mqttsnet.com/develop/mqtt/ota.md)、[OTA 控制台操作](https://thinglinks.mqttsnet.com/guide/ota.md)。本篇只写官网没有的代码细节。

下发命令走独立路径,见 [downlink-command.md](downlink-command.md);改绑后的缓存失效见 [cache.md](cache.md)。

## 代码位置(`thinglinks-link`)

| 关注点 | 类 |
| --- | --- |
| 状态机 / 圈设备 | `BaseOtaUpgradeAction` → `UpgradeScopeStrategyFactory`(`ota/service/statemachine/strategy/scope/impl`),`DeviceVersionFilterStrategy` |
| 上行处理与切换触发 | `OtaUpgradeTasksServiceImpl`(`handleAndPersistOtaUpgradeRecord` / `handleOtaReport` / `handleOtaResponse`) |
| 版本切换 | `ota/service/support/OtaModelVersionSwitcher` |
| 目标版本字段 | `OtaUpgrades.productVersionNo`(`ota_upgrades.product_version_no`;IoT 表只在 mysql / dm 脚本) |
| 调度 | iot-executor `LinkJob` `processOtaUpgradeTasksJobHandler`,见 `../system/job-scheduling.md` |

## `OtaModelVersionSwitcher`

- `switchOnUpgradeSuccess`:回执 `upgradeStatus` 成功时用任务升级包的 `productVersionNo`。
- `syncByReportedVersion`(`otaReport` / `otaReadResponse`):按同产品 + 版本号(带包类型再过滤)反查 `resolveProductVersionNo`,多条取 id 最大。
- 三要素任一为空直接返回;异常只 `log.warn`,不打断 OTA 主流程。

## 版本切换原语(`DeviceService`)

- `switchBoundProductVersion(产品, 设备标识列表, 目标版本)`:`PUT /link/device/switchBoundProductVersion`(`DeviceVersionSwitchVO`,三者必填),返回改绑行数;命中网关连带**同产品**子设备。
- `assertSwitchableTargetVersion` 只放行 PUBLISHED / CANARY / SHADOW。⚠️ 版本状态在发布受理时就改写而建表是异步的,发布记录 FAILED 的版本照样能切过去、却无表可写,切前查 `product_publish_record`。
- 发 `DeviceRebindEvent` 失效**该产品下全部设备**缓存(大产品单台切换也会扫全产品)。
- 设备新建 / 编辑指定 `boundProductVersionNo` 走同一校验,编辑时改版本走本方法(通用 update 不映射该字段)。
- `countDeviceVersionDistribution` → `GET /link/device/versionDistribution/{productIdentification}`,未绑定归空串 key。

## 缺陷与根因(1.5.0 / 1.0.9 开发分支)

控制台表现和绕法见官网,这里是代码原因:

| 现象 | 原因 |
| --- | --- |
| 「全部设备」圈不到任何设备 | `saveUpgradeTask` 对 `ALL_DEVICES` 不写 `ota_upgrade_targets`,`AllDevicesScopeStrategyImpl` 却从目标表读产品标识 |
| 版本被提前改写 | `updateDeviceInfo` 对任何 `otaCommandResponse` 都写 `fwVersion` / `swVersion` |
| 失败后不重发 | `SENT_SUCCESS` 的记录被 `isCommandAlreadySentAndNoFurtherProcessNeeded` 跳过;`maxRetryCount` 只计平台派发异常,`retryIntervalMinutes`、`upgradeRate` 只存不用 |
| 成功后旧错误还在 | `updateOtaUpgradeRecordsDO` 原样赋值,全局 `update-strategy: NOT_NULL` |
| 任务删不掉 | `deleteOtaUpgradeTask` 连续断言状态同时等于待发布、进行中、已完成 |
| 禁用升级包照常下发(官网未提;按代码,未实测) | 只有北向 `getAvailableUpgradeVersionsByNorthbound` 过滤启用状态,建任务和调度都不看 |
| 开始时间「≥ 当前 + 10 分钟」可绕过 | 只是 web `otaUpgradeTasks.data.tsx` 的限制,接口不校验 |

下载地址有效期取 `FileServerProperties` 对应存储的 `expiry`(默认 3600s);`OtaTaskExecutionHandler` 的 `expirySeconds=3600` 是 MQTT 消息过期,不是下载地址。

分组升级读 `device_group_rel`,区域升级按 `device_location.city_code`,见 [device-product-admin.md](device-product-admin.md)。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-20(商业版 `2faf2f0bb` / 开源版 `824e1c78`),官网比对 2026-12-22。

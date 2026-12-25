# OTA(代码入口、执行规则、版本切换)

> 官网:[OTA 升级协议](https://thinglinks.mqttsnet.com/develop/mqtt/ota.md)、[OTA 控制台操作](https://thinglinks.mqttsnet.com/guide/ota.md)。本篇只写官网没有的代码细节。

两版的执行代码已完全不同,先认版本。代码在 `thinglinks-link-biz` 的 `ota/`;由 iot-executor `LinkJob` `processOtaUpgradeTasksJobHandler` 触发,iot-executor 内嵌 link 代码,**改完要和 link 一起部署**。

## 商业版 1.0.9

状态图、排查表和扩展点在仓内 `ota/OTA_README.md`,先读。三个唯一入口,不要绕开直接改表:

| 改什么 | 类 |
| --- | --- |
| 任务状态 | `OtaUpgradeTaskFlow`(规则在 `OtaUpgradeStateMachineConfig`) |
| 单台设备的记录与重试 | `OtaUpgradeRecordFlow`,按「没被改过」写回,**不能放在事务里调用** |
| 下发指令 | `OtaUpgradeDispatcher` → `DeviceDownlinkSender`(见 [downlink-command.md](downlink-command.md)) |

每轮推进在 `OtaUpgradeTaskExecutionServiceImpl.executeUpgradeTask`,圈设备在 `UpgradeScopeResolver`(同产品、已激活、当前版本在源版本里)。容易判断错的:

- 静态升级只在第一轮加入设备(含离线的),之后新增的不会进来;动态升级每轮加入在线设备,到计划结束时间才完成。
- `upgradeRate` 按自然分钟计,手动升级也占额度。调度必须**每分钟**一次,旧库还是 5 分钟一次时速率只有五分之一。
- 重试按设备计数。没设 `deviceUpgradeTimeout` 时,没回报的设备一直等到计划结束。
- 升级包被禁用:任务仍是进行中,只停下发,原因在 `status_reason`。
- 设备没订阅指令主题不算下发失败(可能自己来拉)。
- 主动拉取:任务进行中、包已启用、设备在任务里已有记录、APP 已确认或不用确认;没上报过版本也能拉。
- 设备在任务里没有记录时拒绝回报。只有回报成功才改 `fwVersion` / `swVersion` 和物模型版本;已成功的记录不再接受回报。
- 编辑升级包不改 `created_org_id`。过程日志在 `ota_upgrade_record_logs`。

## 开源版 1.5.0

状态机 `BaseOtaUpgradeAction` 各子类 + `UpgradeScopeStrategyFactory`,上行 `OtaUpgradeTasksServiceImpl`。已知缺陷:

| 现象 | 原因 |
| --- | --- |
| 「全部设备」圈不到设备 | `saveUpgradeTask` 对 `ALL_DEVICES` 不写目标表,`AllDevicesScopeStrategyImpl` 却从目标表读产品 |
| 版本被提前改写 | `updateDeviceInfo` 对任何 `otaCommandResponse` 都写版本 |
| 失败后不重发 | 已发出的记录被 `isCommandAlreadySentAndNoFurtherProcessNeeded` 跳过;`retryIntervalMinutes`、`upgradeRate` 只存不用 |
| 成功后旧错误还在 | `updateOtaUpgradeRecordsDO` 原样赋值,null 不写库 |
| 任务删不掉 | `deleteOtaUpgradeTask` 断言状态同时等于三个值 |
| 禁用的升级包照常下发 | 建任务和调度都不看启用状态 |
| 有的设备拉不到包 | `handleOtaPull` 要求上报的当前版本等于记录的源版本,加入任务时没有版本的对不上 |

## 版本切换(两版一致)

- `OtaModelVersionSwitcher`:升级成功用升级包的 `productVersionNo`(`switchOnUpgradeSuccess`);上报版本时按产品 + 版本号 + 包类型反查升级包(`syncByReportedVersion`),多条取 id 最大。失败只 warn。
- `DeviceService.switchBoundProductVersion`:`PUT /link/device/switchBoundProductVersion`,命中网关连带**同产品**子设备;`DeviceRebindEvent` 失效**该产品全部设备**缓存(见 [cache.md](cache.md))。
- 校验 `assertSwitchableTargetVersion`(设备新建、编辑也走)只放行 PUBLISHED / CANARY / SHADOW。⚠️ 开源版 1.5.0 受理发布就改状态,建表失败的版本也能切过去却无表可写,切前查 `product_publish_record`。
- 版本分布 `GET /link/device/versionDistribution/{productIdentification}`,未绑定归空串 key。

下载地址有效期取 `FileServerProperties` 对应存储的 `expiry`(默认 3600s);指令的 `expirySeconds=3600` 是 MQTT 消息过期。分组升级读 `device_group_rel`(商业版可含下级分组),区域升级按 `device_location.city_code`。

---

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

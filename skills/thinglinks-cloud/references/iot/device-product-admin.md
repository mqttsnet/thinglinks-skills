# 设备 / 产品管理面(CA · 分组 · 位置 · 批量生成 · Topic · 动作 · 看板 · 同步)

> 官网:[证书认证](https://thinglinks.mqttsnet.com/develop/mqtt/certificate.md)、[设备证书](https://thinglinks.mqttsnet.com/guide/certificate.md)、[设备分组](https://thinglinks.mqttsnet.com/guide/device-group.md)、[Topic 列表](https://thinglinks.mqttsnet.com/develop/mqtt/topics.md)。本篇只写官网没有的代码细节。

都在 `thinglinks-link`,`@DS(BASE_TENANT)`;下面是 controller 相对路径,经网关加 `/link`。两版一致。

## CA 证书

`CaCertLicenseController`(`/caCertLicense`)/ `CaCertLicenseServiceImpl`,表 `ca_cert_license`、`ca_cert_audit_log`。"License" 指 CA 证书,与产品授权无关。

- 认证:`authClient` 先比账号密码,再按设备 `certSerialNumber` 查 `ISSUED` 记录,`CertificateVerifierUtil.verify` 查有效期 → 签发者 DN → CA 公钥验签;不做证书链、不查 CRL。原因看 link 日志 `[Cert] ...`。
- 可用 CA 只来自 `importPemCertificate`;序列号(`CertSerialNumberUtil.getOpenSSLSerial`)存成 32 位大写十六进制左补零,设备字段须一字不差。签名算法只认 `SHA256withRSA`。基础 CRUD 新增的记录是 `PENDING`,`issueCertificate` 没有对外接口,不能参与认证。
- 吊销 `PUT revoke/{id}` 发 `CaRevokedEvent` 清设备缓存。商业版由 `CaRevokedListener` 断开用这个 CA 的在线设备;开源版不踢在线连接,用 `DELETE /deviceAction/disconnect/{deviceIdentification}`。先看 `GET impact/{id}`。
- **踢设备下线(商业版)**:走 `DeviceDisconnector`,先 `evictCache` 再 `disconnect`。BifroMQ 的 `/kill` 必须逐个调用,并行时会漏断却仍返回成功,所以断开后要按在线状态复查。请求头带操作人 `client_meta_operator` 和原因 `client_meta_reason`(`DeviceKickReasonEnum`)。
- 踢线消息的 `kickerType` 为 `MQTT` 表示同一 clientId 用新连接顶替旧连接,**设备仍在线,不能改成离线**(`DeviceKickMessages.replacedByNewConnection`)。
- `issueClientCert`(官网说当前不能用)的原因:签名私钥固定读 link 主机 `/etc/mqttsnet/thinglinks/ssl/root.privateKey`(`X509Util`),**不是所导入 CA 的私钥**。只有 CA 本身由这把私钥生成时签出的证书才能验过。
- SSL 测试器 `POST /device/sslTest`(`caSerialNumber` 优先,否则按 `clientIdentifier` 取绑定 CA)步骤 `PARSE_CLIENT_CERT → VALIDITY_CHECK → FIND_CA → CA_STATE_CHECK → ISSUER_MATCH → SIGNATURE_VERIFY`,与真实认证同判据。

## 分组与位置

- `device_group_rel` 是**逻辑删除**(`@TableLogic`),唯一键 `uk_group_device` 不含 `deleted`,所以移出后加不回原组。新增不校验分组 / 设备是否存在。删分组只连带删这几组的成员关系。
- 删设备时 `DeviceGroupRelDeviceDeletedListener` **同事务同步**清关系,失败整体回滚;只能调同为 `BASE_TENANT` 的服务,别改异步。
- `group_name` 加密存储(`EncryptTypeHandler`),按名只能精确查,见[`thinglinks-util` 的 core-utils](../../../thinglinks-util/references/core-utils.md)。
- `device_location` 无唯一约束:更新设备时位置不带 `id` 会**再插一行**。删设备不删位置。子设备经 `topo/add` 复制网关第一条位置。
- 分组 / 位置使用方:OTA 分组与区域升级、MCP `DeviceGroupTool`、北向 `listDeviceGroupsByNorthbound`。

## 二维码与批量生成

- 二维码内容 `{scene:"deviceScene", deviceIdentification, productIdentification, tenantId}`,不含凭证;缺 `images/logo.png` 返 404。
- `POST /device/generator/generate`:`tenantId` 须为当前企业,`batchSize` ≤ 1000;标识 `{产品}_{序号}`,clientId 再加 `@租户`,账号密码取请求参数。⚠️ **绕过 `saveDevice`**:不填绑定版本、不设 `signKey`、不发变更事件;某批失败只记日志「批次 {} 保存失败」仍返回成功(多为重复序号撞唯一键)。仅测试环境用。

## 产品 Topic

`ProductTopicServiceImpl` / `product_topic` 是说明清单,不参与 ACL 和上行路由。

- ⚠️ 官网写基础 Topic「只在新建产品时生成一次」,代码是:**修改产品(`updateProduct`)也以 `reInit=true` 调用**,删掉全部基础 Topic 按当前模板重建,id 每次变,手改过的基础 Topic 被覆盖;自定义 Topic(`topic_type=1`)不受影响。
- 模板缺失时新建产品失败(「Nacos配置中未找到Topic模板配置」)。手动入口 `POST /product/initProductBaseTopics/{productIdentification}?reInit=`。删产品不清 `product_topic`。
- 桥接规则保存的是 Topic 字符串副本,之后改产品 Topic 不同步。
- `/inner/productTopicOpen/findTopicsByIds` 超 500 静默截断,仓内无业务调用方。

## 设备动作记录

`device_action` 写入方:mqs `DeviceEventDispatcher.persistIfNeeded`(除 PUBLISH 外全部,含 PING)、手动断开、状态同步任务(备注 `Source: System Sync`)、桥接外部入站 `BridgeIngressKafkaConsumer`。落库成功且设备缓存存在时同时写 Redis 动作池(见 [cache.md](cache.md))。心跳也落库,仓内未见清理任务。

## 看板

- `GET /dashboardStats/assetSummary`;`topologySummary` 实际取最近 48 小时(接口描述写 3 天)。
- 上下行计数读 Redis 按天 Hash(保留 90 天),不查时序库:上行 `DeviceBizDispatchStage` → `LinkDataReportCounter`,下行 broker 发送服务 → `DownLinkDataReportCounter`。
- ⚠️ `assetSummary` 连续两次 `startDataScope`,后者覆盖前者且用一次即清,资产概要的数据权限可能不生效(待核 `DataScopeInnerInterceptor`)。

## 内部同步接口

iot-executor `LinkJob` 按租户调(见 [../system/job-scheduling.md](../system/job-scheduling.md)):`/inner/cache/{refreshDeviceCache,refreshProductCache,refreshProductModelCache,retryProductVersionPublish}`、`/inner/deviceSync/syncDeviceConnectionStatus`。

连接状态校正(`DeviceSyncInnerServiceImpl`)只处理 `ACTIVATED` / `LOCKED` 的普通和网关设备,**子设备不参与**;只有 MQTT 真正校正(broker `isOnline`,异常算不确定不改库),WS / TCP / HTTP 是空实现。在线状态不对先看日志 `[设备状态同步-...]`。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19;分组逻辑删除、CA 签名算法、产品 Topic 重建按商业版 `b270f47e0` 复核,官网比对 2026-12-22。

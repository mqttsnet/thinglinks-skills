# 设备 / 产品管理面(CA · 断开 · 分组 · 位置 · 批量生成 · Topic · 动作 · 看板 · 同步)

> 官网:[证书认证](https://thinglinks.mqttsnet.com/develop/mqtt/certificate.md)、[设备证书](https://thinglinks.mqttsnet.com/guide/certificate.md)、[设备分组](https://thinglinks.mqttsnet.com/guide/device-group.md)、[Topic 列表](https://thinglinks.mqttsnet.com/develop/mqtt/topics.md)。本篇只写官网没有的代码细节。

都在 `thinglinks-link`,`@DS(BASE_TENANT)`;下面是 controller 相对路径,经网关加 `/link`。没标版本的两版一致。

## CA 与设备证书

`CaCertLicenseController`(`/caCertLicense`),表 `ca_cert_license`、`ca_cert_audit_log`。"License" 指 CA 证书,与产品授权无关。

- 认证:先比账号密码,再按设备 `certSerialNumber` 查 `ISSUED` 记录,`CertificateVerifierUtil.verify` 查有效期 → 签发者 DN → CA 公钥验签;不做证书链、不查 CRL。原因看 link 日志 `[Cert] ...`。
- 可用 CA 只来自 `importPemCertificate`;序列号存成 32 位大写十六进制左补零,设备字段须一字不差。签名算法只认 `SHA256withRSA`。基础 CRUD 新增的记录是 `PENDING`,不能参与认证。
- **绑定证书指纹(商业版)**:`device.client_cert_fingerprint` 存 SHA-256(大写、无冒号),最多两个用逗号分隔,换证期间新旧都能用。空表示同一 CA 签发的都接受;更新时不传不改,传空串解除。
- **签发(商业版)**:平台没有 CA 私钥,证书在浏览器里签(web `certIssuer.ts`),`POST issueClientCert` 只登记(`registerClientCertificates`,一次最多 100 台,子设备不支持)。设备已在用这个 CA 且没绑指纹时返回 `UNCHANGED`,不会顺手绑上。
- 签发(开源版 1.5.0):官网说当前不能用,因为签名私钥固定读 link 主机 `/etc/mqttsnet/thinglinks/ssl/root.privateKey`(`X509Util`),不是所导入 CA 的私钥。
- 设备证书要过两道:BifroMQ 握手用自己的信任列表,平台再用登记的 CA。导入 CA 不会改 BifroMQ 的信任列表,漏了时设备在握手阶段断开、平台无记录。商业版用 `GET brokerTls?id=` 检查(固定连 BifroMQ 地址的 8883)。
- SSL 测试器 `POST /device/sslTest`:`PARSE_CLIENT_CERT → VALIDITY_CHECK → FIND_CA → CA_STATE_CHECK → ISSUER_MATCH → SIGNATURE_VERIFY`,商业版再加 `DEVICE_BINDING`(认证方式、绑定的 CA 和指纹、锁定状态)。

## 断开设备(商业版)

- 触发:锁定或改成未激活、删除(`DeviceAccessRevokedListener`)、吊销 CA(`CaRevokedListener`)、手动 `DELETE /deviceAction/disconnect/{deviceIdentification}`(两版都有,开源版吊销 CA 后用它断开)、租户停用,或到期满 7 天(`TenantDisconnectScheduler` 每分钟查一次)。原因枚举 `DeviceKickReasonEnum`。
- 新代码走 `DeviceDisconnector`:先 `evictCache`(设备标识和 clientId 各一份)再 `disconnect` / `disconnectLater`。BifroMQ 的 `/kill` 必须逐个调用,并行会漏断却仍返回成功,所以 `disconnectLater` 会按在线状态复查。
- broker 侧 `DeviceConnectionService` 同时断 MQTT 和 WebSocket。
- 踢线消息是同一 clientId 的新连接顶替旧连接时(`DeviceKickMessages.replacedByNewConnection`),**设备仍在线,不能改成离线**。

## 分组与位置

- 商业版:分组同级不重名、上级不能成环,有下级或被未结束的 OTA 任务使用时不能删;批量加入 `DeviceGroupRelService.addDevices`;移出后可以再加回。一台设备只有一条位置,按设备标识保存(传的位置 `id` 不起作用);删设备同事务清位置、设备级 ACL 和分组关系。
- 开源版 1.5.0:`uk_group_device` 不含 `deleted`,移出后加不回原组;更新设备时位置不带 `id` 会**再插一行**;删设备只清分组关系。
- 删设备的清理监听器**同事务同步**执行,失败整体回滚;只能调同为 `BASE_TENANT` 的服务,别改异步。
- `group_name` 加密存储(`EncryptTypeHandler`),按名只能精确查,见[`thinglinks-util` 的 core-utils](../../../thinglinks-util/references/core-utils.md)。

## 二维码、导入与批量生成

- 二维码内容 `{scene:"deviceScene", deviceIdentification, productIdentification, tenantId}`,不含凭证;缺 `images/logo.png` 返 404。
- 导入 `POST /device/importDeviceExcel`:有错就不保存并下载错误文件。商业版按整个文件判断,最多 1 万行;开源版 1.5.0 每 5000 行判断一次,前面的批次可能已保存。
- `POST /device/generator/generate`:`tenantId` 须为当前企业,`batchSize` ≤ 1000;标识 `{产品}_{序号}`。绕过 `saveDevice`,不发变更事件,仅测试用。开源版 1.5.0 还不填绑定版本和 `signKey`,某批失败只记日志「批次 {} 保存失败」仍返回成功。

## 产品 Topic

`ProductTopicServiceImpl` / `product_topic` 是说明清单,不参与 ACL 和上行路由。

- ⚠️ 官网写基础 Topic「只在新建产品时生成一次」,实际**修改产品(`updateProduct`)也会删掉重建**(`reInit=true`),id 每次变,手改过的被覆盖;自定义 Topic(`topic_type=1`)不受影响。
- 模板缺失时新建产品失败(「Nacos配置中未找到Topic模板配置」)。删产品不清 `product_topic`。
- 桥接规则保存的是 Topic 字符串副本,之后改产品 Topic 不同步。

## 设备动作记录

- 写入方:mqs `DeviceEventDispatcher.persistIfNeeded`(除 PUBLISH 外全部)、手动断开、状态同步任务(备注 `Source: System Sync`)。同时写 Redis 动作池(见 [cache.md](cache.md))。
- 商业版:心跳每台 10 分钟最多记一条,查心跳频率看 `last_heartbeat_time`;被拒的上行记成失败的 PUBLISH。清理靠 XXL-Job `deviceActionCleanupJobHandler`(默认保留 90 天),任务随调度中心(`thinglinks-job-pro`)的脚本安装并启用。
- 开源版 1.5.0:每次心跳都落库,没有清理任务。

## 看板

- 商业版:消息量取 BifroMQ 上报的指标(`MqttMetricsQueryService.countMessages`),**不含 WebSocket**;`topologySummary` 是含今天的 3 个自然日。
- 开源版 1.5.0:读 Redis 按天 Hash(`LinkDataReportCounter` / `DownLinkDataReportCounter`);`topologySummary` 实际取最近 48 小时。
- 数据权限只对紧接着的一条查询生效:一个接口有几条查询,就要分别 `startDataScope`。

## 内部同步接口

iot-executor `LinkJob` 按租户在进程内调 `LinkJobHandlerFacade`,同样的操作也有内部接口(见 [../system/job-scheduling.md](../system/job-scheduling.md)):`/inner/cache/{refreshDeviceCache,refreshProductCache,refreshProductModelCache,retryProductVersionPublish}`、`/inner/deviceSync/syncDeviceConnectionStatus`。

连接状态校正(`DeviceSyncInnerServiceImpl`)只处理 `ACTIVATED` / `LOCKED` 的普通和网关设备,**子设备不参与**;查询异常算不确定,不改库。商业版校正 MQTT、WebSocket 和 HTTP(按最近的请求),开源版 1.5.0 只有 MQTT;TCP 是空实现。在线状态不对先看日志 `[设备状态同步-...]`。

---

> 📌 **最后核对**:2026-12-25,商业版 `298746039`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

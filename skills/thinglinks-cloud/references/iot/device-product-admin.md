# 设备 / 产品管理面(CA 证书 · 分组 · 位置 · 二维码 · 批量生成 · 产品 Topic · 动作记录 · 看板 · 同步与缓存刷新)

这些都在 `thinglinks-link`,业务类 `@DS(BASE_TENANT)`,按会话租户切到企业库。下面的路径是 controller 的相对路径,经网关访问要加 `/link` 前缀(例:`/link/caCertLicense/importPemCertificate`)。两版这部分代码一致。

| 功能 | Controller(路径) | 核心类 / 表 | 一句话 |
| --- | --- | --- | --- |
| CA 证书 | `CaCertLicenseController`(`/caCertLicense`) | `CaCertLicenseServiceImpl` / `ca_cert_license`、`ca_cert_audit_log` | MQTT 证书认证(`authMode=1`)用的根 CA:导入、影响面、吊销、签发客户端证书包、审计 |
| SSL 测试器 | `DeviceController#sslTest`(`POST /device/sslTest`) | `DeviceServiceImpl#sslTest` | 六步验证一张客户端证书能否通过某个 CA |
| 设备分组 | `DeviceGroupController`(`/deviceGroup`)、`DeviceGroupRelController`(`/deviceGroupRel`) | `device_group`(树)、`device_group_rel` | 分组树 + 成员关系,被 OTA 分组升级、MCP、北向查询使用 |
| 设备位置 | `DeviceLocationController`(`/deviceLocation`) | `device_location` | 经纬度 + 省 / 市 / 区编码,OTA 按区域升级用市编码圈设备 |
| 设备二维码 | `DeviceQrcodeController`(`GET /deviceQrcode/generateDeviceQrcode`) | `DeviceQrcodeServiceImpl` | 带 Logo 的二维码图片 |
| 批量生成 | `DeviceGeneratorController`(`POST /device/generator/generate`) | 直接 `saveBatch` | 压测 / 演示用造数 |
| 产品 Topic | `ProductTopicController`(`/productTopic`)、`ProductController#initProductBaseTopics` | `ProductTopicServiceImpl` / `product_topic` | 产品的 Topic 说明清单(基础 + 自定义) |
| 设备动作 | `DeviceActionController`(`/deviceAction`) | `DeviceActionServiceImpl` / `device_action` | 连接、断开、订阅、心跳等事件流水;手动断开设备 |
| 看板统计 | `DashboardStatsController`(`/dashboardStats`) | `DashboardStatsServiceImpl` | 资产概要 + 上下行消息计数 |
| 定时任务入口 | `CacheInnerController`(`/inner/cache`)、`DeviceSyncInnerController`(`/inner/deviceSync`) | `DeviceCacheService` 等、`DeviceSyncInnerServiceImpl` | 执行器按租户调用的缓存刷新、连接状态校正、发布重试 |

## CA 证书:设备证书认证的根 CA,不是产品授权

`CaCertLicense` 名字里的 "License" 指 CA 证书(另带营业执照 / 授权书附件字段 `business_license_fileid` / `authorization_cert_fileid`),和产品授权、发行版 License 无关。

- **用在哪**:设备 `authMode=1`(SSL)时必须填 `certSerialNumber`(`DeviceServiceImpl#checkedDeviceSaveVO`)。连接认证 `authClient` **先照常比对 username / password**,再按 `certSerialNumber` 查 CA,只认状态 `ISSUED`(1)的记录,然后 `CertificateVerifierUtil.verify` 三步:客户端证书有效期 → 签发者 DN 等于 CA 主题 → 用 CA 公钥验签。不做证书链、不查 CRL。失败对设备只返回「无效的SSL证书」/「设备未绑定有效的 CA 证书」,具体原因在 link 日志 `[Cert] ...`。
- **怎么进来**:可用的 CA 只来自 `POST /caCertLicense/importPemCertificate`(PEM 根证书,不支持证书链),导入即 `ISSUED`。序列号按 `CertSerialNumberUtil.getOpenSSLSerial` 存成 **32 位大写十六进制、左侧补零**,设备的 `certSerialNumber` 必须一字不差;同序列号重复导入报「证书已存在」。只支持 RSA / EC 公钥(`CaCertAlgorithmEnum`)。
- 走基础 CRUD 新增的记录固定是 `PENDING`(0,待完善);service 里的 `issueCertificate` 没有对外接口,这种记录不能参与认证。
- **吊销** `PUT /caCertLicense/revoke/{id}`:状态改 `REVOKED`(2)、记审计,发 `CaRevokedEvent`,`CaRevokedCacheEvictListener` 异步删掉绑定设备的设备缓存。认证时查 CA 是直接查库,新连接立刻被拒;**已在线的连接不会被踢**,要逐台 `DELETE /deviceAction/disconnect/{deviceIdentification}`。吊销前用 `GET /caCertLicense/impact/{id}` 看绑定设备数、在线数和前 50 台。
- **签发客户端证书包** `POST /caCertLicense/issueClientCert?id=&notAfter=`:返回 ZIP(`client.crt`、PKCS#8 的 `client.key`、`ca.crt`、`README.txt`)。⚠️ 签名私钥是 link 所在主机的 `/etc/mqttsnet/thinglinks/ssl/root.privateKey`(RSA,`SHA256withRSA`,见 `X509Util`),**不是所导入 CA 的私钥**;客户端证书的主题 DN 直接用 CA 的 DN。所以只有当该 CA 本身就是用这把私钥生成的根证书时,签出来的证书才能通过上面的验签;导入第三方 CA 时,客户端证书应由 CA 持有方签发。文件缺失时签发直接报错;多副本部署每个 link 实例都要有同一把私钥。
- 审计 `GET /caCertLicense/audit/{id}`(最多 200 条),类型 `IMPORT` / `ISSUE` / `REVOKE` / `DOWNLOAD_PACK` / `SSL_TEST`。分页查询对 `ca_cert_license` 开数据权限。
- **SSL 测试器** `POST /device/sslTest`(`clientCertBase64` 必填,`caSerialNumber` 优先,否则按 `clientIdentifier` 取设备绑定的 CA):依次 `PARSE_CLIENT_CERT` → `VALIDITY_CHECK` → `FIND_CA` → `CA_STATE_CHECK` → `ISSUER_MATCH` → `SIGNATURE_VERIFY`,失败后的步骤标 `SKIP`。和真实认证用同一套判据,设备证书连不上先用它定位是哪一步。

## 设备分组

- `device_group` 是树(`TreeEntity`,`parent_id` + `sort_value`),软删除;`group_name` 用 `EncryptTypeHandler` 加密存储,按名称查询只能精确匹配(见 [敏感字段加密](../../../thinglinks-util/references/sensitive-field-encryption.md))。`POST /deviceGroup/tree` 与分页对 `device_group` 开数据权限。
- `device_group_rel` 物理删除,唯一键 `uk_group_device(group_id, device_identification)`;新增 / 修改时先查重,重复报「The device is already in this group」。新增不校验分组或设备是否存在。
- 删除分组会连带删除它的成员关系(`DeviceGroupServiceImpl#removeByIds`)。删除设备时 `DeviceGroupRelDeviceDeletedListener` **在同一事务里同步**清掉该设备的成员关系,清理失败设备删除整体回滚;这个监听器只能调用同为 `BASE_TENANT` 数据源的服务,别改成异步。
- 使用方:OTA 分组升级 `GroupUpgradeScopeStrategyImpl`、MCP `DeviceGroupTool`、北向 `/inner/deviceOpen/listDeviceGroupsByNorthbound`,都通过 `getDeviceIdentificationsByGroupIds` / `countDevicesByGroupIds` 取成员。

## 设备位置

- `device_location` 没有唯一约束,保存也不查重:新增设备带 `deviceLocationSaveVO` 时写一行;更新设备时位置带 `id` 就更新,不带就**再插一行**。经纬度、`fullName`、省 / 市 / 区编码都必填。
- 网关经 `topo/add` 新增子设备时,子设备复制网关的第一条位置。
- OTA 按区域升级(`RegionalUpgradeScopeStrategyImpl`)按 `city_code` 圈设备,没有位置的设备不会被选中。
- 删除设备**不会**删位置记录(删除事件只清分组关系和缓存)。位置分页没开数据权限,只按企业库隔离。

## 设备二维码 / 批量生成

- 二维码内容是 JSON `{scene:"deviceScene", deviceIdentification, productIdentification, tenantId}`,400px,Logo 取 classpath `images/logo.png`(缺失返回 404 文本)。不含任何凭证。
- 批量生成:`tenantId` 必须等于当前登录企业;`batchSize` 最大 1000(默认总数 10000、每批 500);设备标识 `{productIdentification}_{序号}`,clientId `{productIdentification}_{序号}@{tenantId}`;账号密码取请求参数(默认 `123456`),`authMode=0`、`encryptMethod=0`,并在 30 个城市附近随机生成位置。
- ⚠️ 它**绕过 `saveDevice`** 直接 `saveBatch`:不填 `boundProductVersionNo`(规则脚本不会命中,遥测走版本回退)、不设 `signKey`、不发设备信息变更事件、不建 ACL 规则。某一批保存失败只记日志「批次 {} 保存失败」,接口照样返回「成功生成 N 条」;用同一个起始序号重跑会撞 `device_identification` / `client_id` 唯一键。只用于测试环境。

## 产品 Topic

- `product_topic` 是**说明性清单**:不参与 ACL 判定(ACL 只看 `DeviceAclRule`,见 [acl-topic-match.md](acl-topic-match.md)),也不参与上行路由(按 `TopicHandler` 正则,见 [topic-handler.md](topic-handler.md))。同产品下 `topic` 不能重复。
- 基础 Topic(`topic_type=0`)来自 Nacos `thinglinks-link-server.yml` 的 `thinglinks.topic-templates.productTopicTemplates.{GATEWAY|COMMON}`,模板含 `${device_sdk_version}` / `${device_identification}` 占位符;网关模板比普通模板多 `topo/add|update|delete` 三对。模板缺失时报「Nacos配置中未找到Topic模板配置」,新建产品随之失败并提示「初始化产品基础Topic失败请重试」。
- ⚠️ **新建产品(表单或物模型 JSON 导入)时初始化;每次修改产品都以 `reInit=true` 调用**:先删掉全部基础 Topic 再重建,基础 Topic 的 id 每次都会变,手工改过的基础 Topic 会被覆盖;自定义 Topic(`topic_type=1`)不受影响。手动入口 `POST /product/initProductBaseTopics/{productIdentification}?reInit=`。删除产品不清 `product_topic`。
- 数据桥接的主题条件(rule 服务 `TopicMatchStrategy`)是从产品 Topic 里多选后**复制成字符串**保存的,占位符匹配时换成 `+`;之后改产品 Topic 不会同步到已保存的桥接规则。
- `/inner/productTopicOpen/findTopicsByIds`(按 id 批量取 topic,超过 500 个静默截断)目前仓内没有业务调用方,只在 mqs 的 `HttpServiceContractsTest` 里出现;要依赖它先核对调用方,并注意上面 id 会变的问题。

## 设备动作记录

- `device_action` 的写入方:① mqs `DeviceEventDispatcher.persistIfNeeded` —— 除 `PUBLISH` 外的每个设备事件(含 `PING`、`CONNECT`、`CLOSE`、`KICKED`、`SUBSCRIBE` 等,类型见 `DeviceActionTypeEnum`)经 `/inner/deviceOpen/saveDeviceAction` 落库,失败只告警不阻断;② 手动断开 `DELETE /deviceAction/disconnect/{deviceIdentification}`(调 broker `closeConnection`,成功后记 `DISCONNECT`);③ 连接状态同步任务(备注带 `Source: System Sync`);④ 数据桥接外部入站(`BridgeIngressKafkaConsumer`)。
- 落库成功且设备缓存存在时,同时写入设备动作池(Redis,见 [cache.md](cache.md)),供场景联动的设备动作触发读取(见 [scene-linkage.md](scene-linkage.md))。
- 心跳也落库,表增长快;仓内未见清理任务(核对 `device_action` 的归档 / 清理方案)。动作分页没开数据权限。

## 看板统计

- `GET /dashboardStats/assetSummary`:设备 / 产品概览。`topologySummary`:按小时的上下行条数与合计,实际取最近 48 小时(`now - 2 天`,接口描述写「最近3天」)。`POST /dashboardStats/assetStatsDetails`:`startTime` / `endTime`(`yyyyMMddHHmm`)、`time`(`1m` / `1h` / `1d`)、`limit`。
- 上下行计数不查时序库,读 Redis 按天的 Hash(字段是 `HHmm`,保留 90 天):上行由 mqs `DeviceBizDispatchStage` 在 `PUBLISH` 分发后调 `LinkDataReportCounter` 加一,分发抛异常就不计;下行由 broker 的 MQTT / WS 发送服务调 `DownLinkDataReportCounter` 加一。计数失败只告警。
- ⚠️ `assetSummary` 先后调了 `startDataScope("device")` 和 `startDataScope("product")`,后一次会覆盖前一次,且拦截器用过一次就清除;资产概要的数据权限实际可能不生效(核对 `DataScopeInnerInterceptor`)。

## 同步与缓存刷新的内部接口

由 `thinglinks-iot-executor` 的 `LinkJob` 按租户逐个调用(cloud 走 `LinkJobHandlerApi`,boot 走 `LinkJobHandlerFacade`),任务清单见 [../system/job-scheduling.md](../system/job-scheduling.md)。这些是 `/inner/**` 服务间接口,商业版直连服务端口会被签名校验拒绝(见 [../security/internal-api-governance.md](../security/internal-api-governance.md))。

| 接口 | 做什么 |
| --- | --- |
| `/inner/cache/refreshDeviceCache` | 每页 10000 台全量重建设备缓存(按设备标识和 clientId 各写一份),只覆盖不删除 |
| `/inner/cache/refreshProductCache`、`refreshProductModelCache` | 产品基础缓存、物模型缓存全量刷新 |
| `/inner/cache/retryProductVersionPublish` | 产品版本发布重试兜底(见 [product-version-publish.md](product-version-publish.md)) |
| `/inner/deviceSync/syncDeviceConnectionStatus` | 校正连接状态 |

连接状态校正(`DeviceSyncInnerServiceImpl`)只处理设备状态为 `ACTIVATED` / `LOCKED`、节点类型为普通或网关的设备,**子设备不参与**。只有 MQTT 真正校正:向 broker `isOnline` 查 BifroMQ 会话,明确在线 / 离线且与库里不同才改 `connect_status` 并记一条动作;broker 异常算「不确定」,不改库。WS / TCP / HTTP 目前是空实现,设备缓存缺失或解析不出协议类型的设备直接跳过。

## 排查速查

| 现象 | 先看 |
| --- | --- |
| 证书设备连不上 | `authMode` 是否为 1、username / password 是否正确、`certSerialNumber` 是否为 32 位大写补零格式、CA 是否 `ISSUED`;用 `/device/sslTest` 看卡在哪一步 |
| 平台签发的客户端证书验签失败 | CA 是否导入的第三方证书;link 主机 `root.privateKey` 是否与该 CA 配对 |
| 吊销后设备还在线 | 吊销不踢在线连接,手动 `disconnect` |
| 分组升级 / 区域升级圈不到设备 | `device_group_rel` 是否有成员;设备是否有带 `city_code` 的位置 |
| 改了产品后基础 Topic 变了 | 修改产品会重建基础 Topic,自定义 Topic 才稳定 |
| 批量生成说成功但设备没出来 | link 日志「批次 {} 保存失败」,多半是序号重复撞唯一键 |
| 看板下行一直为 0 | broker 发送服务是否走到计数,Redis 计数 Hash 是否写入 |
| 在线状态和实际不一致 | 子设备不参与校正;非 MQTT 协议不校正;看 `[设备状态同步-...]` 日志与 broker 会话 |

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)link / mqs / broker / support(iot-executor)与开源版 `thinglinks/thinglinks-cloud`(`feature/202612_v1.5`)逐文件比对一致;表结构取自 `thinglinks-tenant-datasource-init` 的 `thinglinks_base.sql`,Topic 模板取自 `docs/config/nacos/DEFAULT_GROUP/thinglinks-link-server.yml`。

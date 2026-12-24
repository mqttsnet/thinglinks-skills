# 设备接入(凭证 / 连接鉴权)

> 官网:[接入说明](https://thinglinks.mqttsnet.com/develop/mqtt/overview.md)、[WebSocket 接入](https://thinglinks.mqttsnet.com/develop/access/websocket.md)、[网关与子设备](https://thinglinks.mqttsnet.com/develop/mqtt/gateway.md)、[报文格式](https://thinglinks.mqttsnet.com/develop/mqtt/message-format.md)。本篇只写官网没有的代码细节。

相关:上行路由见 [uplink-pipeline.md](uplink-pipeline.md),ACL 见 [acl-topic-match.md](acl-topic-match.md),WS 服务端见 [ws-downlink-broadcast.md](ws-downlink-broadcast.md),测试端点见 [troubleshooting.md](troubleshooting.md)。

## 鉴权面怎么访问

- BifroMQ 插件**经网关**(加 `/link` 前缀)调 `/anyTenant/deviceOpen/clientConnectionAuthentication`。连接鉴权的租户取 clientId 的 `@租户` 后缀。网关 context-path `/api` 由 `ContextPathFilter` 剥掉,带不带 `/api` 都能通。
- 商业版请求必须带共享密钥 `X-ThingLinks-Broker-Token`,平台和插件配同一把(`BrokerTokenVerifier`);它还会同步规则和租户参数。开源版 1.5.0 在 ACL 没有适用规则时会调 `clientAclValidation`(租户取请求体 `tenantId`)。
- 插件的 `baseUrl` 填网关(18760),两版都不要改成直连 link 端口:商业版服务端口只认网关 / 内部服务签名(`X-Thinglinks-Internal-Auth`),直连会全部 403、设备一台都连不上。见 [../security/internal-api-governance.md](../security/internal-api-governance.md)。

## 凭证从哪来

| 凭证 | 来源 |
| --- | --- |
| `clientId` | `{雪花}@{tenantId}`(`SnowflakeIdUtil.nextId()`) |
| `deviceIdentification` | 另一个雪花(topic / payload 里的 `deviceId`) |
| `username` / `password` | `DeviceSaveVO` 必填,**调用方自填**,不是自动生成的 token |
| `signKey` / `encryptKey` / `encryptVector` / `encryptMethod` | 信封验签加解密用;模拟测试设 `encryptMethod=0` |

网关经 `topo/add` 建子设备(`conversionDeviceBySaveSubDevice`)是除 `id` 外整行复制父网关,**账号密码、签名 / 加密密钥也一样**;`deviceIdentification` = 上报的 `nodeId`,`clientId` 新生成。

## 连接认证代码

`DeviceServiceImpl.authClient`(请求 `DeviceAuthenticationQuery`,响应 `DeviceAuthenticationResultVO`):

- 按 clientId 查设备缓存 → `authMode` 一致 → 状态不在 `DISCONNECTION_STATE_COLLECTION`(未激活 / 已锁定)→ 账号密码 → SSL 时按 `certSerialNumber` 查 CA(见 [device-product-admin.md](device-product-admin.md))。
- HTTP:通过 200、不通过 403、不支持的 `protocolType` 400、异常 500。插件要 `certificationResult=true`。
- 商业版的 403 带 `reason`(`BAD_CREDENTIALS` / `TENANT_DISABLED` / `TENANT_EXPIRED` / `LOGIN_LOCKED`);租户状态在密码校验通过后才查。**平台自己出错必须返回 500,不能返回 403**:设备收到「密码错误」可能不再重试。
- 认证与 ACL 预加载解耦:ACL 拉取失败降级为空列表,仍算认证通过。
- 平台不支持 MQTT 5 增强认证,客户端的 CONNECT 不要带 Authentication Method。

## 上行的归属规则

报文里的设备标识由设备自己填写,写 handler 时按上报设备校验:

- 只处理 topic 对应设备自身及其下同租户子设备(`nodeType=SUBDEVICE` 且 `gatewayId` 指向它),其余条目丢弃;网关号取 topic,不取载荷。源码里有 `ReportedDeviceOwnership` 时直接用它。
- `topo/update` / `delete` 只针对子设备,`topo/secretKey` 只回复发起请求的设备本身。
- `topo/add` 只由网关设备发。

## 排查用的代码事实

- 子设备 `nodeId` 保存时不校验字符;含 `-` 等时过不了 `TdsSqlGuard`(`^[A-Za-z_][A-Za-z0-9_]{0,191}$`),整条 `/datas` 进 DLT。
- `device` 表 `device_identification` / `client_id` 唯一索引不含 `deleted`,控制台建设备同样不能复用删过的标识。
- 批量造测试设备 `POST /link/device/generator/generate` 绕过 `saveDevice`,限制见 [device-product-admin.md](device-product-admin.md)。

---

> 📌 **最后核对**:2026-12-24(归属规则、共享密钥、拒绝原因),其余代码核对 2026-12-19/20;官网比对 2026-12-22。

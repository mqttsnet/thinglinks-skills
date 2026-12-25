# 设备接入(凭证 / 连接鉴权)

> 官网:[接入说明](https://thinglinks.mqttsnet.com/develop/mqtt/overview.md)、[WebSocket 接入](https://thinglinks.mqttsnet.com/develop/access/websocket.md)、[网关与子设备](https://thinglinks.mqttsnet.com/develop/mqtt/gateway.md)、[报文格式](https://thinglinks.mqttsnet.com/develop/mqtt/message-format.md)。本篇只写官网没有的代码细节。

相关:上行路由见 [uplink-pipeline.md](uplink-pipeline.md),ACL 见 [acl-topic-match.md](acl-topic-match.md),WS 服务端见 [ws-downlink-broadcast.md](ws-downlink-broadcast.md),证书与断开设备见 [device-product-admin.md](device-product-admin.md)。

## 鉴权面怎么访问

- BifroMQ 插件**经网关**(加 `/link` 前缀)调 `/anyTenant/deviceOpen/clientConnectionAuthentication`,租户取 clientId 的 `@租户` 后缀。网关 context-path `/api` 由 `ContextPathFilter` 剥掉,带不带都能通。
- 商业版 1.0.9 必须配共享密钥:平台 `thinglinks.security.device-access.broker-token`(`THINGLINKS_BROKER_TOKEN`)与插件 `brokerToken` 填同一个值,走请求头 `X-ThingLinks-Broker-Token`(`BrokerTokenVerifier`)。没配或不一致返回 401,WebSocket 设备(微服务部署)也连不上。
- 插件的 `baseUrl` 填网关(18760),不要直连 link:商业版服务端口只认网关 / 内部服务签名,直连全部 403。见 [../security/internal-api-governance.md](../security/internal-api-governance.md)。

## 凭证从哪来

| 凭证 | 来源 |
| --- | --- |
| `clientId` | `{雪花}@{tenantId}`(`SnowflakeIdUtil.nextId()`) |
| `deviceIdentification` | 另一个雪花(topic / payload 里的 `deviceId`);连接时不能用它当 clientId |
| `username` / `password` | `DeviceSaveVO` 必填,**调用方自填**,不是自动生成的 token |
| `signKey` / `encryptKey` / `encryptVector` / `encryptMethod` | 信封验签加解密用;模拟测试设 `encryptMethod=0` |

- 商业版的设备列表和详情不带密码、密钥,用 `GET /device/credentials/{id}`(单独授权)。更新时这几项留空表示沿用原值。
- `topo/add` 建子设备(`conversionDeviceBySaveSubDevice`):账号密码、认证方式、证书、签名 / 加密密钥沿用父网关,`deviceIdentification` = 上报的 `nodeId`,`clientId` 新生成。商业版可在请求里带 `productIdentification` 指定子设备产品,不带时用网关的产品和版本;开源版 1.5.0 固定用网关的产品。

## 连接认证代码

`DeviceServiceImpl.authClient`(请求 `DeviceAuthenticationQuery`,响应 `DeviceAuthenticationResultVO`):

- 查设备缓存 → `authMode` 一致 → 状态不在 `DISCONNECTION_STATE_COLLECTION`(未激活 / 已锁定)→ 账号密码 → SSL 时验证书 → 商业版再查租户是否停用、到期。
- HTTP:通过 200、不通过 403、不支持的 `protocolType` 400、异常 500。插件要 `certificationResult=true`。
- 商业版的 403 带 `reason`:`BAD_CREDENTIALS` / `TENANT_DISABLED` / `TENANT_EXPIRED`,HTTP 接入另有 `PROTOCOL_MISMATCH`(`DeviceAuthRejectReasonEnum`,名称不能改)。MQTT、WebSocket、HTTP 共用 `DeviceConnectionAuthenticator`。**平台自己出错必须抛出去返回 500,不能返回 403**:设备收到「密码错误」可能不再重试。
- 商业版认证失败限频(`DeviceAuthThrottle`):同一 IP + clientId 一分钟 10 次(拿不到 IP 时 100 次),超过后直接 403、没有 `reason`。租户状态本机缓存 60 秒。
- ACL 拉取失败降级为空列表,仍算认证通过。
- 平台不支持 MQTT 5 增强认证,客户端的 CONNECT 不要带 Authentication Method。

## 设备 HTTP 接入(商业版)

给不能保持连接的设备用。官网 [HTTP 设备接入](https://thinglinks.mqttsnet.com/develop/access/http.md)写的是自己部署适配服务,适用于开源版;商业版 1.0.9 直接用下面的接口。代码在 broker `broker/http/`(`DeviceOpenHttpController` → `HttpDeviceAccessService`),主题、报文和处理流程与 MQTT 相同。

| 接口(经网关,`Authorization: Basic` 用设备的用户名密码) | 用途 |
| --- | --- |
| `POST /broker/anyUser/deviceOpenHttp/{clientId}/messages?topic=` | 上报,最大 256 KB;不带 `topic` 时按 `#` 交给渠道 `http` 的脚本。返回还有几条下行没取 |
| `GET /broker/anyUser/deviceOpenHttp/{clientId}/messages?max=10` | 取走命令和平台应答,每条只返回一次 |

- **产品的协议类型必须是 HTTP**:下行按产品协议发,MQTT 产品改用 HTTP 上报会收不到命令,所以直接拒绝。
- 200 只表示已存进 Kafka;503 要让设备重发。
- 在线靠请求:两个接口都可带 `keepAlive`(秒,默认 300,10–86400),超过 1.5 倍没有请求算离线(`HttpDeviceSessions`、`HttpSessionTimeoutChecker`)。

## 上行的归属规则

报文里的设备标识由设备自己填写,写 handler 时按上报设备校验:

- 只处理上报设备自身及其下同租户子设备(`nodeType=SUBDEVICE` 且 `gatewayId` 指向它),其余条目丢弃。商业版用 `UplinkMessageVerifier.open` 确认发送方,用 `isReportedDeviceOwned` 判断条目,见 [uplink-pipeline.md](uplink-pipeline.md)。
- `topo/add` 只由网关发;`topo/update` / `delete` 只针对子设备;`topo/secretKey` 只回复设备本身。

## 排查用的代码事实

- 子设备 `nodeId`:商业版只接受 `[A-Za-z0-9_]{1,64}`,否则应答 `nodeId is invalid`。开源版 1.5.0 不校验,含 `-` 等时过不了 `TdsSqlGuard`,整条 `/datas` 进 DLT。
- 删过的设备标识:商业版可以再用(唯一索引带 `active_flag`);开源版 1.5.0 的唯一索引不含 `deleted`,不能复用。
- 商业版删除网关前要先删掉或移走子设备。

---

> 📌 **最后核对**:2026-12-25,商业版 `298746039`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

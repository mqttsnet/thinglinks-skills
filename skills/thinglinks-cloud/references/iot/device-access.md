# 设备接入 + 上行(连接 / 鉴权 / ACL / 上行帧 / 凭证)

设备怎么连上平台、怎么上报。**下发 / 校验**见 `testing.md`。鉴权/ACL 是 BifroMQ 插件→cloud 的 HTTP 面(`/anyTenant/deviceOpen/**`,**经网关**加 `/link` 前缀,无 token;连接鉴权的租户从 clientId 的 `@租户` 后缀取,ACL 校验的租户取请求体 `tenantId`)。插件默认 `baseUrl: http://127.0.0.1:18760`(网关);商业版服务端口只认网关 / 内部服务签名(`X-Thinglinks-Internal-Auth`),把 `baseUrl` 改成直连 link 端口会全部 403、设备一台都连不上;开源版 1.5.0 未合入签名。签名机制见 [../security/internal-api-governance.md](../security/internal-api-governance.md)。

## 凭证派生(设备新增时)

| 凭证 | 来源 |
| --- | --- |
| `clientId` | **`{雪花}@{tenantId}`**(`SnowflakeIdUtil.nextId()` + `@` + 租户) |
| `deviceIdentification` | 另一个雪花(topic/payload 里的 `deviceId`) |
| `username` / `password` | **新增时调用方自填**(`DeviceSaveVO` 必填),原样存库;鉴权时明文 equals,**不是自动生成的 token**。网关经 `topo/add` 新增的子设备:除 `id` 外整行复制父网关(产品、绑定版本、账号密码、签名 / 加密密钥、描述、位置都相同,`conversionDeviceBySaveSubDevice`),`deviceIdentification` = 上报的 `nodeId`,`clientId` 新生成;子设备要用自己的产品 / 物模型,只能在控制台建子设备并选所属网关 |
| `authMode` | 0=账号密码 / 1=SSL(SSL 也要先过账号密码,再验 CA,见下文⑤) |
| `signKey`/`encryptKey`/`encryptVector`/`encryptMethod` | 信封加解密用;模拟测试设 `encryptMethod=0`(明文)免 SM4/AES |

## 连接鉴权

`POST /link/anyTenant/deviceOpen/clientConnectionAuthentication`(BifroMQ 连接时调)
- 请求 `DeviceAuthenticationQuery`:`clientIdentifier`(`{雪花}@{租户}`)、`username`、`password`、`protocolType`(MQTT/WEBSOCKET)、`authMode`、SSL 时 `clientCertificate`。
- **通过条件**(`DeviceServiceImpl.authClient`):① 按 clientId 查到设备(`linkCacheDataHelper.getDeviceCacheVO`,否则"设备不存在")② `authMode` 与设备一致 ③ 状态不是未激活 / 已锁定(`DISCONNECTION_STATE_COLLECTION`)④ **`username==设备.userName` 且 `password==设备.password`**(明文 equals)⑤ SSL(`authMode=1`):账号密码照常比对后,再按设备的 `certSerialNumber` 查 CA,只认 `ISSUED` 状态,`CertificateVerifierUtil.verify` 依次校验客户端证书有效期、Issuer DN 和签名。CA 管理与 SSL 测试器见 [device-product-admin.md](device-product-admin.md)。
- HTTP 状态:通过 200;认证不通过 403;不支持的 `protocolType` 400;异常 500。插件只认 2xx + `certificationResult=true`。
- 响应 `DeviceAuthenticationResultVO`:`certificationResult`(BifroMQ 看这个)、`errorMessage`、`deviceInfoResult`(productIdentification/signKey/encryptKey…)、`aclRuleListResult`、`tenantId`。
- 连接认证与 ACL 预加载解耦:`authClient` 通过即设备合法;ACL 拉取失败可降级为空列表,真正 publish/subscribe 权限在 `clientAclValidation` 判定。

## 发布 / 订阅 ACL

`POST /link/anyTenant/deviceOpen/clientAclValidation`(每次 pub/sub 调)
- 请求 `DeviceAclCheckQuery`:`tenantId`(必填)、`clientIdentifier`、`topic`、`actionType`(**1=PUBLISH / 2=SUBSCRIBE / 3=UNSUB**)。
- 响应 `DeviceAclCheckResultVO`:`allowed` + `errorMessage`("Device Not Found" / "Not ACL Rule"…)。
- 响应状态:允许 200、拒绝 403、动作类型非法 400、异常 500;插件只把 200 当允许。
- **判定**:`DeviceAclRule` 按 `priority` 升序,**首个 `topicPattern` 命中 → 用其 decision**(放行/拒绝);**无匹配 → 默认拒**,**无规则 → 拒**。规则分产品级(`ruleLevel=0`)/设备级(`1`),占位符 `${app_id}` / `${user_name}` / `${device_identification}` / `${product_identification}` / `${device_sdk_version}` 按设备替换。
- **插件侧前置**:打包的插件 `config.yaml` 里 `acl.enabled: false`(**默认不做 ACL**);开启后插件先用连接时随认证结果下发的规则在本地匹配并缓存结果(打包配置 10 分钟),元数据里没有适用规则才调这个接口。完整顺序见 `acl-topic-match.md`。
- ⚠️ 开启 ACL 后:topic 是**斜杠开头**(`/v1/devices/{id}/datas`),要发数据 ACL 必须放行**带前导 `/` 的模式**(如 `/#` 或 `/+/devices/+/#`);**不自动建默认规则,没建就全拒**;改了规则要等插件缓存过期。

## MQTT 上行 topic → handler

`DevicePublishProcessor` → `TopicHandlerFactory` 按 `order()` 排序后取 `topicPattern()` 正则(Java `matches` 全匹配)首个命中(无则 `DefaultHandler`,只告警不落库)。内置 handler 都是 `^/([^/]+)/devices/([^/]+)/…$`,group2 = deviceId。

| topic | handler |
| --- | --- |
| `/{v}/devices/{id}/datas` | **DeviceDatasHandler**(属性/数据上报 → TDengine + 影子) |
| `/{v}/devices/{id}/commandResponse` | CommandResponseHandler |
| `/{v}/devices/{id}/topo/{add,update,delete,query}` | 子设备增删改查 Handler |
| `/{v}/devices/{id}/topo/{secretKey,timeSyncRequest}` | SecretKey / TimeSync |
| `/{v}/devices/{id}/topo/ota{Pull,Report,ReadResponse,CommandResponse}` | OTA 各 Handler |
| `/{v}/devices/{id}/model/query` | **ModelQueryHandler**(设备按产品标识 + 版本序号拉取物模型完整定义,应答发到 `/model/queryResponse`) |
| `/{v}/devices/{id}/chatgpt/request` | ChatgptRequestHandler |
| 不匹配 | DefaultHandler(可配 `topicPattern=#` 的规则脚本兜底) |

> ⚠️ 载荷里的设备标识由设备自己填写,开发分支上 `topo/{update,delete,query}` 与四个 OTA 上行只按它处理,同租户任一已认证设备都能删改、查询别的设备或替它上报 OTA。待合入的商业版 `hotfix/2026.12-cloud-ownership-audit`、开源版 `fix/cloud-ownership-audit` 起:MQTT 入口只处理上报设备自身及挂在它下面的同租户子设备(`nodeType=SUBDEVICE` 且 `gatewayId` 指向上报设备;`topo/update`、`topo/delete` 不含自身,`topo/query` 含自身),其余条目按「设备不存在」返回;`topo/add` 在上报设备不是网关时整批失败、`data` 为空,`nodeId` 同时与设备标识和 clientId 查重。网关号取 topic,不取载荷;北向接口行为不变。

**子设备在线状态与标识**(商业版 1.0.9 / 开源版 1.5.0 开发分支,代码相同;2026-12-20 开发环境网关模拟器实测一致):

- 网关断线时 `updateDeviceConnectionStatusByEvent` 把它名下子设备一起置离线;网关重新上线**不会**恢复子设备,要由网关发 `topo/update`。子设备离线期间,网关代报的 `/datas` 照常入库。
- `topo/add` 应答顶层 `statusCode` 只表示上报方是不是网关,每个子设备成没成看 `data[].statusCode`。开发分支上非网关设备的请求顶层失败,子设备照样建出来(修复见上方 ownership 分支)。
- `nodeId` 不校验字符。含 `-` 时注册成功,但时序子表名过不了 `TdsSqlGuard` 标识符校验(`^[A-Za-z_][A-Za-z0-9_]{0,191}$`),该设备所在的整条 `/datas` 批量写失败进 DLT,同一报文里网关自己的数据也一起丢。标识只用字母、数字、下划线。
- `device` 表的 `device_identification` / `client_id` 唯一索引不含 `deleted`,逻辑删除过的标识不能再注册(控制台建设备同理)。

> `model/query` 挂在 `model/` 而不是 `topo/` 下是有理由的:`topo/` 那一族是拓扑、密钥、时间同步、OTA
> (functionType 1/2/4/5),而 functionType 3「物模型通信」(`datas` / `command` / `commandResponse`)
> 全都不在 `topo/` 下,`model/query` 与它们同族。**与 `topo/query` 的分工**:后者返回设备档案,
> 前者只返回产品物模型,不含任何设备信息。

**`/datas` 报文 = 信封**(`ProtocolDataMessageDTO`):
```json
{ "head": { "cipherFlag": 0, "mid": 123, "timeStamp": 1700000000000 },
  "dataBody": { "devices": [ { "deviceId": "{id}",
    "services": [ { "serviceCode": "Temperature", "data": { }, "eventTime": 1700000000000 } ] } ] },
  "dataSign": "<SHA256 签名>" }
```
`cipherFlag` 0 明文 / 1 SM4 / 2 AES;签名/密钥取自设备缓存。格式校验(`validateProtocolData`)要求 `head.mid > 0`、`head.timeStamp > 0`、`cipherFlag` 在 0–2、`dataSign` 是字符串;**`dataSign` 为空串时不验签**,非空则必须等于 `sha256Hex(timeStamp + ":" + signKey)`。明文测试用 `cipherFlag=0` + `dataSign:""` 即可。

> 已知问题(待合入):开发分支的 BifroMQ 事件采集插件在一次 `DISTED` 分发携带多条消息时只上报一条,其余上行丢失;`hotfix/2026.12-bifromq-auth-disted`(商业版)/ `fix/bifromq-auth-disted`(开源版)起改为逐条上报,见 [`bifromq-plugin` 的 event-collector](../../../bifromq-plugin/references/event-collector.md)。同一分支还把 MQTT 5 增强认证(CONNECT 带 Authentication Method)改为一律拒绝;合入前开发分支的桩实现会放行这类连接。

## WS 接入 + 上行帧

端点经网关路由 `wsBroker`:`ws://<网关>/wsBroker/anyUser/deviceOpenSocket/accessProtocol/socket/{tenantId}/{clientId}?username=U&password=P`(broker 内路径 `/anyUser/deviceOpenSocket/...`;商业版直连 broker 端口握手 403)。`DeviceOpenAccessProtocolWebSocketHandler`(Spring `TextWebSocketHandler`)建连时**同步**调同一 `clientConnectionAuthentication`(`authMode=0`、`protocolType=WEBSOCKET`),租户取**路径段**,缺失退到 clientId 的 `@租户` 后缀;同 clientId 重复接入会顶掉旧连接(先发 KICK)。
- **上行**:`{"topic":"/v1/devices/{deviceId}/datas","payload":"<信封 JSON 字符串>"}`;心跳 `{"type":"PING"}`(回 `PONG`)。非 `{topic,payload}` 的裸文本/hex → 整体当 `payload`、`topic` 兜底为 `#`(可被 `topicPattern=#` 脚本转换)。→ Kafka `websocket.distribution.completed.topic`,与 MQTT 上行**汇到同一 TopicHandler 路由**。
- **越权门**(`WsTopicOwnership`):平台形状 topic `/{v}/devices/{id}/…` 的 `{id}` 必须是本连接设备,否则丢弃(`[ws-acl] 拒绝越权上行`);网关代子设备上报用网关自己的 topic。WS 侧**不按 ACL 规则匹配**,与 MQTT 不同。
- 文本帧上限默认 32 KB(`thinglinks.ws.max-text-message-size`),超了 Tomcat 以 1009 直接关连接,设备侧表现为「连上就断」。
- **下行**:`WsProtocolMessage` `{"type":"DOWN","topic":…,"payload":…,"messageId":…,"ts":…}`(另有 KICK/RECONNECT/PONG)。

## 模拟设备(测试)

- **MQTT**:clientId = `{设备雪花}@{租户}`、user/pass = 建设备时设的值 → BifroMQ 调 `clientConnectionAuthentication` 须返 `certificationResult:true` →(插件开了 ACL 时)建一条放行前导 `/` 的 `DeviceAclRule`(否则 pub 全拒)→ publish 到 `/v1/devices/{deviceIdentification}/datas`,体为信封(`cipherFlag=0` + `dataSign:""` 或正确签名)。
- **WS**:连上面经网关的 ws URL → 发 `{"topic":"/v1/devices/{deviceId}/datas","payload":"<信封字符串>"}`;心跳 `{"type":"PING"}`(默认超时 90s、每 30s 扫一次,所以约 90–120s 无任何上行会被服务端关闭)。

## ⚠️ 反幻觉

- 凭证就是设备行的 `userName`/`password`(明文 equals),**不是 token**;模拟前先建好设备记下这俩值。
- 插件开启 ACL 时 **无规则 = 拒**,topic 带前导 `/`,放行模式也要带 `/`;插件默认 `acl.enabled: false`。
- WS 上行的**内层 `topic` 决定路由**(和 MQTT 一样);心跳是 `{"type":"PING"}`。
- 端点为 controller 相对路径,经网关加前缀;类名/行号随版本演进,核对真实代码。
- 批量造测试设备:`POST /link/device/generator/generate`(`tenantId` 必须等于当前登录企业;生成的设备账号密码取请求参数,只用于测试环境)。该接口绕过 `saveDevice`:不填绑定版本、不设 `signKey`。某批失败也返回成功,见 [device-product-admin.md](device-product-admin.md)。

---

> 📌 **最后核对**:2026-12-20(子设备在线状态与标识一节对照 `2faf2f0bb` / 开源版 `824e1c78` 的 link `DeviceServiceImpl`、tds `TdsSqlGuard`、`thinglinks_base.sql`),其余 2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)link / mqs / broker、`bifromq-plugin-pro`(`feature/2026.12-feature-syncCode`,待合入分支 `hotfix/2026.12-bifromq-auth-disted`)认证插件与打包配置、`thinglinks-util-pro` 协议工具,与开源版 `thinglinks`(`feature/202612_v1.5`);两版 link / mqs / broker 代码一致,差异只有服务端口的内部签名。

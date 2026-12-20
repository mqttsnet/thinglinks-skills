# 下行命令 + OTA

下行分两层:**① 业务层**构造平台标准报文(`thinglinks-link` 的 `DeviceCommandServiceImpl`、mqs 上行应答的 10 个 handler);**② 传输层** `DeviceDownlinkFacade` 按协议(MQTT/WS/TCP)把报文投到 broker。业务层只管"发什么",传输层只管"怎么送"。

> **OTA 例外**:`OtaTaskExecutionHandler` 还没接 `DeviceDownlinkFacade`,自己按协议二选一直调 `MqttBrokerOpenInnerFacade` / `WebSocketBrokerOpenInnerFacade`(WEBSOCKET 走 WS,其余一律 MQTT,TCP 产品也发 MQTT),见下文「OTA 命令」。

## 下发链路总览

```
① 业务层(link 命令 / mqs 上行应答 handler;OTA 不走这条,见下文)
   buildCommandMessage / cloudReq 业务体  →  JSON.toJSONString 一次  →  JSON 串
   → protocolMessageAdapter.buildResponse(json, encryptionDetails)   // 明文还原成对象塞 dataBody;密文加密
   → 拼下行 topic(见下)→ messageContent
   → DownlinkCommand.builder(){protocolType, tenantId, clientId, topic, qos, payload=messageContent, ...}
② 传输层
   → DeviceDownlinkFacade.dispatch(DownlinkCommand)
        ├ boot 部署:进程内直调 → DeviceDownlinkDispatchService
        └ cloud 部署:DeviceDownlinkApi(客户端接口 → thinglinks-broker-server)
                       → POST /inner/deviceDownlinkOpen/dispatch → DeviceDownlinkController → DeviceDownlinkDispatchService
   → DeviceDownlinkDispatchService 按 protocolType 选 sender(空/未知 → 兜底 MQTT)
        ├ MQTT      → MqttDownlinkSender      → MqttBrokerService.publishMessage      → BifroMQ /pub
        ├ WEBSOCKET → WebSocketDownlinkSender → WebSocketBrokerService.publishMessage → 节点注册表定位 → 本节点直推 / Redis Stream 投给持有节点(见 ws-downlink-broadcast.md)
        └ TCP       → TcpDownlinkSender(占位,暂 R.fail)
   → link 命令记录指令(device_command type=0,content 存实际发出的 cloudReq + topic,带 commandIdentification);
     mqs 应答 handler 不落记录、不看派发结果
```

## DeviceDownlinkFacade(协议无关下行入口)

**Facade 在 `buildCommandMessage` / `buildResponse` 之上**,只做"协议感知的投递",不碰报文构造 —— 业务层把构造好的报文塞进 `DownlinkCommand.payload` 再交给它。

| 类 | 模块 / 包 | 职责 |
| --- | --- | --- |
| `DeviceDownlinkFacade`(接口) | broker-api `com.mqttsnet.thinglinks.broker` | 唯一方法 `R<?> dispatch(DownlinkCommand)` |
| `DeviceDownlinkFacadeImpl`(boot) | broker-boot-impl | 单体部署:直调 `DeviceDownlinkDispatchService` |
| `DeviceDownlinkFacadeImpl`(cloud) | broker-cloud-impl | 微服务部署:走 `DeviceDownlinkApi`(两个同名实现,按部署只上一个) |
| `DeviceDownlinkApi`(客户端接口) | broker-cloud-impl `broker.api` | `@HttpExchange("/inner/deviceDownlinkOpen")` + `@PostExchange("/dispatch")`;服务组 `thinglinks-broker-server` 与 fallback `DeviceDownlinkApiFallback` 在 `BrokerServerHttpServiceConfiguration` 里绑。**两版(商业版 1.0.9 / 开源版 1.5.0)写法一致**;开源版 1.4.x 是 `@FeignClient(name=…, path=…, fallback=…)` —— 见 `../system/service-rpc.md` |
| `DeviceDownlinkController` | broker-controller | 收内部调用 → `DeviceDownlinkDispatchService.dispatch` |
| `DeviceDownlinkDispatchService` | broker-biz `broker.downlink` | **真派发器**:启动期建 `Map<protocol→DownlinkChannelSender>`,按 `protocolType`(转大写)选;空/未知 **兜底 MQTT**(告警 `[downlink] 协议[…] 无对应通道,兜底 MQTT`);sender 异常收进 `R.fail` |
| `DownlinkChannelSender`(接口 SPI) | broker-biz `broker.downlink` | `supportedProtocol()` + `send(DownlinkCommand)`;实现 `MqttDownlinkSender` / `WebSocketDownlinkSender` / `TcpDownlinkSender` |
| `DownlinkCommand`(DTO) | broker-entity `vo.query` | 协议无关载体:`protocolType/tenantId/clientId/deviceIdentification/topic/qos/payload/forceBase64Decode/clientType/expirySeconds/reqId` |

- **协议常量** `DownlinkProtocols`:`MQTT` / `WEBSOCKET` / `TCP`,对齐 `ProtocolTypeEnum.getValue()`;协议由 `LinkCacheDataHelper.resolveProtocolType(productIdentification, boundProductVersionNo)` 推出(先取该版本物模型快照的 `protocolType`,取不到退产品缓存)再塞进 `DownlinkCommand`。
- **sender 默认值**:MQTT `clientType` 缺省 `web`、`expirySeconds` 缺省 `3600`,`forceBase64Decode=null` 时自动探测 Base64;link 命令固定 QoS 2(`QosEnum.EXACTLY_ONCE`)。
- **调用点**:link `DeviceCommandServiceImpl.buildAndSendMessage`(注入 `DeviceDownlinkFacade`);mqs `AbstractMessageHandler.sendMessage`(被 **10 个**上行应答 handler 复用:TimeSyncRequest / OtaPull / OtaReport / SecretKey / Add·Update·DeleteSubDevice / QueryDevice / ChatgptRequest / **ModelQuery**)。
- **访问边界**:`/inner/deviceDownlinkOpen` 是服务间接口,经网关访问应被拒绝;控制台下发走 `/link/deviceCommand/issueCommands`。商业版的服务端口另外只认网关 / 内部服务签名 `X-Thinglinks-Internal-Auth`(HTTP Interface 客户端自动加),直连 broker 端口调它会 403;开源版 1.5.0 未合入签名。
- **反幻觉**:link 命令与 mqs 应答的协议分支已收敛进 `DeviceDownlinkDispatchService`,调用方不再 if/else(OTA 除外,见上)。**不存在**"broker-api 里的 `@Component` 派发器";broker-api 只有 `DeviceDownlinkFacade` 接口。
- WS 协议的投递细节(节点注册表 + Stream 定向投递)见 **`ws-downlink-broadcast.md`**。

## 下行 topic 规则

| 用途 | 模板 | 出处 |
| --- | --- | --- |
| 命令下发 | `/{sdkVersion}/devices/{deviceId}/command` | `DeviceCommandServiceImpl.generateResponseTopic` |
| OTA 命令 | `/{deviceSdkVersion}/devices/{deviceIdentification}/topo/otaCommand` | `OtaTaskExecutionHandler.generateResponseTopic` |

> `sdkVersion` 取接收方的 `deviceSdkVersion`(缺失时字面量 `defaultSdkVersion`),如 `v1` → `/v1/devices/xxx/command`。子设备命令发到**父网关**的 topic 上,见下节;OTA 命令没有这层处理,始终发到设备自己的 topic。
>
> **OTA ≠ 仅下行**:OTA 还有上行侧动作 —— 升级成功 / 设备版本上报会触发 `OtaModelVersionSwitcher` 把设备绑定产品版本迁到升级包配置的目标(影子)版本(幂等 + fail-soft,不打断 OTA 主流程),详见 `iot/ota.md`。

## 子设备命令:业务目标与接收方分开

`DeviceCommandServiceImpl.buildAndSendMessage` 里一条命令有两个角色:

| 角色 | 取谁 | 决定什么 |
| --- | --- | --- |
| 业务目标 `businessTarget` | 被下发的设备本身 | 业务体里的 `deviceIdentification` |
| 接收方 `recipient` | 普通设备 / 网关是自己;**子设备是父网关** | 信封加密参数、下行 topic(网关自己的 `deviceSdkVersion` 与标识)、`protocolType`(按网关的产品与绑定版本解析)、`DownlinkCommand` 的 `clientId` / `deviceIdentification` |

子设备逐项校验,任一不满足抛 `BizException`、**命令不发**:`gatewayId` 非空且不是自身 → 网关缓存存在 → 网关 `nodeType` 为网关且标识等于 `gatewayId` → 与子设备同租户。

- 信封构造抛异常或返回 null 同样中止,不会退化成发 `{}`。日志只记目标 / 接收方标识、`cipherFlag` 和异常类型,**不记**加密参数、载荷和异常文本(可能带密钥材料)。

## OTA 命令(独立发送路径)

`OtaTaskExecutionHandler.sendOtaUpgradeCommand`:取设备缓存 → `JSON.toJSONString(commandRequest)` 一次 → `buildResponse` → 按 `resolveProtocolType` 结果:`WEBSOCKET` 走 `WebSocketBrokerOpenInnerFacade.sendMessage`,其余走 `MqttBrokerOpenInnerFacade.sendMessage`(QoS 2、`expirySeconds=3600`)。
- 信封参数取**设备自己**的缓存。⚠️ `EncryptionDetailsDTO.builder()` 没给 `mId`:该 DTO 用 Lombok `@Builder` 且字段默认值没加 `@Builder.Default`,builder 路径下 `mId` 为 `null`,所以 **OTA 命令信封的 `head.mid` 是 `null`**;按 `mid > 0` 校验的设备 / Edge 会拒收。link 命令显式 `.mId(Snowflake)`;mqs 应答 handler 用 `buildResponse(请求信封, …)` 重载,沿用请求的 `head.mid`。
- 记录写 `device_command`,`commandType=2`(`OTA_COMMAND_RESPONSE`,枚举描述「OTA命令下发」),content 为派发结果,remark 带升级任务 ID / 名称;`commandIdentification` 列由 `saveDeviceCommand` 自动补一个 Snowflake,但它没写进 OTA 命令体,不能用来关联回执。
- 要让 OTA 也支持子设备经网关或 TCP 通道,需先把它迁到 `DeviceDownlinkFacade`。

## ⚠️ 单次序列化(避免多层转义)

`buildCommandMessage`(`DeviceCommandServiceImpl`)/ OTA(`OtaTaskExecutionHandler`)内部**已 `JSON.toJSONString` 一次**,返回 JSON 串。**不能再** `.map(JSON::toJSONString)`:

```java
// 对(命令):buildCommandMessage 内部已序列化一次
String commandMessageJson = buildCommandMessage(businessTarget, commandRequest);
// 对(OTA):同样只一次
String commandMessageJson = JSON.toJSONString(commandRequest);
ProtocolDataMessageDTO msg = protocolMessageAdapter.buildResponse(commandMessageJson, encryptionDetails);
```
`buildResponse` 明文时 `isTypeJSON ? readValue : ...` 把**单次**序列化的串还原成对象塞 dataBody;传双重的留一层转义 → 指令记录 dataBody 多层 `\\\"`。

## cloudReq 业务体(明文)

```json
{"cmd":"setBrightness","commandIdentification":"1900000000000000001","deviceIdentification":"...",
 "msgType":"cloudReq","params":{"brightness":1},"productIdentification":"...",
 "serviceCode":"default_attributes_controls","versionNo":"..."}
```
明文(cipherFlag=0)→ 信封 dataBody 是该 JSON **对象**(非转义串)。`CommandIssueRequestParam` 里 `deviceIdentification`(或 `ALL`)、`productIdentification`、`msgType`(约定 `cloudReq`)、`serviceCode`、`cmd`、`params` 都必填;`versionNo` 可选(记录 / 追溯用);`commandIdentification` 由平台生成,传了也会被覆盖。`ALL` 只展开该产品下**已激活**的设备。

## 命令关联:commandIdentification(不是 mid)

- `processSingleCommand` 给**每台具体设备**生成一个新的 `commandIdentification`(Snowflake,`ALL` 展开后也不复用),写进 cloudReq 业务体,并落到下发记录(`device_command`,`commandType=0`)的同名列。信封 `head.mid` 是另一个独立的 Snowflake,不能拿来关联。
- 设备 / 网关回 `/commandResponse` 时应在 `deviceRsp` 体里**原样带回 `commandIdentification`**。mqs `EventCommandService` 另存一条响应记录(`commandType=1`),把带回的值写进 `commandIdentification`;**不回写原下发记录**。响应记录的设备当前取 topic 上的设备,子设备命令时就是网关;待合入的商业版 `hotfix/2026.12-command-response-attribution`、开源版 `fix/command-response-attribution` 改为按体内 `deviceIdentification` 记到子设备名下(只认挂在该网关下、同租户的子设备)。⚠️ 经 ThingLinks Edge 网关的子设备命令要 Edge 含 PR #19(`dev` 已合入):Edge `main` / 1.0.2 镜像拒收带 `commandIdentification` 的命令体,见 [edge-integration.md](edge-integration.md)「命令下发与回执:按 Edge 构建判读」。
- 响应记录状态按体内 `errCode` 判:`errCode == 0` → SUCCESS,其它值或缺失 → FAILURE。下发记录的状态只代表 broker 派发结果(`R.isSuccess`),不代表设备执行成功。
- 自定义报文(`sendMqttCustomMessage`)带了 `deviceIdentification` 时也落一条 `commandType=0` 记录(content 为 `{topic,payload}`),`commandIdentification` 由 `saveDeviceCommand` 自动生成。

## 加密下发(cipherFlag ≠ 0)

`EncryptionDetailsDTO{ cipherFlag, signKey, encryptKey, encryptVector, mId }`(取自接收方的 DeviceCacheVO,子设备命令即父网关,见上文)。`buildResponse → ProtocolMessageSignatureVerifierUtils.encryptMessage`(`thinglinks-protocol-starter`,商业版在 util-pro、开源版在 `thinglinks-util/`):
- `cipherFlag=0` 明文:dataBody = 还原的 JSON 对象,不加密;
- `cipherFlag=1`(SM4)/`2`(AES256):dataBody = 密文(encryptKey/encryptVector);
- **三种情况下行都会算 `dataSign` = `sha256Hex(timeStamp + ":" + signKey)`**,明文也不是空串(`dataSign=""` 只是设备上行明文时可以省略验签的写法)。`head` 为 `{mid, cipherFlag, timeStamp}`。

加密方式枚举:`DeviceEncryptMethodEnum`(0/1/2)。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)link / mqs / broker 与开源版 `thinglinks`(`feature/202612_v1.5`)代码一致(含 `DeviceDownlinkApi` 的 HTTP Interface 写法);协议工具对照 `thinglinks-util-pro` 与开源版 `thinglinks-util/` 的 `thinglinks-protocol-starter`。差异只有商业版服务端口的内部签名。

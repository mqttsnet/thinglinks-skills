# 下行命令(传输层与代码入口)

> 官网:[命令下发与响应](https://thinglinks.mqttsnet.com/develop/mqtt/command.md)、[下行链路与新协议扩展](https://thinglinks.mqttsnet.com/develop/extend/downlink.md)、[网关与子设备](https://thinglinks.mqttsnet.com/develop/mqtt/gateway.md)。本篇只写官网没有的代码细节。

两层:**业务层**构造平台报文(link `DeviceCommandServiceImpl.buildAndSendMessage`;mqs `AbstractMessageHandler.sendMessage`,被 10 个上行应答 handler 复用),**传输层** `DeviceDownlinkFacade.dispatch(DownlinkCommand)` 只管投递。

## 传输层类

| 类 | 位置 |
| --- | --- |
| `DeviceDownlinkFacade` | broker-api,唯一方法 `dispatch` |
| `DeviceDownlinkFacadeImpl` | broker-boot-impl 直调派发器;broker-cloud-impl 走 `DeviceDownlinkApi`(按部署只上一个) |
| `DeviceDownlinkApi` | `@HttpExchange("/inner/deviceDownlinkOpen")` + `/dispatch`,服务组与 `DeviceDownlinkApiFallback` 在 `BrokerServerHttpServiceConfiguration` 绑;开源版 1.4.x 是 `@FeignClient`(见 `../system/service-rpc.md`) |
| `DeviceDownlinkController` → `DeviceDownlinkDispatchService` | broker-biz `broker.downlink`,按 `protocolType`(转大写)选 `DownlinkChannelSender`;空 / 未知兜底 MQTT(日志 `[downlink] 协议[…] 无对应通道,兜底 MQTT`);异常收进 `R.fail` |
| `MqttDownlinkSender` / `WebSocketDownlinkSender` / `TcpDownlinkSender`(占位) | MQTT 走 BifroMQ `/pub`;WS 见 [ws-downlink-broadcast.md](ws-downlink-broadcast.md) |

- `protocolType` 由 `LinkCacheDataHelper.resolveProtocolType(产品, 绑定版本)` 推出(先版本快照,后产品缓存)。
- MQTT sender 缺省 `clientType=web`、`expirySeconds=3600`,`forceBase64Decode=null` 时自动探测。
- `/inner/**` 是服务间接口,不对外开放(商业版直连 broker 端口 403)。控制台走 `/link/deviceCommand/issueCommands`。
- mqs 应答 handler 不落指令记录,也不看派发结果。

## 命令业务层细节

- `CommandIssueRequestParam`:`deviceIdentification`(或 `ALL`,只展开该产品**已激活**设备)、`productIdentification`、`msgType`、`serviceCode`、`cmd`、`params` 必填;`versionNo` 可选;`commandIdentification` 传了也会被覆盖,每台设备单独生成。信封 `head.mid` 是另一个雪花,不能用来关联。
- 子设备:业务体是子设备,**接收方是父网关**(密钥、topic、sdkVersion、protocolType、clientId 全取网关)。信封构造抛异常或返回 null 就中止,不会退化成发 `{}`;日志不记密钥、载荷、异常文本。`sdkVersion` 缺失时是字面量 `defaultSdkVersion`。
- 响应由 `EventCommandService` 另存一条(`commandType=1`),**不回写原下发记录**。网关替子设备回执时,商业版 1.0.9 记到子设备名下(要同租户且挂在该网关下),开源版 1.5.0 记在网关名下。
- ⚠️ 经 ThingLinks Edge 的子设备命令要 Edge 1.0.2 及以后,见 [edge-integration.md](edge-integration.md)「命令下发与回执:按 Edge 构建判读」。
- 自定义报文(`sendMqttCustomMessage`)带 `deviceIdentification` 时也落一条 `commandType=0` 记录。

## 商业版 1.0.9:统一发送与命令回执(BifroMQ 4.x)

命令、OTA 升级指令和读取版本都经 link 的 `DeviceDownlinkSender`(`device/service/support`):换成父网关 → 编码 → `DeviceDownlinkFacade` → 重试。

- 设备上线不到 1 秒时先等满 1 秒;`/pub` 返回 `NO_MATCH`(没有订阅者)时在 1 秒内重试几次,仍没有才算失败。
- 命令编号放请求头 `client_meta_commandid`(必须小写)。回执经 `mqtt.downlink.receipt.topic` → mqs `CommandReceiptConsumer` → `applyCommandReceipts`,写到命令记录的 `receipt_status`:`DELIVERED` 设备已确认,`PUSHED` 已发出(QoS 0),`FAILED` 没有送达。
- `status` 的 `SUCCESS` 仍只表示消息服务已接收;送没送到看 `receipt_status`。
- 同一条命令可能先 `FAILED` 后 `DELIVERED`,以 `DELIVERED` 为准;原因是 `NO_RECEIVER` 时等 2 秒再决定是否重发。
- 要先保存命令记录再发送,回执可能比发送接口更早返回。

## ⚠️ OTA 命令是独立发送路径(开源版 1.5.0)

`OtaTaskExecutionHandler.sendOtaUpgradeCommand` **没接** `DeviceDownlinkFacade`:

- `WEBSOCKET` 走 `WebSocketBrokerOpenInnerFacade`,其余一律 `MqttBrokerOpenInnerFacade`(QoS 2;TCP 产品也发 MQTT)。
- topic 和信封参数都取**设备自己**的,没有改发网关,所以子设备 OTA 收不到。要支持需先迁到 Facade。
- `EncryptionDetailsDTO.builder()` 没给 `mId`(字段默认值没加 `@Builder.Default`),信封 `head.mid` 为 `null`;按 `mid > 0` 校验的设备 / Edge 会拒收。
- 记录 `commandType=2`;自动补的 `commandIdentification` 没写进命令体,不能关联回执。

信封序列化与加密见 [protocol-envelope.md](protocol-envelope.md)(业务体只能 `toJSONString` 一次)。

---

> 📌 **最后核对**:2026-12-24(商业版统一发送与回执,`97e66b36c`),其余代码核对 2026-12-19;官网比对 2026-12-22。

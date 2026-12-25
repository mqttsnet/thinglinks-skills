# 下行命令(传输层与代码入口)

> 官网:[命令下发与响应](https://thinglinks.mqttsnet.com/develop/mqtt/command.md)、[下行链路与新协议扩展](https://thinglinks.mqttsnet.com/develop/extend/downlink.md)、[网关与子设备](https://thinglinks.mqttsnet.com/develop/mqtt/gateway.md)。本篇只写官网没有的代码细节。

两层:**业务层**构造平台报文(link `DeviceCommandServiceImpl`;mqs `AbstractMessageHandler.sendMessage`,被 10 个上行应答 handler 复用,商业版封装成 `reply`),**传输层** `DeviceDownlinkFacade.dispatch(DownlinkCommand)` 只管投递。

## 传输层类

| 类 | 位置 |
| --- | --- |
| `DeviceDownlinkFacadeImpl` | broker-boot-impl 直调派发器;broker-cloud-impl 走 `DeviceDownlinkApi`(按部署只上一个) |
| `DeviceDownlinkApi` | `@HttpExchange("/inner/deviceDownlinkOpen")` + `/dispatch`,服务组与降级在 `BrokerServerHttpServiceConfiguration` 绑(见 `../system/service-rpc.md`) |
| `DeviceDownlinkController` → `DeviceDownlinkDispatchService` | broker-biz `broker.downlink`,选 `DownlinkChannelSender`;异常收进 `R.fail` |
| `MqttDownlinkSender` / `WebSocketDownlinkSender` / `TcpDownlinkSender`(占位,返回失败) | MQTT 走 BifroMQ `/pub`;WS 见 [ws-downlink-broadcast.md](ws-downlink-broadcast.md) |

- **选通道**:商业版先看设备有没有 WebSocket 会话,有就走 WebSocket,没有再按 `protocolType`;为空走 MQTT,没有通道的协议(如 TCP)返回失败。HTTP 走 `HttpDownlinkSender`:存进 Redis 等设备来取,一台最多存 100 条,满了就返回失败。设备取走时回执 `PUSHED`,状态仍是 1,不表示已执行。开源版 1.5.0 只按 `protocolType`,空 / 未知都兜底 MQTT。
- `protocolType` 由 `LinkCacheDataHelper.resolveProtocolType(产品, 绑定版本)` 推出(先版本快照,后产品缓存)。
- MQTT sender 缺省 `clientType=web`、`expirySeconds=3600`。`forceBase64Decode` 为空时,商业版按原文发,开源版自动探测;二进制要显式传 `true`。
- **下行转换(商业版)**:选定通道后、发送前,`OutboundScriptTransformer` 按产品绑定的下行脚本改写主题和报文,平台应答也会过。脚本出错或返回 `[drop: true]` 就不发,原因写进下发结果,见 [rule-script.md](rule-script.md)。
- mqs 应答 handler 不落指令记录,也不看派发结果。

## 命令业务层细节

- `CommandIssueRequestParam`:`deviceIdentification`(或 `ALL`,只展开该产品**已激活**设备)、`productIdentification`、`msgType`、`serviceCode`、`cmd`、`params` 必填;`versionNo` 可选;`commandIdentification` 传了也会被覆盖,每台设备单独生成。信封 `head.mid` 是另一个雪花,不能用来关联。
- `serial` / `parallel`(商业版):串行的前一条一台都没发出去,后面的就不执行;只看有没有发出,不等设备执行完。每台设备都有一条结果,没执行、设备不存在的也列出原因,调用方要看每条的 `status`。开源版 1.5.0 两组都是逐条全发。
- 商业版二开给设备发命令:页面入口用 `processDeviceCommandsInDataScope`(检查数据范围),服务间和规则用 `processDeviceCommands`。
- 子设备:业务体是子设备,**接收方是父网关**(密钥、topic、sdkVersion、protocolType、clientId 全取网关;经 Edge 的见 [edge-integration.md](edge-integration.md))。信封构造失败就中止。`sdkVersion` 缺失时是字面量 `defaultSdkVersion`。
- 设备响应由 `EventCommandService` 另存一条(`commandType=1`),**不回写原下发记录**。商业版查询时由 `fillResponses` 按 `commandIdentification` + 设备补上 `responded`、`responseErrCode`、`responseTime`。
- 自定义报文(`sendMqttCustomMessage`)带 `deviceIdentification` 时也落一条 `commandType=0` 记录;商业版不允许往设备上行主题发。

## 商业版 1.0.9:统一发送与命令回执

命令、OTA 升级指令和读取版本都经 link 的 `DeviceDownlinkSender`(`device/service/support`),不要另写发送路径:`prepare`(换成父网关、编码)→ `savePending` 存记录 → `deliver` → `settle`。必须先存记录再发,回执可能比发送接口更早返回。

- 设备上线不到 1 秒时先等满 1 秒;`/pub` 返回 `NO_MATCH`(没有订阅者)时在 1 秒内重试,整批一起等。
- 命令编号放请求头 `client_meta_commandid`(必须小写)。回执经 `mqtt.downlink.receipt.topic` → mqs `CommandReceiptConsumer` → `applyReceipts`。

| `status` | 含义 |
| --- | --- |
| 0 待处理 | 已存,还没发 |
| 1 成功 | 消息服务已接收,不代表送达 |
| 2 失败 | 发送失败、回执 `FAILED`,或超时没有回执 |
| 3 已签收 | 回执 `DELIVERED`(QoS 1、2 设备已确认) |
| 4 未订阅 | 设备没订阅命令主题 |

- 判断发没发出用 `DeviceCommandStatusEnum.isIssued`(1 和 3),不要只比 `SUCCESS`。回执原文在 `receipt_status` / `receipt_reason`,优先级 `DELIVERED > PUSHED(QoS 0 已发出)> FAILED > TIMEOUT`,高的覆盖低的。
- 超时靠 XXL-Job `commandReceiptTimeoutJobHandler`(消息过期时间再加 1 分钟,随调度中心脚本安装并启用);任务停了,没有回执的命令会一直停在 1。WebSocket 命令没有回执。

## ⚠️ OTA 命令是独立发送路径(开源版 1.5.0)

`OtaTaskExecutionHandler.sendOtaUpgradeCommand` **没接** `DeviceDownlinkFacade`:

- `WEBSOCKET` 走 `WebSocketBrokerOpenInnerFacade`,其余一律 `MqttBrokerOpenInnerFacade`(QoS 2;TCP 产品也发 MQTT)。
- topic 和信封参数都取**设备自己**的,没有改发网关,所以子设备 OTA 收不到。
- `EncryptionDetailsDTO.builder()` 没给 `mId`(字段默认值没加 `@Builder.Default`),信封 `head.mid` 为 `null`;按 `mid > 0` 校验的设备 / Edge 会拒收。
- 记录 `commandType=2`;自动补的 `commandIdentification` 没写进命令体,不能关联回执。

信封序列化与加密见 [protocol-envelope.md](protocol-envelope.md)(业务体只能 `toJSONString` 一次)。

---

> 📌 **最后核对**:2026-12-25,商业版 `298746039`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

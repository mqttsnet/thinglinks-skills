# 协议信封(代码与陷阱)

> 官网:[报文格式](https://thinglinks.mqttsnet.com/develop/mqtt/message-format.md)、[签名与加密实现](https://thinglinks.mqttsnet.com/develop/mqtt/crypto.md)、[属性上报](https://thinglinks.mqttsnet.com/develop/mqtt/property-report.md)。本篇只写官网没有的代码细节。

## 代码位置

编解码在 util 的 `thinglinks-protocol-starter`,入口、签名版本和两版差异见 [protocol-codec](../../../thinglinks-util/references/protocol-codec.md)。

- 信封 DTO `ProtocolDataMessageDTO`;`dataBody` 的 Java 映射 `TopoDeviceDataReportParam`(`com.mqttsnet.thinglinks.protocol.vo.param`):`devices → DeviceS{deviceId, services}`,`Services{serviceCode, data, eventTime}`。
- `eventTime` 位数不对(如 10 位秒)不报错,按当前时间入库(`DateUtils.convertOrGenerateNanoseconds`)。

### 商业版 1.0.9

- **上行**统一走 mqs `UplinkMessageVerifier.open(source, scene)`(确认发送方 → 验签 → 解密),新 handler 不要自己调 `decryptMessage`;时间同步用 `openIgnoringClock`。
- 不通过就**丢弃,不进 DLT**:日志 `[uplink] rejected … reason=`(`UplinkRejectReason`),同时写进设备动作,同一设备同一原因 60 秒记一次。
- 校验强度取产品 `security_policy`(0 兼容,默认;1 严格;2 严格且 v2 签名),要强制签名就设 1 或 2。v2 报文时间偏差上限 5 分钟;桥接接入的数据按兼容处理。
- **下行**:命令和 OTA 走 `DeviceDownlinkSender`,handler 回复用 `AbstractMessageHandler.reply`,密钥取 `LinkCacheDataHelper.buildEncryptionDetails`。只有策略为 2 的产品下发 v2 签名。

### 开源版 1.5.0

- 上行:各 handler 自己调 `validateProtocolData`(不过只 warn `协议格式不正确` 并丢弃,消息照常确认)→ `decryptMessage`;签名不符抛 `Invalid data sign`,外抛后进 DLT。
- `head.timeStamp` 填 10 位秒会解析成 Integer,强转 `long` 抛 `ClassCastException`。
- 下行 `buildCommandMessage` 内部已 `toJSONString`,别再 `.map(JSON::toJSONString)`,否则指令记录里出现多层 `\\\"`。`mid` 要显式传(OTA 现状见 [downlink-command.md](downlink-command.md))。

## 陷阱

1. **Long / BigDecimal 变 String**(`LampJacksonModule`):rule 的 JSON 响应里 `mid` / `timeStamp` 和 `decimal` 值都变成串(开源版 `decryptMessage` 因此报 `String cannot be cast to Long`)。规则脚本必须 `JSON.toJSONString(payload)` 返回。
2. **双重序列化**:传给编码方法的 dataBody 要**只序列化一次**(明文时会还原成对象)。
3. **cipherFlag 要与 dataBody 实际状态一致**;转换脚本产出明文就填 `0`。
4. 三种 `cipherFlag` 都会算 `dataSign`,明文下行也不是空串。`cipherFlag` 取设备档案 `encryptMethod`(`DeviceEncryptMethodEnum`)。

---

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

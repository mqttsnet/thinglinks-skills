# 协议信封(代码与陷阱)

> 官网:[报文格式](https://thinglinks.mqttsnet.com/develop/mqtt/message-format.md)、[签名与加密实现](https://thinglinks.mqttsnet.com/develop/mqtt/crypto.md)、[属性上报](https://thinglinks.mqttsnet.com/develop/mqtt/property-report.md)。本篇只写官网没有的代码细节。

## 代码位置

`thinglinks-protocol-starter`(商业版 `thinglinks-util-pro`,开源版 `thinglinks-util/`;包 `com.mqttsnet.basic.protocol`):`factory/ProtocolMessageAdapter`、`utils/ProtocolMessageSignatureVerifierUtils`。

- 信封 DTO `ProtocolDataMessageDTO`;`dataBody` 的 Java 映射 `TopoDeviceDataReportParam`(`com.mqttsnet.thinglinks.protocol.vo.param`):`devices → DeviceS{deviceId, services}`,`Services{serviceCode, data, eventTime}`。
- 上行:`validateProtocolData`(不过只 warn `协议格式不正确` 并丢弃,消息照常确认)→ `decryptMessage`。签名不符抛 `Invalid data sign`,handler 外抛后进 DLT。
- `eventTime` 位数不对(如 10 位秒)不报错,按当前时间入库(`DateUtils.convertOrGenerateNanoseconds`)。
- `head.timeStamp` 填 10 位秒会解析成 Integer,强转 `long` 抛 `ClassCastException`。

## 陷阱

1. **Long / BigDecimal 变 String**:`com.mqttsnet.basic.jackson.LampJacksonModule` 对 `Long`、`BigInteger`、`BigDecimal` 用 `ToStringSerializer`。rule 的 JSON 响应里 `mid` / `timeStamp` 变成串,`decryptMessage` 报 `String cannot be cast to Long`,`decimal` 值也变字符串。所以规则脚本必须 `JSON.toJSONString(payload)` 返回。
2. **双重序列化**:`buildResponse(String dataBodyJson, EncryptionDetailsDTO)` 要的是**只序列化一次**的 JSON 串(明文时会还原成对象)。`buildCommandMessage` 内部已 `toJSONString`,别再 `.map(JSON::toJSONString)`,否则指令记录里出现多层 `\\\"`。
3. **mid**:取 `EncryptionDetailsDTO.mId`,`builder()` 不传就是 `null`(OTA 现状,见 [downlink-command.md](downlink-command.md))。
4. **cipherFlag 要与 dataBody 实际状态一致**;转换脚本产出明文就填 `0`。
5. `encryptMessage` 三种 `cipherFlag` 都会算 `dataSign`,明文下行也不是空串。`cipherFlag` 取设备档案 `encryptMethod`(`DeviceEncryptMethodEnum`)。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19/20(两版 protocol-starter 一致),官网比对 2026-12-22。

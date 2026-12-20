# ThingLinks 协议信封

平台标准报文结构。编解码/签名在 `thinglinks-protocol-starter`(商业版 `thinglinks-util-pro`,开源版 monorepo `thinglinks-util/`;包 `com.mqttsnet.basic.protocol`):`factory/ProtocolMessageAdapter`、`utils/ProtocolMessageSignatureVerifierUtils`。

## 结构

```json
{
  "head":    { "mid": 123, "cipherFlag": 0, "timeStamp": 1780000000000 },
  "dataBody":{ "devices": [ { "deviceId": "<设备ID>", "services": [
    { "serviceCode": "<服务码>", "data": { "属性码": "值" }, "eventTime": 1780000000000 }
  ] } ] },
  "dataSign": ""
}
```

| 字段 | 类型 | 取值 |
| --- | --- | --- |
| head.mid | Long | 消息 ID,数值且 **> 0**,`SnowflakeIdUtil.nextLong()` |
| head.cipherFlag | Integer | `0` 明文 / `1` SM4 / `2` AES。转换产出明文 → `0` |
| head.timeStamp | Long | 13 位毫秒且 > 0,`System.currentTimeMillis()`;10 位秒级值会被解析成 Integer,解密时强转 `long` 抛 `ClassCastException` |
| dataBody.devices[].deviceId | String | 平台设备标识 deviceIdentification |
| services[].serviceCode | String | **= 物模型服务码** |
| services[].data | Object | 属性键值,**键 = 物模型 propertyCode** |
| services[].eventTime | Long | 采集时间,可省略。13 位毫秒(落库时补随机纳秒)或 19 位纳秒;其它位数(如 10 位秒)、≤0 或缺省**不报错,按当前时间入库**(mqs `DeviceDataProcessingServiceImpl` → util `DateUtils.convertOrGenerateNanoseconds`,商业版 1.0.9 / 开源版 1.5.0) |
| dataSign | String | **字段必须存在**(字符串,可为空串);空串不校验,非空则校验,见下 |

`services` 是数组(一条报文可多服务)。`TopoDeviceDataReportParam`(`com.mqttsnet.thinglinks.protocol.vo.param`)= 该结构的 Java 映射:`devices: List<DeviceS>`,`DeviceS{deviceId, services: List<Services>}`,`Services{serviceCode, data:Object, eventTime:Long}`。

## 上行校验与解密

mqs 的标准 handler(`DeviceDatasHandler` 等)先 `validateProtocolData`,再 `decryptMessage`:

1. **格式校验**(`ProtocolMessageSignatureVerifierUtils.validateProtocolData`):有 `head` 对象、有字符串类型的 `dataSign`、`mid > 0`、`timeStamp > 0`、`cipherFlag` 在 0–2。不通过只打 warn `协议格式不正确` 并丢弃,消息照常确认。
2. **解密**(`decryptMessage(body, EncryptionDetailsDTO)`):是否解密看报文 `head.cipherFlag`(不是设备档案的 `encryptMethod`),密钥取设备缓存的 `signKey` / `encryptKey` / `encryptVector`。
   - `0` 明文:dataBody 原样(是 JSON 对象,不是转义串);
   - `1` SM4 / `2` AES:按设备密钥解密。
3. **签名**:`dataSign` 非空时校验 `sha256Hex(timeStamp + ":" + signKey)`,不一致抛 `Invalid data sign`(handler 外抛,消息进死信);为空则跳过。与 `cipherFlag` 无关。

**cipherFlag 必须与 dataBody 实际加密状态一致**;转换脚本产出明文就填 `0`,否则下游按密文解密会失败。

## dataSign 签名

```groovy
import org.apache.commons.codec.digest.DigestUtils
def dataSign = DigestUtils.sha256Hex(timeStamp + ":" + signKey)   // 已是小写十六进制
```
- 签名只覆盖「时间戳 + signKey」,**不覆盖 dataBody**,起的是身份凭证作用,不是报文完整性校验。
- 上行:可以留 `""`(规则脚本产出的明文信封就这么做);要签就按上式。
- 下行:平台 `encryptMessage` **总是**用当前时间和设备 `signKey` 算 `dataSign`,`timeStamp` 取发送时刻;设备侧如要验签按同一公式。

## 序列化坑(关键)

1. **Long / BigDecimal → String**:`com.mqttsnet.basic.jackson.LampJacksonModule`(util `thinglinks-core`)对 `Long`、`long`、`BigInteger`、`BigDecimal` 注册 `ToStringSerializer`,rule 的 JSON 响应会把这些值都序列化成 String —— 信封 `mid` / `timeStamp` 变成串后,`decryptMessage` 里的 `(long)` 强转报 `String cannot be cast to Long`;`decimal` 属性值也会变成字符串。规则脚本因此**必须 `JSON.toJSONString(payload)`** 让信封变成对外不透明的字符串,数值才保真。
2. **双重序列化(下行)**:dataBody 出现多层 `\\\"` = 对**已序列化的 JSON 串又 `toJSONString` 一次**。`buildResponse` 明文时会 `isTypeJSON ? readValue : ...` 把单次序列化的 JSON 串还原成对象;传双重的就会留一层转义。**只序列化一次**。见 `downlink-command.md`。

## buildResponse(下行用)

`ProtocolMessageAdapter.buildResponse(String resultDataBody, EncryptionDetailsDTO)` → 内部 `encryptMessage(resultDataBody, mId, cipherFlag, ...)` →(明文 `readValue` 还原对象)→ `JSON.parseObject(dataBody, ProtocolDataMessageDTO)`。**入参是单次序列化的 dataBody JSON 串。**

- `head.mid` 取 `EncryptionDetailsDTO.mId`:调用方要显式传;用 `builder()` 不传就是 `null`(OTA 现状即如此,见 `downlink-command.md`)。
- `cipherFlag` 取设备档案的 `encryptMethod`,`dataSign` 总是计算(见上)。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-util-pro` 与开源版 `thinglinks/thinglinks-util/`(两版 `thinglinks-protocol-starter` 的 `ProtocolMessageAdapter`、`ProtocolMessageSignatureVerifierUtils` 源码一致)、商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)mqs uplink handler。`eventTime` 一行 2026-12-20 复核 cloud `2faf2f0bb`、util-pro `200b9e1`、开源版 `824e1c78` 的 `DateUtils`。

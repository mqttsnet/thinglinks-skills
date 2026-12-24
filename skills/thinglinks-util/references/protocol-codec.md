# 协议编解码(protocol-starter)

> 官网:[报文格式](https://thinglinks.mqttsnet.com/develop/mqtt/message-format.md)、[签名与加密实现](https://thinglinks.mqttsnet.com/develop/mqtt/crypto.md)。本篇只写官网没有的代码细节。

包 `com.mqttsnet.basic.protocol`。信封在 cloud 的用法见 [protocol-envelope](../../thinglinks-cloud/references/iot/protocol-envelope.md)。

## 入口

- `factory.ProtocolMessageAdapter`(主入口):`validateProtocolData`、`extractVariables(topic)`(正则取 version + deviceId)、
  `parseProtocolDataMessage`、`decryptMessage`、`buildResponse`(两个重载:沿用源 mid;或取 `EncryptionDetailsDTO.mId`)。
  下行 `buildResponse` 传的是**只序列化一次**的 dataBody JSON 串。
- `utils.ProtocolMessageSignatureVerifierUtils`(静态):`encryptMessage` / `decryptMessage` / `generateDataSign` / `validateProtocolData`。
- DTO `ProtocolDataMessageDTO<T>{head, dataBody, dataSign}`、`EncryptionDetailsDTO`。⚠️ `mId` 默认值是
  `Long.valueOf(SnowflakeIdUtil.nextId())`(16 位取模值),要完整值显式传 `nextLong()`。

## 容易误判的点

- **没有时间窗**:验签不看 `timeStamp` 新旧,可重放;需要防重放自己校验时间偏差或按 `mid` 去重。比对用 `String.equals`。
- **`dataSign`** 由 `timeStamp` 和 `signKey` 算出,用来确认身份,不是报文完整性校验;验签入口必须要求它非空,保护内容用 `cipherFlag` 加密。
- `validateProtocolData` 不兜底:`head` 缺 `mid` / `timeStamp` / `cipherFlag` 抛 `NullPointerException` 而不是返回 false。
- `cipherFlag` 不在 0–2 时按明文处理。空白 dataBody 加解密直接返回 `""`。
- AES 失败抛异常;**SM4 helper 失败返回空串**,协议入口要拒绝空结果。
- `Sm4Utils` 默认构造路径读的是 `EncryptKeyManager.Algorithm.AES` 配置,用 `*WithDefaults` 前先核对;协议 codec 传自定义 key/IV,不受影响。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(商业版 `thinglinks-util-pro`,与开源版相同),官网比对 2026-12-22。

# 协议编解码(protocol-starter)

> 官网:[报文格式](https://thinglinks.mqttsnet.com/develop/mqtt/message-format.md)、[签名与加密实现](https://thinglinks.mqttsnet.com/develop/mqtt/crypto.md)。本篇只写官网没有的代码细节。

包 `com.mqttsnet.basic.protocol`。信封在 cloud 的用法见 [protocol-envelope](../../thinglinks-cloud/references/iot/protocol-envelope.md)。

## 入口

主入口 `factory.ProtocolMessageAdapter`,静态实现 `utils.ProtocolMessageSignatureVerifierUtils`。

| 用途 | 商业版 1.0.9 | 开源版 1.5.0 |
| --- | --- | --- |
| 验签解密 | `verifyAndDecrypt(body, 密钥, ProtocolVerifyOptions)`,不通过抛 `ProtocolMessageException`(带 `Reason`) | `validateProtocolData` + `decryptMessage` |
| 组装下行 | `encodeMessage(dataBody, 密钥)`,返回值就是最终文本;`buildResponse` 已废弃 | `buildResponse`(两个重载:沿用源 mid;或取 `EncryptionDetailsDTO.mId`) |

- 传入的 dataBody 是**只序列化一次**的 JSON 串。`extractVariables(topic)` 正则取 version + deviceId。
- `EncryptionDetailsDTO.mId` 默认是 16 位取模值(开源版用 `builder()` 时是 `null`),要完整值显式传 `nextLong()`。

## 签名(商业版 `protocol.security`)

- v1 `sha256Hex(timeStamp:signKey)`,只确认身份,不检查时间;保护内容用 `cipherFlag` 加密或 v2。
- v2 报文头带 `signVersion=2`,HMAC-SHA256 覆盖 `mid`、`timeStamp`、`cipherFlag` 和 **dataBody 原始文本**:下行文本解析后再序列化就对不上。
  `receivedAt` 取接入层收到的时间,不能取处理时间,否则积压的报文恢复后全部过期。
- `ProtocolSecurityPolicy`:0 兼容、1 严格(加密方式与设备配置一致且必须签名)、2 严格且必须 v2。报文声明了 v2 时任何策略都严格校验。
- `ProtocolMessageException` 继承 `IllegalArgumentException`,外抛会不重试直接进 DLT。

## 容易误判的点

- `validateProtocolData`:`dataSign` 字段必须在(可以是空串),`cipherFlag` 超出 0–2 返回 false。缺 `mid` / `timeStamp` 时商业版返回 false,
  开源版抛 `NullPointerException`(缺 `cipherFlag` 也抛;商业版按 0)。
- 加密时 `cipherFlag` 不是 1、2 就按明文处理。空白 dataBody 加解密直接返回 `""`。
- 开源版 1.5.0 的 SM4:失败返回空串,协议入口要拒绝空结果;`Sm4Utils.*WithDefaults` 读的是 AES 那组密钥配置。商业版失败抛异常,和 AES 一样。

---

> 📌 **最后核对**:2026-12-25,商业版 util `0fd2965`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22(官网未写 v2 签名和安全策略,2026-12-25)。

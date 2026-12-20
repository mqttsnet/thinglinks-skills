# 协议编解码(protocol-starter)

包 `com.mqttsnet.basic.protocol`。信封**结构**见 cloud skill `protocol-envelope.md`;这里是**实现**。

## ProtocolMessageAdapter(`factory`,@Component 主入口)

| 方法 | 作用 |
| --- | --- |
| `boolean validateProtocolData(String body)` | 校验:含 head/dataSign,mid/timeStamp>0,cipherFlag∈[0,2] |
| `Map<String,String> extractVariables(String topic)` | 从 topic 取 version + deviceId(正则 `/([^/]+)/devices/([^/]+)`) |
| `ProtocolDataMessageDTO parseProtocolDataMessage(String body)` | JSON 串 → DTO |
| `String decryptMessage(String body, EncryptionDetailsDTO)` | 按 cipherFlag 解密 → 明文 dataBody |
| `<T> ProtocolDataMessageDTO<T> buildResponse(ProtocolDataMessageDTO<T> src, String resultDataBody, EncryptionDetailsDTO)` | 构建响应(沿用源 mid) |
| `<T> ProtocolDataMessageDTO buildResponse(String resultDataBody, EncryptionDetailsDTO)` | 构建响应(取 EncryptionDetailsDTO.mId;返回原始类型,无泛型) |

> 下行 `buildResponse` 入参是**单次序列化**的 dataBody JSON 串;明文时内部 readValue 还原成对象塞 dataBody(见 cloud `downlink-command.md`)。

## ProtocolMessageSignatureVerifierUtils(`utils`,静态)

| 方法 | 作用 |
| --- | --- |
| `encryptMessage(String dataBody, Long mid, Integer cipherFlag, String signKey, String encryptKey, String encryptVector)` | 加密 dataBody → 算 dataSign → 拼信封 JSON |
| `decryptMessage(String messageJson, String signKey, String encryptKey, String encryptVector)` | 验签 → 按 cipherFlag 解密 → 返回明文 dataBody |
| `generateDataSign(long timeStamp, String signKey)` | `SHA256(timeStamp + ":" + signKey)`(commons-codec `sha256Hex`) |
| `validateProtocolData(String json)` | 结构/字段范围校验 |

⚠️ 容易误判的点:

- **签名不覆盖 dataBody**:dataSign 只由 `timeStamp` 和 `signKey` 算出,证明的是「知道密钥」,不能当报文体完整性校验。
- **dataSign 为空串时跳过验签**:`decryptMessage` 只在 dataSign 非空时校验;`validateProtocolData` 只要求 dataSign 是文本,空串也能过。需要强制验签的入口要自己先拒掉空 dataSign。
- **没有时间窗**:验签不看 `timeStamp` 新旧,同一组 `head.timeStamp + dataSign` 可以重放;需要防重放的入口要自己校验时间偏差或 `mid` 去重。
  比对用的是 `String.equals`,不是常量时间比较。
- **`validateProtocolData` 不是全兜底**:`head` 里缺 `mid` / `timeStamp` / `cipherFlag` 时 `headNode.get(...)` 为 null,抛 `NullPointerException`
  而不是返回 false(只捕获了 `JacksonException`)。调用方要按异常处理,或者先自己判字段。
- **空 dataBody**:SM4 / AES 分支遇到空白输入直接返回 `""`,不报错。

**cipherFlag 处理**:

| flag | dataBody | 加解密 |
| --- | --- | --- |
| 0 明文 | 原样 | 不处理 |
| 1 SM4 | 密文(HEX) | `Sm4Utils.encryptWithCustom/decryptWithCustom(data, encryptKey, encryptVector)` |
| 2 AES | 密文(HEX) | `AesUtils.encryptWithCustom/decryptWithCustom(...)` |

私有桥接:`sm4Encrypt` / `sm4Decrypt` / `aesEncrypt` / `aesDecrypt`。cipherFlag 不在 0–2 时按明文原样处理(`default` 分支)。

## DTO(`model`)

- `ProtocolDataMessageDTO<T>{ Head head, T dataBody, String dataSign }`;`Head{ Integer cipherFlag, Long mid, Long timeStamp }`。
- `EncryptionDetailsDTO{ String signKey, String encryptKey, String encryptVector, Integer cipherFlag, Long mId }`(`mId` 字段默认值是 `Long.valueOf(SnowflakeIdUtil.nextId())`,即 16 位取模值,不是完整雪花值;需要完整值时显式传 `nextLong()`)。

## 加解密底座(thinglinks-core)

- `Sm4Utils`(`utils/sm`)/ `AesUtils`(`utils/aes`):`encryptWithCustom(plain, key, iv)` → HEX、`decryptWithCustom`;均为 **CBC + PKCS5Padding**。SM4 key/IV 为 16 字节;AES key 为 16/24/32 字节、IV 固定 16 字节。`*WithDefaults` 从 `EncryptKeyManager`(`secure/config`)取配置。
- AES 输入、配置或运算失败会抛异常;SM4 helper 当前失败返回空字符串,协议入口必须拒绝空的加密/解密结果。
- `Sm4Utils` 默认构造路径当前读取的是 `EncryptKeyManager.Algorithm.AES`;依赖 `*WithDefaults` 前先核对或修正配置选择。协议 codec 的 custom key/IV 路径不经过该默认配置。
- `ProtocolRegexTopicVariableExtractorUtils.extractVariables(input)`(`utils`):正则取 version + deviceId。

依赖:protocol-starter → core(Sm4/Aes/SnowflakeId/EncryptKeyManager)+ Hutool + fastjson2 + Jackson + commons-codec。

---

> 📌 **最后核对**:2026-12-19,对照商业版 `thinglinks-util-pro` `thinglinks-protocol-starter` 与 `thinglinks-core` 加解密工具(与开源版逐字相同)。

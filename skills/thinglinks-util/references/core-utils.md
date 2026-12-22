# 核心工具与敏感字段加密(thinglinks-core)

> 官网:[工具包参考](https://thinglinks.mqttsnet.com/develop/backend/toolkit.md)、[数据库与 ORM](https://thinglinks.mqttsnet.com/develop/backend/database.md)、[签名与加密实现](https://thinglinks.mqttsnet.com/develop/mqtt/crypto.md)。本篇只写官网没有的代码细节。

## SnowflakeIdUtil(`utils`)

| 方法 | 返回 |
| --- | --- |
| `nextId()` | 16 位 String,**完整雪花值对 10^16 取模**,不保证唯一,别当要求硬唯一的主键 |
| `nextLong()` | 完整 64 位值,协议 `mid` 等数值字段用它 |

起始时间 `START_TIMESTAMP = 1672444800000L`(2022-12-31 00:00 UTC,源码注释写的 2022-01-01 不准)。时钟回拨抛异常。
workerId / datacenterId 启动时随机生成,**没有跨 JVM 协调**,多实例可能撞号。

## Long 序列化成字符串从哪来

`jackson.LampJacksonModule`(Long、BigInteger、BigDecimal → String)不是自动发现的:由 `thinglinks-boot` 的 `BaseConfig`
注册(cloud 经 `WebConfiguration` 继承),`JsonUtil` 自己也注册了一份;不继承 `BaseConfig` 的应用没有这套规则。

## Topic 匹配

`utils.topic.MqttTopicMatcher.match(pattern, topic)`:pattern 空白放行,topic 空白不匹配;`#` 只能在末尾,`a/b/#` 匹配 `a/b`;`+` 单层。
先用 `TopicPlaceholders.replaceWithWildcard` 把占位符换成 `+`。**Link 服务的 ACL 不用它**,用 link-biz 自己的 `AclMatcherUtil`。

## HybridLogicalClockUtil(`utils`)

`nextHlc()` = `(毫秒 << 16) | 16 位计数`,只保证**本 JVM** 严格递增,无节点号、无远端时钟合并。**不是时间戳**,不能写进时间字段;
只用来比先后(cloud 写入 `BaseEvent.eventHlc`)。BifroMQ 的 `event.hlc()` 是另一套来源。

## 敏感字段(`ENC@`)

`AesUtils`、`EncryptDecryptUtils`、MyBatis `EncryptTypeHandler`。格式 `ENC@ + Base64(HEX(AES-CBC-PKCS5 密文))`。

| 输入 | 行为 |
| --- | --- |
| `null` / 空串;读到无 `ENC@` 的值 | 原样返回(兼容明文) |
| 合法可解的 `ENC@` 再写入 | 原样写回,不重复加密 |
| 畸形、损坏或异密钥的 `ENC@` | 抛错(`SQLException`),不回退原值、不入库 |

- `isEncrypted()` 只看外层格式,不证明能解开。
- 评审时禁止 catch 后返回输入、空串或明文;日志不记明文、密文、key、IV。
- 只有一套默认密钥,轮换前要先设计迁移;确定性 CBC 没有认证标签,发现不了所有篡改。

## 其它入口

| 类 | 包 |
| --- | --- |
| `Sm3Utils` / `Sm4Utils` | `utils/sm`(SM4:CBC + PKCS5,HEX) |
| `EncryptKeyManager`(统一 key/IV) | `secure/config` |
| `DateUtils`、`TreeUtil`、`CollHelper`、`StrUtils`、`ArgumentAssert` | `utils` |
| `SpringUtils` / `ContextUtil` / `TenantUtil` | `utils`、`context` |

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(商业版 `thinglinks-util-pro`,与开源版相同),官网比对 2026-12-22。

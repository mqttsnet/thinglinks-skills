# 核心工具与敏感字段加密(thinglinks-core)

> 官网:[工具包参考](https://thinglinks.mqttsnet.com/develop/backend/toolkit.md)、[数据库与 ORM](https://thinglinks.mqttsnet.com/develop/backend/database.md)、[签名与加密实现](https://thinglinks.mqttsnet.com/develop/mqtt/crypto.md)。本篇只写官网没有的代码细节。

## SnowflakeIdUtil(`utils`)

| 方法 | 返回 |
| --- | --- |
| `nextId()` | 16 位 String,**完整雪花值对 10^16 取模**,不保证唯一,别当要求硬唯一的主键 |
| `nextLong()` | 完整 64 位值,协议 `mid` 等数值字段用它 |

时钟回拨抛异常。workerId / datacenterId 启动时随机生成,**没有跨 JVM 协调**,多实例可能撞号。

## Long 序列化成字符串从哪来

`jackson.LampJacksonModule`(Long、BigInteger、BigDecimal → String)不是自动发现的:由 `thinglinks-boot` 的 `BaseConfig`
注册(cloud 经 `WebConfiguration` 继承),`JsonUtil` 自己也注册了一份;不继承 `BaseConfig` 的应用没有这套规则。

## Topic 与来源地址匹配

- `utils.topic.MqttTopicMatcher.match(pattern, topic)`(规则脚本、桥接过滤):pattern 空白放行,topic 空白不匹配;`#` 只能在末尾,`a/b/#` 匹配 `a/b`;
  `+` 单层。先用 `TopicPlaceholders.replaceWithWildcard` 把占位符换成 `+`。商业版里 `a/b/` 和 `a/b` 是两个主题,开源版不区分。
- **ACL 不用它**:商业版用 `MqttAclMatcher.firstMatch`(允许规则要覆盖请求的全部范围,拒绝规则有交集就生效),开源版用 link-biz 的 `AclMatcherUtil`。
- 商业版 `utils.net`:`ClientIpUtils.of(request)` 取请求来源 IP(按代理链自动识别,不用配置),`IpWhitelistMatcher` 匹配单 IP / CIDR(留空 = 不限制)。

## HybridLogicalClockUtil(`utils`)

`nextHlc()` = `(毫秒 << 16) | 16 位计数`,只保证**本 JVM** 严格递增。**不是时间戳**,只用来比先后(cloud 写入 `BaseEvent.eventHlc`)。
BifroMQ 的 `event.hlc()` 是另一套来源。

## 敏感字段

| 前缀 | TypeHandler / 方法 | 用在 |
| --- | --- | --- |
| `ENC@` + Base64(HEX(AES-CBC)),相同内容密文相同 | `EncryptTypeHandler` / `encrypt` | 要等值查询的字段:用户名、手机号、设备名 |
| `ENC2@`(AES-GCM,随机向量,改动后解密失败;仅商业版) | `SecretTypeHandler` / `encryptSecret` | 密码、密钥、连接信息;**不能做等值查询** |

- 读取按前缀自动识别;无前缀按明文返回。能解开的密文再写入时原样写回;畸形、损坏或异密钥的抛错(`SQLException`),不回退原值、不入库。
- `isEncrypted()` 只看外层格式,不证明能解开。评审时禁止 catch 后返回输入、空串或明文;日志不记明文、密文、key、IV。
- 只有一套默认密钥,轮换前要先设计迁移。商业版的 SM4 密钥可以留空;填了就要 key 和 iv 都正好 16 个字符(模板注释写的「16字节Hex」不准),否则启动报错。
- 商业版缓存对象用字段注解 `@EncryptedInJson`:对象里是明文,写进 Redis 是 `ENC2@`。**接口返回的对象不能用**,前端会收到密文。
- 商业版缓存键里含手机号这类值时用 `EncryptDecryptUtils.digest`;外部传入的查询条件用 `encryptInput`。

## 其它入口

| 类 | 包 |
| --- | --- |
| `Sm3Utils` / `Sm4Utils` | `utils/sm`(SM4:CBC + PKCS5,HEX) |
| `EncryptKeyManager`(统一 key/IV) | `secure/config` |
| `SecureRandomUtil`(商业版):密码、密钥、验证码、凭证都用它,不用 hutool `RandomUtil` | `secure` |
| `DateUtils`、`TreeUtil`、`CollHelper`、`StrUtils`、`ArgumentAssert` | `utils` |
| `SpringUtils` / `ContextUtil` / `TenantUtil` | `utils`、`context` |

---

> 📌 **最后核对**:2026-12-25,商业版 util `0fd2965`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

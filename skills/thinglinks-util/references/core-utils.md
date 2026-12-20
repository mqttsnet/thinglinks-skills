# 核心工具(thinglinks-core)

包 `com.mqttsnet.basic`。被全模块依赖,改动谨慎。

## SnowflakeIdUtil(`utils`)

64 位雪花,起始时间 `START_TIMESTAMP = 1672444800000L`(即 2022-12-31 00:00 UTC;源码注释写的 "2022-01-01" 不准)。线程安全(synchronized),时钟回拨抛异常,workerId/datacenterId 在进程启动时随机生成。

| 方法 | 返回 | 用途 |
| --- | --- | --- |
| `SnowflakeIdUtil.nextId()` | String(16 位) | 完整值对 `10^16` 取模后的兼容 ID,不保证硬性全局唯一 |
| `SnowflakeIdUtil.nextLong()` | long | **协议 mid 等数值字段**,保留完整雪花值 |
| `nextId(int n)`(实例方法) | String(≥16) | 对完整值按指定位数取模/补零;`n < 16` 抛 `IllegalArgumentException` |
| `nextLongId()`(实例方法) | long | 完整 64 位雪花值;静态入口 `nextLong()` 即调它 |

随机 node id 没有跨 JVM 协调机制；多个实例可能选中同一 `(workerId, datacenterId)`。需要严格多节点唯一时，使用有持久化/协调节点标识的 ID 方案，不能只依赖本类注释中的“全局唯一”。

## LampJacksonModule(`jackson`) — 全局序列化定制

Jackson 3(`tools.jackson.*`)的 `SimpleModule`。**不是 Spring Boot 自动发现的**:由 `thinglinks-boot` 的 `BaseConfig`
里 bean 名为 `thinglinksJsonMapperBuilderCustomizer` 的 `JsonMapperBuilderCustomizer` 在 `findAndAddModules()` 之后 `addModule(new LampJacksonModule())`
(后注册者覆盖同类型序列化器,所以它优先),cloud 的 `WebConfiguration extends BaseConfig` 才让它进到主 ObjectMapper;`JsonUtil` 自己的 mapper
也按同样顺序注册了一份。不继承 `BaseConfig` 的应用拿不到这套规则。注册:

| 类型 | 序列化器 |
| --- | --- |
| LocalDateTime / LocalDate / LocalTime | 对应 Serializer 与 Deserializer(`yyyy-MM-dd HH:mm:ss` / `yyyy-MM-dd` / `HH:mm:ss`) |
| **`Long.class` / `Long.TYPE`** | **`ToStringSerializer`(Long→String)** |
| BigInteger / BigDecimal | `ToStringSerializer` |

> ⚠️ Long→String 是为防 JS 53 位精度丢失,但它**全局生效** → rule 的 JSON 响应里所有 Long 都变 String。这正是"规则脚本 payload 必须 `JSON.toJSONString` 让信封变成不透明字符串"的根因(见 cloud `rule-script.md` / `protocol-envelope.md`)。

## MqttTopicMatcher(`utils/topic`)

`static boolean match(String pattern, String topic)` / `static boolean matchAny(Collection<String> patterns, String topic)`。

| 规则 | 结果 |
| --- | --- |
| `match("a/b/c","a/b/c")` | true(equals 短路) |
| `match("","any")` | true(blank pattern 放行) |
| `match("any","")` | false(blank topic 不匹配) |
| `match("#","any/topic")` | true(`#` 匹配一切) |
| `match("a/+/c","a/x/c")` | true(`+` 单层) |
| `match("a/b/#","a/b")` | true(`#` 末尾) |
| `match("a/#/b",...)` | false(`#` 必须末尾) |

无 Pattern 编译/缓存,按 `/` 分段逐段比。配合 `TopicPlaceholders.replaceWithWildcard`(`${app_id}`/`${device_identification}` 等 → `+`)先替换占位符再匹配。

> ACL 用的是 link-biz 自己的 `AclMatcherUtil`(带优先级+Caffeine 缓存),不是这个;桥接/通用匹配才用 `MqttTopicMatcher`。

## HybridLogicalClockUtil(`utils`)— 混合逻辑时钟(HLC)

`public static long nextHlc()` 通过进程内 `AtomicLong` 产出严格单调递增的 long，可作为**当前 JVM 内**的事件排序键。

- **编码**:`(物理毫秒 << 16) | 16 位逻辑计数器`(高 48 位毫秒 + 低 16 位计数器)。同一毫秒内多次调用靠低 16 位 `+1` 严格递增;物理时间推进则刷新高位、计数器归零;**时钟回拨**也靠 `+1` 续单调(绝不退步)。
- 线程安全:单个静态 `AtomicLong` + CAS 自旋,无锁。
- 没有 node id、远端时钟合并或持久化状态；跨 JVM 不保证全局单调、唯一或严格因果顺序。
- ⚠️ **严禁当时间戳**写入 datetime / 时序索引 —— 它不是毫秒值。要毫秒用 `System.currentTimeMillis()`;HLC **只用来比大小排因果**。

> cloud 上行事件会把该值写入 `BaseEvent.eventHlc`;使用方只能依赖本地生成器的单调性。broker 的 `event.hlc()` 是另一套来源,不能假定与本类共享时钟状态。

## 其它常用

| 类 | 包 | 用途 |
| --- | --- | --- |
| `DateUtils` | `utils` | 日期格式常量(`DEFAULT_DATE_TIME_FORMAT` 等)+ 多格式 Map;返回 `java.time.*` |
| `JsonUtil` / `JsonCoreUtils` | `jackson` | `toJson` / `parse(content, Class/TypeReference)` |
| `Sm3Utils` / `Sm4Utils` | `utils/sm` | 国密 SM3 哈希 / SM4 加密(CBC+PKCS5,HEX;key/IV 16 字节) |
| `AesUtils` / `AESEncryptor` | `utils/aes`,`secure` | AES(CBC+PKCS5,HEX;key 16/24/32 字节,IV 16 字节) |
| `EncryptDecryptUtils` / `EncryptTypeHandler` | `secure`,`mybatis/typehandler` | `ENC@` 敏感字段存取;失败关闭,不回退明文 |
| `SHA256Utils` / `Base64Utils` | `utils` | 哈希 / 编码 |
| `EncryptKeyManager` | `secure/config` | 统一密钥/IV 配置(`EncryptKeyProperties`) |
| `SpringUtils` / `ContextUtil` / `TenantUtil` | `utils`,`context` | Bean 获取 / 上下文 / 租户 |
| `Constants` | `constant` | `PROJECT_PREFIX = "thinglinks"` |
| `TreeUtil` / `CollHelper` / `StrUtils` / `ArgumentAssert` | `utils` | 树 / 集合 / 字符串 / 断言 |

---

> 📌 **最后核对**:2026-12-19,对照商业版 `thinglinks-util-pro` `thinglinks-core` / `thinglinks-boot`(与开源版逐字相同)与 cloud `BaseEvent`、`AclMatcherUtil`。

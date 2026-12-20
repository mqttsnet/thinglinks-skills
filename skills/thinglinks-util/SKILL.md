---
name: thinglinks-util
description: >
  Use when working on ThingLinks framework foundation modules (com.mqttsnet.basic) in either
  release line — commercial thinglinks-util-pro (1.0.9) or the open-source monorepo
  thinglinks/thinglinks-util (1.5.0): protocol envelopes and dataSign, Groovy execution and
  its compile-time script sandbox (type allowlist, thinglinks.groovy.engine.security.allowed-types,
  timeout checkpoints), cache and locks, Kafka / RocketMQ / RabbitMQ opt-in starters, databridge
  Sink/Source SPI, sensitive-field encryption, shared core utilities, the cloud-starter service-call
  foundation (Spring HTTP Interface wiring, Apache HttpClient 5 connection pool, context header
  propagation, grayscale load balancing — OpenFeign is gone), the tds-starter and its extend-database
  engines (TDengine / ClickHouse / IoTDB), the server web foundation (R result, BizException and
  AbstractGlobalExceptionHandler, BaseConfig Jackson setup, SuperController / SuperService base
  classes, @Echo / @EchoResult dictionary echo with its tenant-scoped local cache, @WebLog operation
  log and SysLogListener, /anyone/systemApiScan interface scan), input protection (XssFilter,
  @EnableFormValidator, @NotEmptyPattern, @PlainTextRequired), thread pools and async context
  (dynamic-tp dynamictp.yml, ContextAwareExecutor, @Async), MyBatis id-type / multi-tenant settings,
  the other starters (condition, dinger, captcha, chatgpt, easyexcel, statemachine, plugins, sop-support,
  xxl-job-core), or Maven version/build/release maintenance (product-config.sh check / render /
  set-version, jar LICENSE / NOTICE, POM license block, bump-version.sh, JDK 25). Trigger especially
  for changes with cross-service serialization, security, context propagation, ordering, or
  compatibility impact, and whenever someone asks 脚本被拒 / 不在脚本可用类型清单内 / 为什么 header 没透传 /
  连接池参数不生效 / 切时序引擎 / IoTDB 写不进去 / 回显不对 / 字典串租户 / 操作日志没记 / 新接口选不到 /
  参数被 XSS 截断 / 异步线程租户丢了 / 线程池怎么调 / 某个 starter 是干什么的 / util 版本升到多少了 /
  开源版和商业版 util 有什么区别 / mvn validate 报发行版本标识.
---

# ThingLinks Util

ThingLinks 的框架底座,公共 Maven 身份为 `com.mqttsnet.basic:thinglinks-util`(包前缀 `com.mqttsnet.basic`)。
有两个检出,目录名都不是 Maven 坐标或发行版本:

| 发行版 | 检出 | 版本 |
| --- | --- | --- |
| 商业版 | 独立仓 `thinglinks-util-pro` | `1.0.9` |
| 开源版 | monorepo `thinglinks` 下的 `thinglinks-util/` | `1.5.0`(随六组件统一升版) |

## 重点模块

| 模块 | 关键能力 |
| --- | --- |
| `thinglinks-protocol-starter` | 协议信封编解码、签名、SM4/AES、topic 变量提取 |
| `thinglinks-groovy-engine-starter` | 脚本编译执行、Binding、热加载缓存、编译期安全检查(商业版为类型白名单)、超时检查点 |
| `thinglinks-cache-starter` | Redis/Caffeine、typed cache-aside、List 缓存、锁 |
| `thinglinks-kafka-starter` | 带 key 发送、事务 opt-in、DLT 消费 |
| `thinglinks-rocketmq-starter` | opt-in 装配与运维开关、LocalMap 上下文透传、租户感知消费(cloud 目前未启用) |
| `thinglinks-databridge-starter` | Sink/Source/Serializer SPI 与连接复用 |
| `thinglinks-cloud-starter` | 服务间调用底座:HTTP Interface 装配、连接池、header 透传、灰度 LB |
| `thinglinks-tds-starter` / `thinglinks-databases` | 时序 SQL 构造与类型映射;扩展库三引擎(TDengine / ClickHouse / IoTDB) |
| `thinglinks-core` | ID、Jackson、`R`、`ContextUtil`、topic、HLC、敏感字段加密、通用工具 |
| `thinglinks-boot` / `thinglinks-mvc` | `BaseConfig`(Jackson 3 定制、参数转换)、全局异常、`@Async` 池;Controller → Service → Manager → Mapper 基类 |
| `thinglinks-echo-starter` / `log-starter` / `scan-starter` | 字典回显(按租户隔离的本地缓存)、`@WebLog` 操作日志、`/anyone/systemApiScan` 接口扫描 |
| `thinglinks-xss-starter` / `validator-starter` | query/表单/header 的 XSS 清洗、fail-fast 校验与 `/form/validator` |
| `thinglinks-dynamic-tp-starter` | dynamic-tp 依赖聚合与带上下文的 `ContextAwareExecutor` |
| `thinglinks-databases` / `thinglinks-uid` | MyBatis-Plus 公共配置、多租户插件、ID 生成(`id-type`)、扩展库驱动 |

上表只是**最常改的几个**。根 `pom.xml` 的 `<modules>` 直接声明 35 个模块,加上 `thinglinks-all`、`thinglinks-sop-support`
的子模块与根聚合工程共 40 个 pom;两条线模块清单相同。全部模块的用途、配置前缀、cloud 用没用见 [starters-catalog](references/starters-catalog.md)。

装配前提:`thinglinks-boot`、`databases`、`condition`、`easyexcel`、`chatgpt`、`dinger`、`dynamic-tp` 等模块的 `AutoConfiguration.imports` 是空的,
能生效靠 cloud 每个服务 `@ComponentScan({"com.mqttsnet.basic", "com.mqttsnet.thinglinks"})`;另一批靠 `@EnableXxx` opt-in。

协议信封的业务结构见 `thinglinks-cloud`；本 skill 关注底座实现与跨服务契约。

> **版本线**:两条线**坐标相同、各自编号,数字大小不代表新旧**。
> - 商业版 util `1.0.9`(未打 tag),商业版 cloud / job / bifromq 用 `THINGLINKS_UTIL_VERSION=1.0.9` 锚定。
> - 开源版 util `1.5.0`,源码在 monorepo 里,cloud / job / bifromq 都锚 `1.5.0`,由根 `scripts/bump-version.sh` 一起升。
> - 开源版 1.4.x(已发布 `main`)没有 util 源码,依赖外部 util 1.0.8.x(cloud / job 1.0.8.3、bifromq 1.0.8.1),那条线上 Feign 还在。
>
> 两条线代码几乎一致,当前实质差异是 Groovy 脚本安全实现(见 [groovy-engine](references/groovy-engine.md));
> **待合入**:开源版 `fix/security-sync-from-pro`(`08143070`)已把商业版白名单逐字移植过去,合入 `feature/202612_v1.5` 后这项差异消失。
> 其余差异只有授权文件与 POM 许可块、腾讯云 SDK、验证码字体。
> 回答「用的哪个 util 版本」必须先问清是哪个发行版、哪个组件,看该组件自己的 `.thinglinks-product.env`。

## 工作规则

1. 先确认改动属于哪条线、哪个 starter，并检查下游序列化、安全、租户上下文和兼容性影响。共性改动两条线都要同步。
2. 从根聚合工程构建；需要让下游消费本地改动时执行 `mvn install`，不能只编译子模块。开源版在 monorepo 根先用 JDK 25 执行 `mvn -f thinglinks-util/pom.xml clean install`,再构建 Cloud / Job / BifroMQ。
3. 版本修改走产品配置脚本，禁止分别手改 Parent/BOM 的 `revision`:商业版用本仓 `scripts/product-config.sh set-version`;开源版用 monorepo 根 `scripts/bump-version.sh <版本>`,不要单独改 util。
4. 发布必须显式启用 release profile，签名与仓库凭据始终保留在仓库之外。
5. 发行编码、发行名称以 `.thinglinks-product.env` 为准,不要在代码或文档里硬编码。`product-config.sh check`(每次从根 `mvn validate` 都会跑)
   会扫描受保护路径以外的全部文件,出现 `*-pro`、`商业版` / `开源版` 之类发行标识即失败 —— 在 util 仓里写注释、测试名时也不能用。

## 关键边界

- `SnowflakeIdUtil.nextId()` 会把完整雪花值取模成 16 位字符串；不能用于要求硬性全局唯一的主键。协议 `mid` 等数值字段使用 `nextLong()`。
- `LampJacksonModule` 将 `Long`、`long`、`BigInteger`、`BigDecimal` 全局序列化为字符串;它由 `BaseConfig` 的 `JsonMapperBuilderCustomizer` 注册,不继承 `BaseConfig` 的应用没有这套规则。
- `HybridLogicalClockUtil.nextHlc()` 只保证当前 JVM 内单调；它不是毫秒时间戳，也不是带跨节点合并的完整 HLC。
- List 缓存必须使用 `getOrLoadList` / `hGetOrLoadList`；同一 key/field 不得与单对象 API 混用。
- `ENC@` 敏感字段只能成功解密或抛错；禁止在加解密失败后回退明文或原值。
- AES 使用 CBC + PKCS5Padding、HEX；key 为 16/24/32 字节，IV 固定 16 字节。
- 协议 dataSign = `SHA256(timeStamp:signKey)`,不覆盖 dataBody;dataSign 为空串时 `decryptMessage` 跳过验签。
- Groovy 限制是同 JVM 内的纵深防御，不是执行不可信脚本的强隔离沙箱。商业版:脚本写出的每个类型都必须在白名单内,
  补充走 `thinglinks.groovy.engine.security.allowed-types`,禁用清单里的类型配了也无效;绑定不再注入 `applicationContext`。
  开源版 1.5.0 仍是简单类名黑名单,绑定里仍有 `applicationContext`(待合入 `fix/security-sync-from-pro` 后同商业版)。
- `RocketmqTemplate.getRaw()` 不自动注入 LocalMap header；需要上下文时使用封装 API 或先构造带 header 的消息。
- cloud-starter **不再提供 OpenFeign 装配**(商业版 1.0.9、开源版 1.5.0 起),服务间调用改用 Spring HTTP Interface。
  `RestTemplateHeaderInterceptor` 与 `HttpServiceHeaderInterceptor` 的透传规则不一样,别当成等价。
- 连接池默认 `concurrency-policy=LAX`,此时 `max-connections` **不生效**,真正限流的是 `max-connections-per-route`。
- `BizException` 经全局异常处理返回 **HTTP 400** + `R`;`AbstractGlobalResponseBodyAdvice` 在 cloud 没有子类,Controller 必须自己返回 `R`。
- 回显本地缓存默认开启、按租户隔离(`CacheLoadKeys` 的 equals 含 `tenantId`),最长约 2 分钟陈旧;改缓存键不能去掉租户。
- `ContextUtil` 是普通 `ThreadLocal`:`@Async` 和直接提交 dynamic-tp 池都不带租户上下文,要用 `ContextAwareExecutor`。
- XSS 过滤只洗 query / 表单 / header,不洗 JSON body;值里含 `alert` 会被从该处截断,含 `noxss` 会整段跳过。
- `thinglinks.database.id-type` 不配时实际装配的是 `DEFAULT`(UidGenerator + `worker_node` 表),不是属性类默认的 `HU_TOOL`。
- IoTDB 的时间精度是 server 级配置且初始化后不可改;平台写纳秒时间戳,**部署前必须先把精度设为 ns**,否则报 `701 The timestamp is unexpectedly large`。

## References Index

| File | Content | When to read |
| --- | --- | --- |
| [references/protocol-codec.md](references/protocol-codec.md) | 协议信封编解码、签名与加解密、验签的两个坑 | 改协议适配、签名、SM4/AES |
| [references/groovy-engine.md](references/groovy-engine.md) | 执行、Binding、缓存;两条线的安全实现、白名单与 `allowed-types`、拒绝消息、对规则脚本作者的影响 | 改脚本引擎、排查脚本被拒、补充可用类型 |
| [references/cache-starter.md](references/cache-starter.md) | 后端差异、typed cache-aside、List、锁 | 改缓存、降级、防穿透、并发控制 |
| [references/sensitive-field-encryption.md](references/sensitive-field-encryption.md) | `ENC@`、AES、MyBatis TypeHandler、fail-closed | 改敏感字段存取、密钥或错误处理 |
| [references/core-utils.md](references/core-utils.md) | ID、Jackson、topic、HLC、日期与通用工具 | 使用或修改 core 工具类 |
| [references/kafka-starter.md](references/kafka-starter.md) | 生产消费装配、带 key 发送、事务、失败日志限流与 DLT | 发/消费 Kafka 消息 |
| [references/rocketmq-starter.md](references/rocketmq-starter.md) | opt-in 装配、`rocketmq.enabled` 开关与 fail-fast、上下文透传、租户消费 | 发/消费 RocketMQ 消息、关停 MQ |
| [references/databridge-starter.md](references/databridge-starter.md) | 桥接 SPI、自动发现与扩展 | 新增桥接目标或来源 |
| [references/cloud-starter.md](references/cloud-starter.md) | HTTP Interface 装配、两种拦截器的透传差异与 header 清单、HttpClient 5 连接池(LAX/STRICT 坑)、两个 RestTemplate、灰度 LB;OpenFeign 移除范围 | 改服务间调用底座、排查 header 没透传/连接池参数不生效 |
| [references/tds-extend-db.md](references/tds-extend-db.md) | 扩展库三引擎、按引擎分开的建库选项、IoTDB 精度硬前提、`DbPlusUtil` URL 识别、类型映射与标签列名 | 切时序引擎、加数据类型、排查新建租户失败 |
| [references/build-release.md](references/build-release.md) | 两条发版线、运行基线、`product-config.sh` 三个子命令与 `check` 检查项、jar 内 LICENSE/NOTICE、POM 许可块、`bump-version.sh`、构建顺序与发布边界 | 改版本、改授权文件、安装上游工件、准备发布、`mvn validate` 报错 |
| [references/starters-catalog.md](references/starters-catalog.md) | 35 个模块逐个:做什么、核心类、配置前缀、装配方式、cloud 用没用、注意点;databases 的多租户与 `id-type` 要点 | 不认识某个模块、要不要用某个 starter、排查「配置不生效 / bean 没装配」 |
| [references/web-foundation.md](references/web-foundation.md) | `R`、全局异常与 HTTP 状态、`BaseConfig`、mvc 基类与自带端点、`@Echo` 回显与租户隔离缓存、`@WebLog` 操作日志落库链路、接口扫描与网关接口登记 | 写 Controller / VO、回显不对、操作日志没记、新接口选不到或 403 |
| [references/input-protection.md](references/input-protection.md) | XSS 过滤实际清洗范围与误伤、`@EnableFormValidator` 的 fail-fast 校验、自定义约束与 `/form/validator` | 参数被改写或截断、校验提示、富文本与敏感字段输入 |
| [references/thread-pool.md](references/thread-pool.md) | 三种异步方式谁带租户上下文、dynamic-tp 池与 `dynamictp.yml`、`ContextAwareExecutor`、`@Async` 默认池 | 异步线程里租户丢了、加线程池、调线程池参数、启动报缺 `systemDefaultExecutor` |

## 相关 skill

- `thinglinks-cloud`：协议、规则、缓存、消息等底座能力的业务落地。
- `bifromq-plugin`：MQTT ACL topic 匹配与 broker 事件因果序。
- `thinglinks-workspace`：开源版与商业版的仓库映射、版本线与统一升版。

---

> 📌 **最后核对**:2026-12-19,对照商业版 `thinglinks-util-pro`(`feature/2026.12-feature-syncCode`,1.0.9,含 `f398ee3` 与授权规范化 `2dd632c`)
> 与开源版 monorepo `thinglinks`(`feature/202612_v1.5`,`thinglinks-util/` 1.5.0,含 `ef460ba1`;`main` 为 1.4.0;待合入 `fix/security-sync-from-pro`)。
> 两边用 `diff -rq` 比对过;cloud 使用情况对照商业版 cloud 与 Nacos 模板。
> 模块清单以根 `pom.xml` 的 `<modules>` 为准;消费方用的是哪个 util 版本看该组件自己的产品清单。

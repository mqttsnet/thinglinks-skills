---
name: thinglinks-util
description: >
  Use when changing or debugging ThingLinks framework modules (com.mqttsnet.basic): thinglinks-util
  in the Open Source monorepo or thinglinks-util-pro in Commercial. Covers protocol envelope and
  dataSign, Groovy engine and its script type allowlist, cache and locks, Kafka/RocketMQ starters,
  databridge SPI, ENC@ field encryption, core utilities, HTTP Interface call foundation, TDengine /
  ClickHouse / IoTDB support, R and exception handling, @Echo, @WebLog, XSS filter, thread pools,
  and util versioning. Adds code-level pitfalls the official docs do not cover.
  Trigger on 脚本被拒/不在可用类型清单, header 没透传, 连接池参数不生效, 切时序引擎, 回显不对, 操作日志没记,
  参数被 XSS 截断, 异步丢租户, starter 没装配, util 版本, mvn validate 报发行版本标识.
---

# ThingLinks Util(框架底座)

包前缀 `com.mqttsnet.basic`,Maven 坐标两版相同、各自编号:商业版独立仓 `thinglinks-util-pro` 1.0.9,开源版 monorepo 的 `thinglinks-util/` 1.5.0。
两版代码已经分叉(锁、重试、加密、协议验签、数据桥接等都不同),改之前先看对应仓的源码,各篇写明两版差异。开源版 1.4.x 不含源码,依赖外部 1.0.8.x。

**改代码前先读[开发硬性规范](../thinglinks-cloud/references/coding-rules.md)**,通用规则和后端规则都适用。

## 先查官网

模块清单、注解用法和配置项官网已写全(页面都是 Markdown)。这里只写官网没有的代码细节;不一致时以当前源码为准。

| 主题 | 官网页面 |
| --- | --- |
| 有哪些模块、哪个能用 | [工具包参考](https://thinglinks.mqttsnet.com/develop/backend/toolkit.md) |
| 缓存 / 锁与事务 / 消息 | [cache](https://thinglinks.mqttsnet.com/develop/backend/cache.md) · [async-lock-transaction](https://thinglinks.mqttsnet.com/develop/backend/async-lock-transaction.md) · [messaging](https://thinglinks.mqttsnet.com/develop/backend/messaging.md) |
| 分层、数据库、服务间调用 | [conventions](https://thinglinks.mqttsnet.com/develop/backend/conventions.md) · [database](https://thinglinks.mqttsnet.com/develop/backend/database.md) · [service-call](https://thinglinks.mqttsnet.com/develop/backend/service-call.md) |
| 报文与签名、规则脚本 | [crypto](https://thinglinks.mqttsnet.com/develop/mqtt/crypto.md) · [rule-script](https://thinglinks.mqttsnet.com/develop/rule-script.md) |
| 其他 | [全站目录 llms.txt](https://thinglinks.mqttsnet.com/llms.txt) |

## 工作规则

1. 先确认改的是哪条线、哪个 starter,并检查对下游序列化、安全、租户上下文和兼容性的影响。共性改动两条线都要同步。
2. 下游要用到本地改动必须从根工程 `mvn install`。版本号不变时,行为对不上先重装 util。
3. 版本只用脚本改,见 [build-release](references/build-release.md)。
4. util 仓的代码注释和测试名里不能写"商业版 / 开源版 / `*-pro`",`mvn validate` 会失败。

## 容易写错的地方

- `SnowflakeIdUtil.nextId()` 是取模后的 16 位字符串,不保证唯一;协议 `mid` 等用 `nextLong()`。
- `Long` / `BigDecimal` 全局序列化成字符串,只对继承 `BaseConfig` 的应用生效。
- `nextHlc()` 不是时间戳,只在本 JVM 内单调。
- List 缓存只用 `getOrLoadList` / `hGetOrLoadList`,同一个 key 不混用单对象 API。
- `incr` 不再续期(商业版 1.0.9、开源版 1.5.0),`incrBy` / `decr` 仍会;已发布的 1.4.0 / 1.0.8 两者都续期。
- `ENC@` 字段解不开只能抛错,不能回退明文。商业版的密码、密钥用 `ENC2@`,每次加密结果不同,不能按值查询。
- `dataSign` 用来确认身份,不是报文完整性校验;保护内容用 `cipherFlag` 加密。验签入口必须要求它非空。商业版另有覆盖内容的 v2 签名,由产品安全策略决定要不要用。
- `restTemplate` 不透传租户和用户,调内部服务用 HTTP Interface。连接池默认 `LAX`,此时 `max-connections` 不生效。
- `ContextUtil` 是普通 `ThreadLocal`:自己建的线程池和 `@Async("池名")` 都不带租户,用 `ContextAwareExecutor`。只有商业版不写池名的 `@Async` 自动带。
- Controller 必须自己返回 `R`;业务异常是 HTTP 400。
- 回显缓存键含租户,改键时不能去掉。
- XSS 过滤只洗 query、表单和请求头,不洗 JSON;值里含 `alert` 会被从该处截断。
- Groovy 检查是同 JVM 内的静态检查,不是强隔离沙箱。
- IoTDB 必须先把 server 精度设为 `ns`,否则写入报 701。

## References Index

| File | Content | When to read |
| --- | --- | --- |
| [groovy-engine.md](references/groovy-engine.md) | 执行与绑定、两版安全实现、拒绝规则、`allowed-types` | 脚本被拒、改引擎 |
| [protocol-codec.md](references/protocol-codec.md) | 两版 codec 入口、v2 签名与安全策略、验签解密陷阱 | 改协议适配、签名、SM4 / AES |
| [cache-starter.md](references/cache-starter.md) | 计数器过期、Caffeine 差异、`CachePlusUtil`、锁实现 | 改缓存、锁、计数器 |
| [kafka-starter.md](references/kafka-starter.md) | 发送约束、重试与死信实际参数、RocketMQ 开关与租户消费 | 收发 Kafka / RocketMQ 消息 |
| [core-utils.md](references/core-utils.md) | 雪花 ID、Jackson、topic 与 ACL 匹配、HLC、`ENC@` / `ENC2@` 敏感字段、来源 IP | 用 core 工具、改敏感字段 |
| [cloud-starter.md](references/cloud-starter.md) | header 透传差异、两个 `RestTemplate`、连接池、灰度 | header 丢失、连接池不生效 |
| [web-foundation.md](references/web-foundation.md) | `R` 与异常、`BaseConfig`、回显、操作日志、接口扫描 | 回显不对、日志没记、新接口选不到 |
| [thread-pool.md](references/thread-pool.md) | `ContextAwareExecutor`、丢任务陷阱、`@Async` 默认池 | 异步丢租户、调线程池 |
| [input-protection.md](references/input-protection.md) | XSS 实际清洗范围与误伤、校验约束 | 参数被改写或截断 |
| [tds-extend-db.md](references/tds-extend-db.md) | 三种时序引擎的建库选项、行字节上限、`DbPlusUtil` | 切引擎、加类型、新建租户失败 |
| [starters-catalog.md](references/starters-catalog.md) | 装配方式、各模块的坑、`id-type`、databridge SPI、第三方登录 | bean 没装配、配置不生效 |
| [build-release.md](references/build-release.md) | 两条发版线、`product-config.sh` 检查项、jar 授权文件 | 改版本、`mvn validate` 报错 |

业务落地看 [`thinglinks-cloud`](../thinglinks-cloud/SKILL.md),仓库与版本线看 [`thinglinks-workspace`](../thinglinks-workspace/SKILL.md)。

---

> 📌 **最后核对**:2026-12-25,商业版 cloud `32ff0c7c9`、util `0fd2965`、web `7ad7a5a6`(1.0.9)与开源版 `fa656ad7`(1.5.0);各篇页脚写明各自核对的部分。

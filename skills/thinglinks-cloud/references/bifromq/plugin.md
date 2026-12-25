# BifroMQ 插件:认证、访问控制、事件与额度

> 官网:[BifroMQ 插件](https://thinglinks.mqttsnet.com/develop/extend/bifromq-plugin.md)、[Topic 访问控制](https://thinglinks.mqttsnet.com/develop/mqtt/acl.md)、[消息主题参考](https://thinglinks.mqttsnet.com/develop/reference/kafka-topic.md)。本篇只写官网没有的代码细节。

适用于 BifroMQ 4.0.1:商业版 1.0.9 起,开源版从 1.5.0 正式版起。更早的版本(在 `bifromq-plugin/` 的 pom 里查 `bifromq.version`:4.x 写在根 pom,3.3.5 写在四个插件各自的 pom)是另一套插件,**本篇不适用**,看对应版本仓内的 README。

> 代码在 `bifromq-plugin/`(商业版在 cloud 仓内,开源版和 `thinglinks-cloud/` 并列),下面的路径都从这个目录算起。完整资料在仓内,改代码前先读:`bifromq-platform-plugin/README.md`(部署、集群、代码结构)和 `docs/BifroMQ插件与平台接口约定.md`(HTTP 接口、Kafka 消息、指标)。本篇只列关键约束和容易改错的地方。

包前缀 `com.mqttsnet.thinglinks.bifromq`。四种 SPI 在同一个插件里实现,共用一份配置和一个 Kafka 连接:

| 包 | 入口 | 内容 |
| --- | --- | --- |
| `auth` | `PlatformAuthProvider` | 设备认证、密码试探限制(`FailedLoginLimiter`)、健康检查 |
| `acl` | `AclService` | 规则缓存与判断、刷新队列、密钥主题保护(`SecretTopicGuard`) |
| `event` | `PlatformEventCollector` | 事件转换、按设备保序发送(`EventPublisher`)、磁盘暂存(`SpillFile`)、连接诊断 |
| `tenant` | `PlatformSettingProvider`、`PlatformResourceThrottler` | 租户参数与额度 |
| `metrics` | `TenantMetrics`、`NodeLive`、`NodeHealth`、`DisconnectReasons` | 按租户和节点的指标、节点问题判断、断开原因 |
| `platform` | `PlatformClient` | 平台接口调用,超时 5 秒 |

认证、权限检查、额度、参数和事件入口都在 broker 线程上,只读内存,不加阻塞 I/O。日志不输出完整配置、口令、证书和访问控制规则。

## 认证

- 平台返回 200 是通过,403 是拒绝;**其他状态码和超时都算平台故障**,设备收到「服务不可用」后重试。平台出错要返回 500,不能返回 403。
- 403 带 `reason`:`BAD_CREDENTIALS`(或没有)、`TENANT_DISABLED`、`TENANT_EXPIRED`、`LOGIN_LOCKED`。只有 `BAD_CREDENTIALS` 计入密码错误次数;错 10 次锁 1 分钟。
- 请求头 `X-ThingLinks-Broker-Token` 带共享密钥,平台和插件必须配同一把。
- 不支持 MQTT 5 增强认证,`extendedAuth` 固定返回 `BadAuthMethod`,不要改成放行。

## 访问控制

- `acl.mode`:`off` 不检查;`observe` 只检查并记录(诊断码 `ACL_WOULD_DENY`),不拒绝;`enforce` 按规则拒绝,没有匹配规则的操作也拒绝。取值写错时启动失败。
- `checkPermission` 在每次发布、订阅和每次向订阅者推送时都会调用,**只能读内存**。规则随认证结果下发,变更经 Kafka `mqtt.broker.control.topic` 通知,另外每 30 秒同步一次补漏。
- 范围比较必须和平台 util 的 `MqttAclMatcher` 一致:允许规则要完全覆盖请求的范围,拒绝规则有交集就生效。改一边要同时改另一边。

## 事件

- 主题常量在 `event/Topics.java`,名称是和 mqs 的约定。3.x 的 `mqtt.client.unauthorized`、`mqtt.session.start` / `stop` 不再产生;新增命令回执 `mqtt.downlink.receipt.topic`、连接诊断 `mqtt.diagnostic.topic`、运行指标 `mqtt.metrics.topic`。
- 每条上行单独一条记录,`payload` 是 Base64,不再带 `payloadHex` 和 `aclRule`。分区键是 clientId,同一台设备保序;例外是 Kafka 不可用期间设备换了节点,恢复后两个节点各自补发会交错,要顺序时按 `eventHlc` 判断。
- Kafka 不可用时写到 `data/thinglinks-spill`,最多 2 GB,恢复后补发;诊断、心跳、订阅这类次要事件不暂存,会丢弃。
- 消息可能重复:broker 被强制结束后的重发 `X-Trace-Id` 相同;设备没收到确认、重连后重发的,`X-Trace-Id` 不同而内容相同。
- 事件对象会被 BifroMQ 复用,入队前取出需要的值或 `clone()`。
- 不要中断正在读写暂存文件的线程,中断会让文件通道直接关闭。

## 租户参数与额度

- 平台经 `tenantPolicies` 接口下发:`maxConnections`、`maxRetained` 按**整个集群**合计;`publishRate`、`maxPayloadBytes`、`maxSubscriptions`、`offlineMessages` 按单台设备。字段范围见接口约定 1.4,超范围的项被忽略并写日志。
- 额度只拦新设备,已在线的不断开。平台不可用时沿用上次的值,本地也存一份。
- 每个节点的 `thinglinks.node` 必须不同,否则额度和指标会算错。
- `PlatformSettingProvider.provide` 里不要调用 `setting.current()`,会再次进入本方法;没有值时返回 `null`。

## 规避 BifroMQ 4.0.1 行为的代码

升级 BifroMQ 后要逐个重新验证还需不需要:

- `StaleRegistration`:启动时先等其他节点清掉本节点上次的登记,再加入集群。
- `Departure`:停机一开始就移出各服务的默认分组,把主副本交给负担最轻的节点。交接用 `GrpcLeaderTransfer` 反射调用 BifroMQ 的内部接口,失败时只是少了这一步,停机照常。
- `QuickExit`:设备断开、事件发完后立即结束进程,不走 BifroMQ 自己的停机过程。单节点不这样做。
- `ResubscribeDelay`:设备不断开就直接重连时,新订阅等 0.3 秒再处理。
- `PublishCheck`:每 10 秒自检一次发布是否有响应。

## 构建

- 只打插件:在仓库根目录 `mvn -f bifromq-plugin/pom.xml clean package`,一次打出两个 ZIP;商业版直接构建 cloud 也会带上插件。没有生成 `META-INF/extensions.idx` 时构建失败。有 JUnit 用例。
- 商业版的插件没有自己的产品清单和脚本。发版号和 cloud 相同,用仓库根目录的 `scripts/bump-version.sh` 改,根目录的 `check` 会核对;BifroMQ 版本直接改 `bifromq-plugin/pom.xml` 的 `bifromq.version`,必须和部署的 BifroMQ 一致。
- 商业版两个 ZIP 的根目录都带 `LICENSE` 和 `NOTICE`,取自仓库根目录,不要在插件目录里另放一份。
- 不依赖 `thinglinks-util`,`MqttAclMatcher` 的判断逻辑因此在 util 和插件各有一份。
- 日志用插件自己的 `logback.xml`,写到日志目录的 `thinglinks/plugin.log`;BifroMQ 自身用 log4j2(`deploy/log4j2.xml`)。

---

> 📌 **最后核对**:2026-12-25,商业版 cloud 仓提交 `e791790da` 的 `bifromq-plugin/`(BifroMQ 4.0.1-incubating);「构建」一节对照 `550b39fd4`。

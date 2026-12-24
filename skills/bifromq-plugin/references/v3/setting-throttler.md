# Setting 与资源限流

**只适用于开源版(BifroMQ 3.3.5)**;商业版看 [v4](../v4/plugin.md)。

> 官网:[BifroMQ 插件](https://thinglinks.mqttsnet.com/develop/extend/bifromq-plugin.md)。本篇只写官网没有的代码细节。

两个回调都在 broker 同步路径上,只能读内存。

## Setting Provider

必须带 `-Dsetting_provide_init_value=true`,否则静默用内核默认值,`DebugModeEnabled=false`,心跳需要的 `PING_REQ` 事件不产生。
启动日志的 `DebugModeEnabled=false` 是内核初值,判断是否生效要看有没有 `PING_REQ` 事件。(依据插件 README,broker 侧需对照 3.3.5 验证。)

| Setting | 插件默认 | 3.3.5 默认 | 3.3.5 合法范围 |
| --- | --- | --- | --- |
| `DebugModeEnabled` | `true`(`null` 也按 true) | `false` | boolean |
| `MaxTopicFiltersPerSub` | 100 | 10 | 1–100 |
| `MaxTopicFiltersPerInbox` | 500 | 100 | > 0 |
| `MsgPubPerSec` | 1000 | 200 | 1–1000 |

- `MsgPubPerSec`、`MaxTopicFiltersPerSub` 的插件默认**已是 3.3.5 上限**,不要建议再调大;插件不做范围校验。
- 虽然接口收 `tenantId`,四个值都是全局的;自带实现不区分租户。
- `-D<SettingName>=<值>` 改的是 BifroMQ 自己的初值,绕过插件。
- 不管理的项返回 `setting.current(tenantId)`;SPI 建议的「保持现值」写法是 `return null`,改这段代码时优先用 `null`
  (现写法是否重入 setting 缓存需验证)。
- 不管理的项保持内核默认,包括影响 ACL 错误结果的 `ByPassPermCheckError=true`。

## Resource Throttler

SPI 包是 `com.bifromq.plugin.resourcethrottler`(没有 `baidu`)。`hasResource()` 每次打 `INFO` 并返回 `true`,**任何资源都不限**。
官网部署页写限流、配置插件「按租户」限制和提供配置,代码并没有实现。

要做限流:定义内存里的额度来源,去掉热路径日志,返回 `false` 并测试耗尽场景。注意 `OUT_OF_TENANT_RESOURCE` 事件当前不在
`TOPIC_MAP`(会丢),`RESOURCE_THROTTLED` 断开走 `mqtt.server.disconnect.topic`。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(开源版,范围对照 3.3.5 SPI),官网比对 2026-12-22。

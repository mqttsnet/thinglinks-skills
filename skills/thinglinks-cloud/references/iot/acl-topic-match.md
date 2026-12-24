# ACL 鉴权代码与主题匹配

> 官网:[Topic 访问控制](https://thinglinks.mqttsnet.com/develop/mqtt/acl.md)、[访问控制配置](https://thinglinks.mqttsnet.com/guide/access-control.md)。本篇只写官网没有的代码细节。

ACL、规则脚本 / 数据桥接、上行 handler 路由是三套匹配,别混:脚本与桥接用 `MqttTopicMatcher`,handler 路由是 Java 正则(见 [uplink-pipeline.md](uplink-pipeline.md)),ACL 两版不同。

## 代码位置

- **商业版 1.0.9**:平台、WebSocket 接入和 BifroMQ 插件按同一套规则判断,平台侧是 util 的 `MqttAclMatcher`(`com.mqttsnet.basic.utils.topic`):允许规则要完全覆盖请求的范围(`covers`),拒绝规则有交集就生效(`overlaps`);`a/#` 匹配 `a`。
  插件在内存里判断,不逐次请求平台。规则由 link 的 `BrokerSyncAnyTenantController`(`/anyTenant/deviceOpen/aclRules/*`、`/tenantPolicies`)提供,变更由 `AclRuleBrokerSyncListener` 在事务提交后通知。见 [`bifromq-plugin` 的 v4/plugin](../../../bifromq-plugin/references/v4/plugin.md)。
- **开源版 1.5.0**:插件 `BifromqAuthProviderPluginAuthProvider.check` 先用连接时下发的规则,没有适用规则才请求 link,见 [v3/auth-acl](../../../bifromq-plugin/references/v3/auth-acl.md)。
  link 是 `DeviceAclRuleServiceImpl.checkAclPermission` → `AclTopicPatternPlaceholderReplacer` → `AclMatcherUtil.isTopicAllowed`(`link-biz` `utils/acl`)。映射不出的动作拒绝(`Unsupported action type for ACL`)。
- 发布被拒时 BifroMQ 断连(事件 `NoPubPermission` → `mqtt.server.disconnect.topic`,mqs 记动作 `CLOSE`)。
- 平台下行走 `MqttBrokerServiceImpl.publishMessage` → BifroMQ `/pub`,不过设备 ACL。

## ⚠️ 开源版两个 matcher 结果可能不同

官网写插件和平台判断规则相同。匹配实现并不完全一致:`MqttTopicMatcher` 认为 `a/b/#` 匹配 `a/b`,`AclMatcherUtil` 编译成 `^a/b/.*$` 不匹配。规则写 `a/b/#` 时,元数据路径与 HTTP 回退路径对 `a/b` 的结果相反。

## `MqttTopicMatcher`(util-core `com.mqttsnet.basic.utils.topic`)

- `match(pattern, topic)`:pattern 为空放行;单独的 `#` 匹配一切非空 topic;`/#` 只匹配带前导 `/` 的;`a/b/#` 含 `a/b`。`matchAny` 集合为空放行。
- 调用方先用 `TopicPlaceholders.replaceWithWildcard` 把 `${…}` 换成 `+`(`InboundScriptTransformer`、桥接 `TopicMatchStrategy`)。
- 厂商裸报文(无 topic)兜底为 `#`,脚本主题模式要设 `#` 才命中。

---

> 📌 **最后核对**:2026-12-24(商业版 `97e66b36c`、util `MqttAclMatcher`),开源版代码核对 2026-12-19/22;官网比对 2026-12-22。

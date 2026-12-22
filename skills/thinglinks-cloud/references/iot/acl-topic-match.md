# ACL 鉴权代码与主题匹配

> 官网:[Topic 访问控制](https://thinglinks.mqttsnet.com/develop/mqtt/acl.md)、[访问控制配置](https://thinglinks.mqttsnet.com/guide/access-control.md)。本篇只写官网没有的代码细节。

三套匹配别混:ACL(插件内 `MqttTopicMatcher`,HTTP 回退用 `AclMatcherUtil`);规则脚本 / 数据桥接主题模式(`MqttTopicMatcher`);上行 handler 路由是 Java 正则(见 [uplink-pipeline.md](uplink-pipeline.md))。

## 代码位置

- 插件:`BifromqAuthProviderPluginAuthProvider.check`,见 [`bifromq-plugin` 的 auth-acl](../../../bifromq-plugin/references/auth-acl.md)。元数据规则键 `aclRule`(来自认证结果 `aclRuleListResult`);有适用规则但都不匹配时直接拒绝,不回退 HTTP。
- link:`DeviceAclRuleServiceImpl.checkAclPermission` → `AclTopicPatternPlaceholderReplacer`(与 util `TopicPlaceholders` 同一组键)→ `AclMatcherUtil.isTopicAllowed`(`link-biz` `utils/acl`;编译缓存 10 万条,访问 10min / 写入 30min)。映射不出的动作拒绝(`Unsupported action type for ACL`)。
- 发布被拒时 BifroMQ 断连(事件 `NoPubPermission` → `mqtt.server.disconnect.topic`,mqs 记动作 `CLOSE`)。
- 平台下行走 `MqttBrokerServiceImpl.publishMessage` → BifroMQ `/pub`,不过设备 ACL。

## ⚠️ 两个 matcher 结果可能不同

官网写插件和平台判断规则相同。匹配实现并不完全一致:`MqttTopicMatcher` 认为 `a/b/#` 匹配 `a/b`,`AclMatcherUtil` 编译成 `^a/b/.*$` 不匹配。规则写 `a/b/#` 时,元数据路径与 HTTP 回退路径对 `a/b` 的结果相反。

## `MqttTopicMatcher`(util-core `com.mqttsnet.basic.utils.topic`)

- `match(pattern, topic)`:pattern 为空放行;单独的 `#` 匹配一切非空 topic;`/#` 只匹配带前导 `/` 的;`a/b/#` 含 `a/b`。`matchAny` 集合为空放行。
- 调用方先用 `TopicPlaceholders.replaceWithWildcard` 把 `${…}` 换成 `+`(`InboundScriptTransformer`、桥接 `TopicMatchStrategy`)。
- 厂商裸报文(无 topic)兜底为 `#`,脚本主题模式要设 `#` 才命中。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19;两个 matcher 本次按商业版 `b270f47e0` 与 `thinglinks-util-pro` 源码复核,官网比对 2026-12-22。

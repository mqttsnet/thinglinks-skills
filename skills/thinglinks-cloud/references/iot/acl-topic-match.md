# ACL 鉴权代码与主题匹配

> 官网:[Topic 访问控制](https://thinglinks.mqttsnet.com/develop/mqtt/acl.md)、[访问控制配置](https://thinglinks.mqttsnet.com/guide/access-control.md)。本篇只写官网没有的代码细节。

ACL、规则脚本 / 数据桥接、上行 handler 路由是三套匹配,别混:脚本与桥接用 `MqttTopicMatcher`,handler 路由是 Java 正则(见 [uplink-pipeline.md](uplink-pipeline.md)),ACL 两版不同。平台下行(BifroMQ `/pub`)不过设备 ACL。

## 商业版 1.0.9

- 平台、WebSocket 接入和 BifroMQ 插件同一套规则,平台侧是 util 的 `MqttAclMatcher`(`com.mqttsnet.basic.utils.topic`):允许规则要完全覆盖请求的范围(`covers`),拒绝规则有交集就生效(`overlaps`);`a/#` 匹配 `a`。没有规则命中就拒绝。
- 判断顺序(`DeviceAclRuleServiceImpl.decideTopicAccess`):去掉动作不符、IP 不在白名单的规则 → 按 `priority` 从小到大 → 第一条命中的决定结果。IP 白名单为空表示不限。
- MQTT 由插件在内存里判断,见 [`bifromq-plugin` 的 v4/plugin](../../../bifromq-plugin/references/v4/plugin.md)。规则由 `BrokerSyncAnyTenantController`(`/anyTenant/deviceOpen/aclRules/*`、`/tenantPolicies`)提供,变更由 `AclRuleBrokerSyncListener` 在提交后通知,漏掉的由插件每 30 秒一次的同步补上。
- WebSocket 上行由 broker `WsAclGuard` 判断,开关 `thinglinks.ws.acl.mode`(`OFF` 默认 / `OBSERVE` / `ENFORCE`),和插件的 `acl.mode` 分别设置;结果缓存 1 分钟。来源 IP 是连接对端,经网关时是网关地址。
- 新建产品自动生成一条最低优先级(1000)的允许规则 `/+/devices/${device_identification}/#`(`createDefaultRule`);单台设备最多同时启用 200 条(含产品级)。

## 开源版 1.5.0

- 插件 `BifromqAuthProviderPluginAuthProvider.check` 先用连接时下发的规则,没有适用规则才请求 link(`AclMatcherUtil.isTopicAllowed`),见 [v3/auth-acl](../../../bifromq-plugin/references/v3/auth-acl.md)。
- ⚠️ 两条路径的匹配器不同:规则 `a/b/#` 在插件侧匹配 `a/b`,在 `AclMatcherUtil` 不匹配。
- 发布被拒时 BifroMQ 断连(事件 `NoPubPermission` → `mqtt.server.disconnect.topic`,mqs 记动作 `CLOSE`)。

## `MqttTopicMatcher`(util-core `com.mqttsnet.basic.utils.topic`)

- `match(pattern, topic)`:pattern 为空放行;单独的 `#` 匹配一切非空 topic;`/#` 只匹配带前导 `/` 的;`a/b/#` 含 `a/b`。`matchAny` 集合为空放行。
- 调用方先用 `TopicPlaceholders.replaceWithWildcard` 把 `${…}` 换成 `+`(`InboundScriptTransformer`、桥接 `TopicMatchStrategy`)。
- 厂商裸报文(无 topic)兜底为 `#`,脚本主题模式要设 `#` 才命中。

---

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

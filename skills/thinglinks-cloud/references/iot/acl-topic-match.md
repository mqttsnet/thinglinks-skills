# ACL 发布鉴权 + 主题匹配

两件事、两套 matcher,别混:
- **ACL**(设备能不能 PUBLISH / SUBSCRIBE 该 topic)→ 在 **BifroMQ 认证插件**里判,常规路径用连接时下发的规则 + `MqttTopicMatcher`,回退路径才调 link 的 `AclMatcherUtil`;
- **规则脚本主题模式**(上行要不要转换)→ `MqttTopicMatcher`(util-core);**handler 路由**则是 Java 正则 `TopicHandler.topicPattern()` 全匹配(见 `topic-handler.md`),不是 MQTT 通配。

## ACL 在哪儿判

设备 MQTT 的 PUBLISH / SUBSCRIBE / UNSUBSCRIBE 由 BifroMQ 认证插件的 `check(ClientInfo, MQTTAction)` 决定(`bifromq-plugin` 的 `BifromqAuthProviderPluginAuthProvider`,细节见 [`bifromq-plugin` 的 auth-acl](../../../bifromq-plugin/references/auth-acl.md)):

1. 插件 `acl.enabled` —— **打包的 `config.yaml` 默认 `false`,即不做 ACL、一律放行**;租户在 `tenantWhitelist` 里也放行。
2. 开启后先查插件内 Caffeine 缓存(键 `clientId|动作|topic`,打包配置 `expireMinutes: 10`;允许和拒绝都缓存,**改了 ACL 规则最长要等缓存过期才生效**)。
3. 未命中时先用**连接认证时随结果下发的规则**(`clientConnectionAuthentication` 返回 `aclRuleListResult` → 连接元数据 `aclRule`)在插件内匹配(`MqttTopicMatcher`);有适用规则但都不匹配 → 直接拒绝,不回退。
4. 元数据里没有适用规则时才回退 HTTP:`POST /link/anyTenant/deviceOpen/clientAclValidation`(**经网关**,见 `device-access.md`)→ `DeviceAclRuleServiceImpl.checkAclPermission`;只有 HTTP 200 算允许,拒绝返回 403。

发布被拒时 BifroMQ 断连(事件 `NoPubPermission`,事件采集插件投 `mqtt.server.disconnect.topic`,mqs 记为动作 `CLOSE`);订阅被拒的表现以 BifroMQ 为准。WebSocket 设备不走这套规则匹配,只有 broker 的 topic 归属校验(见 `ws-downlink-broadcast.md`)。平台下行 `MqttBrokerServiceImpl.publishMessage`(broker-biz)→ BifroMQ HTTP `/pub`,不经过设备 ACL;非 2xx / 异常 → `BizException`。

## link 侧 `checkAclPermission`(HTTP 回退路径)

`DeviceAclRuleServiceImpl.checkAclPermission(DeviceAclCheckQuery)`(`thinglinks-link-biz` `device/service/impl`):按 `clientIdentifier` 取设备缓存 → 取规则 → 按动作过滤 → 占位符替换 → matcher 决策。
- 规则缓存:`LinkCacheDataHelper.getDeviceAclRules(productIdentification, deviceIdentification)`,Redis Hash(按产品一个 hash、按设备一个 field,未命中从库加载启用规则);`DeviceAclRuleCacheVO{topicPattern, actionType, decision, enabled, priority, ruleLevel, ...}`。
- 动作:客户端动作(1 发布 / 2 订阅 / 3 取消订阅)映射到规则动作,规则动作等于目标动作或 `ALL`(0)才参与;映射不出的动作拒绝(`Unsupported action type for ACL: …`)。
- 占位符(`AclTopicPatternPlaceholderReplacer`,与 util `TopicPlaceholders` 同一组键):`${app_id}` / `${user_name}` / `${device_identification}` / `${product_identification}` / `${device_sdk_version}`,用设备信息替换,取不到替换为空串。
- 匹配:`AclMatcherUtil.isTopicAllowed(topic, rules)`(`link-biz` `utils/acl`):只看 `enabled=true`,**priority 升序取第一条匹配规则,返回它的 `decision`**;一条都不匹配 → 拒绝。`+` 单层、`#` 多层且须在末尾、`$` 开头的系统 topic 精确匹配;编译结果用 Caffeine 缓存(10 万条、访问 10min / 写入 30min 过期)。
- 拒绝原因:`Device Not Found` / `Not ACL Rule`(设备没有任何启用规则)。

> 两个 matcher 的边界不同:`MqttTopicMatcher` 认为 `a/b/#` 也匹配 `a/b`,`AclMatcherUtil` 编译成 `^a/b/.*$` 不匹配。规则写成 `a/b/#` 时,同一 topic 在元数据路径与 HTTP 回退路径的结果可能不一致。

**最常见坑**:开启 ACL 后,平台默认数据上报规则多是 `topicPattern = /#`(**前导 `/`**)。设备发到无前导 `/` 的 `aw/f135/up` → 不匹配 → 发布被拒、断连。**解决**:发布主题带前导 `/`(`/aw/f135/1/up`),或把规则改成 `#` / `aw/#`。配置入口:运维管理 → 访问控制 → ACL规则(产品级/设备级,动作 发布/订阅)。

## 规则脚本主题模式(MqttTopicMatcher)

`com.mqttsnet.basic.utils.topic.MqttTopicMatcher.match(pattern, topic)`(util-core):pattern 为空 → 放行;完全相等短路;不含通配符只认完全相等;`#` 匹配一切非空 topic;`/#` 只匹配带前导 `/` 的 topic;`+` 单层、`#` 多层(末尾,且 `a/b/#` 也匹配 `a/b`)。`matchAny(patterns, topic)` 批量(集合为空 → 放行)。调用方先用 `TopicPlaceholders.replaceWithWildcard` 把 `${…}` 换成 `+`(`InboundScriptTransformer`、数据桥接 `TopicMatchStrategy`)。

| 写法 | 含义 |
| --- | --- |
| `/aw/f135/up` | 精确 |
| `/aw/f135/+/up` | `+` 单层 |
| `/aw/f135/#` | `#` 多层(末尾) |
| `#` | 匹配一切(裸报文/无 topic 兜底;慎用) |

> 厂商裸报文(无 topic)→ 平台兜底为 `#`,主题模式要设 `#` 才命中。util 侧细节见 `thinglinks-util` skill。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)link / mqs / broker 与开源版 `thinglinks`(`feature/202612_v1.5`)代码一致;插件侧对照 `bifromq-plugin-pro`(`feature/2026.12-feature-syncCode`)`BifromqAuthProviderPluginAuthProvider` 与打包 `config.yaml`;`MqttTopicMatcher` / `TopicPlaceholders` 在 `thinglinks-util-pro` / 开源版 `thinglinks-util/` 的 `thinglinks-core`。

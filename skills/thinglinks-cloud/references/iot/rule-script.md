# 规则脚本(设备上行前置转换 · Groovy)

> 官网:[脚本开发](https://thinglinks.mqttsnet.com/develop/rule-script.md)、[示例集](https://thinglinks.mqttsnet.com/develop/rule-script-examples.md)、[控制台操作与排查](https://thinglinks.mqttsnet.com/guide/rule-script.md)。本篇只写官网没有的代码细节。

变量表、返回格式、转换示例、可用类、命中条件都看官网。写脚本从官网示例改起。

## 执行链路与代码位置

- mqs `InboundScriptTransformer` 命中后调 `POST /inner/ruleOpen/executeScriptContent` → rule `RuleGroovyScriptServiceImpl.runDirectCompile`(在线调试同一入口)。
- 每条命中的上行现编译一次(`RedisScriptLoader.compileScript` 不缓存),不要在脚本里做重计算。超时 `GroovyCompiler.SCRIPT_TIMEOUT_SECONDS` = 5。
- 缓存桶:Redis HASH(`GroovyScriptCacheKeyBuilder.transformHashKey`,业务段 `topicInboundTransform:{渠道}:{产品}:{boundProductVersionNo}`),field = 主题模式,value = `{content, extendParams}`。`${...}` 占位符换成 `+` 后用 `MqttTopicMatcher` 比对;桶内多条匹配时顺序不定。
- 只有 `enable=true` 进桶;增删改启停提交后 `BridgeRuleChangedEventListener` 整桶重建。「没有脚本」在 mqs 本地缓存 30 秒。
- 设备 `boundProductVersionNo` 为空一律不命中(不回退 `activeVersionNo`)。
- WebSocket 帧不是 `{topic, payload}` 信封时,broker 把 topic 兜底成 `#`(`DeviceOpenAccessProtocolWebSocketHandler.FALLBACK_TOPIC`),这类设备主题模式要配 `#`。
- 返回值不是 `[topic, payload]` 结构时整个当 payload(`InboundScriptTransformer.executeScript`)。
- 执行统计按「类型:渠道:产品:主题模式」计,**不分版本**(`GET /groovyScript/execStat/{id}`)。

## 官网没写的坑

- payload 返回 Map 会坏:rule → mqs 的响应经 `LampJacksonModule`(util `thinglinks-core`)把 Long / BigDecimal 序列化成 String,下游报 `String cannot be cast to Long`。同理 `mid` 用 `SnowflakeIdUtil.nextLong()`,不用 `nextId()`。
- 绑定的 `device` / `product` / `productModel` / `config` 是 fastjson2 `JSONObject`,不是 Bean;取不到缓存时 `device` 为 null。取属性用 `svc?.get("properties")`;控制台「填充模板」里注释掉的示例(web `ScriptTemplatePicker/templates.ts`)写法是错的。
- `device`(`ScriptDeviceContextDTO`)比官网列的多:`userName`、`authMode`、`encryptKey`、`encryptVector`,不含 password。
- 不要 `new Date().format(...)`:引擎没带 Groovy GDK 日期扩展,运行期 `MissingMethodException`。用 `SimpleDateFormat`。
- 停用的服务不在运行时物模型里,上报会被跳过。

## 执行位置与沙箱

- **商业版 1.0.9**:编译期类型白名单 `ScriptSecurityCustomizer`(util `thinglinks-groovy-engine-starter`),清单与报错见 [groovy-engine](../../../thinglinks-util/references/groovy-engine.md)。`System` 只放行 `currentTimeMillis` / `nanoTime` 等;`cn.hutool.json.JSONUtil`、平台类(`SnowflakeIdUtil` 除外)不可用,用 `def` / `Map` 接注入变量。
- **开源版 1.5.0**:检查规则不同,以源码 `GroovyCompiler` 为准;脚本要用到商业版时,先按白名单核一遍。

## 失败时的日志

| 情况 | rule | mqs |
| --- | --- | --- |
| 编译失败 / 沙箱拒绝 | `Failed to execute script content` | `[InboundTransform] script exec non-success` |
| 运行期异常 / 超时 | `execute groovy script error` | **没有日志**,直接透传 |
| 未命中 | 无 | 私有 topic 只留 `[DefaultHandler] 未匹配到 topic 处理器,报文未落库` |

命中成功:`[InboundTransform] applied`。脚本里的 `log.*` 写进 rule 服务 logger `groovy.script`,每次最多 200 行。

## 保存与调试权限

- 保存 / 修改 / 复制过 `OperationsAccess.requireScriptPublisher`(企业名单见官网;另要会话版本有效 + `rule:groovy:ruleGroovyScript:add` / `edit` / `copy`)。**删除不过这道检查**,只受接口权限与数据范围。
- 调试(mqs `POST /transform/debug`、rule `POST /groovyScript/runDirectCompile`)过 `requireScriptDebug`:开关 + 受信运营企业 `THINGLINKS_OPERATIONS_TENANT_IDS` + `…:mockDebug`;**mqs 与 rule 都要配**。口径见 [auth.md](../system/auth.md)。
- 调试的物模型版本:页面所选 → 设备绑定 → 产品生效版本(与运行时不同)。
- 复制只返回去掉 id 的草稿,不入库。保存 / 删除在事务里加行锁,身份字段变了先清旧桶。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19/20(商业版 `feature/2026.12-feature-syncCode`、开源版 `feature/202612_v1.5`,含 `42639e740`),官网比对 2026-12-22。

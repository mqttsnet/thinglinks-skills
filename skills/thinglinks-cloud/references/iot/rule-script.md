# 规则脚本(设备报文转换 · Groovy)

> 官网:[脚本开发](https://thinglinks.mqttsnet.com/develop/rule-script.md)、[示例集](https://thinglinks.mqttsnet.com/develop/rule-script-examples.md)、[控制台操作与排查](https://thinglinks.mqttsnet.com/guide/rule-script.md)。本篇只写官网没有的代码细节。

变量表、返回格式、转换示例、可用类都看官网,写脚本从官网示例改起。商业版指 1.0.9,开源版指 1.5.0,没标的两版一致。

## 执行链路与代码位置

- mqs `InboundScriptTransformer` 命中后调 `POST /inner/ruleOpen/executeScriptContent` → rule `RuleGroovyScriptServiceImpl.runDirectCompile`(在线调试同一入口)。
- 编译在 `RedisScriptLoader.compileScript`:商业版按脚本内容缓存编译结果,开源版每条命中的上行都现编译。超时 `GroovyCompiler.SCRIPT_TIMEOUT_SECONDS` = 5。
- 缓存桶:Redis HASH(`topicInboundTransform:{渠道}:{产品}:{版本}`),field = 主题模式,value = `{content, extendParams}`。`${...}` 占位符换成 `+` 后用 `MqttTopicMatcher` 比对;桶内多条匹配时顺序不定。
- 只有 `enable=true` 进桶;增删改启停提交后 `BridgeRuleChangedEventListener` 整桶重建。「没有脚本」在 mqs 本地缓存 30 秒。
- 版本取设备 `boundProductVersionNo`;为空时商业版用产品稳定版(`previousFullVersionNo`,没有则 `activeVersionNo`),开源版一律不命中。商业版本版本没匹配上再找「所有版本」的脚本(`objectVersion` = `all`)。
- WebSocket 帧不是 `{topic, payload}` 信封时,broker 把 topic 兜底成 `#`(`DeviceOpenAccessProtocolWebSocketHandler.FALLBACK_TOPIC`),这类设备主题模式要配 `#`。
- 返回值不是 `[topic, payload]` 结构时整个当 payload;null、空串或 `payload` 为空 = 原样处理。
- 商业版返回 `[drop: true]` = **丢弃**,不解析入库(`ScriptOutcomeEnum`);RAW 事件照发,桥接和设备动作触发仍会收到。开源版不支持,会当成报文。
- `GET /groovyScript/execStat/{id}`:商业版分版本计数,带 `recentRuns`(最近 20 次运行的结果、错误、日志,抽样)和 `lastMiss`(该产品最近一次没命中的原因:停用 / 渠道 / 版本 / 主题),留 7 天,调试不计入。开源版只有次数,不分版本。

## 下行转换与 HTTP 渠道(商业版)

- `scriptType`:`topicInboundTransform` 上行,`topicOutboundTransform` 下行;渠道 `mqtt` / `webSocket` / `http`。上下行的脚本查找共用 link-biz 的 `TransformScriptFinder`,变量共用 `ScriptBindingAssembler`。
- 下行脚本的 `originTopic` / `originBody` 是平台原来要发的内容。返回 `[topic, payload]` 发文本;`[topic, payloadHex]` 发二进制,只有 MQTT 支持;空 = 原样发;`[drop: true]` = 不发。
- **出错时和上行相反**:上行出错按原样处理,下行出错就不发送,命令记失败。下行只按设备绑定版本和「所有版本」找,没绑定版本时不会回退到稳定版。

## 官网没写的坑

- payload 返回 Map 会坏:rule → mqs 的响应经 `LampJacksonModule`(util `thinglinks-core`)把 Long / BigDecimal 序列化成 String,下游报 `String cannot be cast to Long`。同理 `mid` 用 `SnowflakeIdUtil.nextLong()`,不用 `nextId()`。
- 绑定的 `device` / `product` / `productModel` / `config` 是 fastjson2 `JSONObject`,不是 Bean;取不到缓存时 `device` 为 null。取属性用 `svc?.get("properties")`。
- `device`(`ScriptDeviceContextDTO`)比官网列的多:`userName`、`authMode`、`encryptKey`、`encryptVector` 等,不含 password。商业版在线调试只在显示时遮住密钥,脚本拿到的是真值。
- 不要 `new Date().format(...)`:引擎没带 Groovy GDK 日期扩展,运行期 `MissingMethodException`。用 `SimpleDateFormat`。
- 停用的服务不在运行时物模型里,上报会被跳过。

## 执行位置与沙箱

- **商业版 1.0.9**:编译期类型白名单 `ScriptSecurityCustomizer`(util `thinglinks-groovy-engine-starter`),清单与报错见 [groovy-engine](../../../thinglinks-util/references/groovy-engine.md)。`cn.hutool.json.JSONUtil`、平台类(`SnowflakeIdUtil` 除外)不可用,用 `def` / `Map` 接注入变量。
- **开源版 1.5.0**:检查规则不同,以源码 `GroovyCompiler` 为准;脚本要用到商业版时,先按白名单核一遍。

## 失败时的日志

| 情况 | rule | mqs |
| --- | --- | --- |
| 编译失败 / 沙箱拒绝 | `Failed to execute script content` | `[InboundTransform] script exec non-success` |
| 运行期异常 / 超时 | `execute groovy script error` | **没有日志**,直接透传;商业版看 `recentRuns` |
| 未命中 | 无 | 私有 topic:商业版 `[uplink] rejected scene=unmatched`(也写设备动作);开源版 `[DefaultHandler] 未匹配到 topic 处理器` |

命中成功:`[InboundTransform] applied`;丢弃:`[InboundTransform] dropped by script`。脚本里的 `log.*` 写进 rule 服务 logger `groovy.script`,每次最多 200 行。

## 保存与调试权限

- 保存 / 修改 / 复制过 `OperationsAccess`:只有平台方企业能用,另要会话版本有效 + `rule:groovy:ruleGroovyScript:add` / `edit` / `copy`;商业版删除要 `delete`,`GET /groovyScript/capability` 查当前企业能否发布、调试。
- 调试(mqs `POST /transform/debug`、rule `POST /groovyScript/runDirectCompile`)过 `requireScriptDebug`:平台方企业 + `…:mockDebug` + 调试开关,**mqs 与 rule 都要开**。口径见 [auth.md](../system/auth.md)。
- 调试的物模型版本:页面所选 → 设备绑定 → 产品生效版本(与运行时不同)。
- 复制只返回去掉 id 的草稿,不入库。

---

> 📌 **最后核对**:2026-12-25,商业版 `298746039`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。开源版沙箱规则未复核。

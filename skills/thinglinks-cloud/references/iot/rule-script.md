# 规则脚本(设备上行前置转换 · Groovy)

把**厂商任意私有报文**翻译成**平台标准 ThingLinks 信封**,再交平台标准链路入库/展示。脚本类型 = 设备上行前置转换;语言 = Groovy(JVM)。它不处理下行,也不能当场景联动的条件或动作。

## 输出契约(最重要)

脚本必须返回二元结构:
```groovy
return [topic: "<平台标准主题>", payload: "<信封 JSON 字符串>"]
```
- `topic`:数据上报写 `"/v1/devices/" + deviceId + "/datas"`(`deviceId` 用注入的 `deviceIdentification`);改写后的 topic 再交 `TopicHandlerFactory` 路由,所以也可以转成其它标准上行 topic。不返回 `topic` 时保持原 topic。
- `payload` **必须 `JSON.toJSONString(payload)` 序列化成字符串**(原因见下「数值序列化」)。
- 返回值不是 `[topic, payload]` 结构时,整个返回值被当成 payload(`InboundScriptTransformer.executeScript`)。

## 注入的绑定变量(直接用,无需声明)

| 变量 | 类型 | 说明 |
| --- | --- | --- |
| `originTopic` | String | 设备上报源主题 |
| `originBody` | String | 原始报文(文本/JSON 串) |
| `originBodyHex` | String | 原始报文十六进制(二进制/非 JSON 无损) |
| `deviceIdentification` | String | 平台设备标识(输出用它) |
| `productIdentification` | String | 产品标识 |
| `clientId` | String | 客户端 ID |
| `device` | 对象 | 设备档案 `ScriptDeviceContextDTO`:`device.deviceIdentification` / `clientId` / `userName` / `authMode` / `signKey` / `encryptKey` / `encryptVector` / `encryptMethod`(0/1/2) / `fwVersion` / `swVersion` / `nodeType` / `gatewayId` / `deviceTags` / `boundProductVersionNo` 等(**不含 password**);设备缓存取不到时为 `null` |
| `product` | 对象 | 产品档案 `ScriptProductContextDTO`:`product.protocolType` / `dataFormat` / `productType` / `activeVersionNo` |
| `productModel` | 对象 | 设备绑定版本的物模型(`ProductModelCacheVO`):`services[]` 下 `properties[]` 的 `propertyCode` / `datatype`;解析不到为 `null`。**取属性列表写 `svc?.get("properties")`**,见下 |
| `config` | 对象 | 扩展参数(extend_params)解析结果:`config.XXX` |
| `log` | 对象 | `ScriptLogCollector`:`log.info/warn/debug/error/log("...")`。写进 **rule 服务**的 logger `groovy.script`,同时回显调试台「执行日志」(每次执行上限 200 行,超出截断) |

对象类一律安全导航 `?.`。

> ⚠️ 绑定变量在 rule 侧由 JSON 还原,`device` / `product` / `productModel` / `config` 及其内层都是 fastjson2 `JSONObject`(Map),不是 Java Bean。Groovy 5.0.6 下 Map 的 `.properties` 和 `['properties']` 取到的是对象自身的属性表,`svc.properties*.propertyCode` 报 `MissingPropertyException`,要写 `svc?.get("properties")*.propertyCode`。控制台「填充模板」里注释掉的示例(web `ScriptTemplatePicker/templates.ts`)也是错误写法。(商业版 1.0.9 / 开源版 1.5.0;2026-12-20 用 groovy 5.0.6 + fastjson2 2.0.64 验证)

## 执行位置与沙箱(两版不同)

- 脚本**在 rule 服务编译执行**:mqs 命中后经内部接口 `POST /inner/ruleOpen/executeScriptContent` → `RuleGroovyScriptServiceImpl.runDirectCompile`;在线调试走同一入口。运行时每条命中的上行都会现编译一次(`RedisScriptLoader.compileScript` 不缓存编译结果),脚本保持短小、不要在脚本里做重计算。
- 单次执行超时 5 秒(`GroovyCompiler.SCRIPT_TIMEOUT_SECONDS`),超时与编译失败都按「执行失败」处理 → 原样透传。
- **商业版 1.0.9**:编译期类型白名单 `ScriptSecurityCustomizer`(util `thinglinks-groovy-engine-starter`)。`import` / `new` / `as` / 带类型的声明 / `Foo.bar()` 用到的类都要在清单内;`System` 只允许 `currentTimeMillis` / `nanoTime` 等少数成员。清单外报「脚本安全校验未通过,禁止使用:…(不在脚本可用类型清单内…)」。确需补类型,在 **rule 服务**配 `thinglinks.groovy.engine.security.allowed-types`(禁用清单里的类型配了也无效)。
- **开源版 1.5.0**:仍是旧的类型简单名 + 方法名黑名单;**待合入**:`fix/security-sync-from-pro`(`08143070`)起与商业版一致。给开源版写的脚本迁到商业版前,先按白名单核一遍。
- 平台类(cloud DTO 等)不在白名单里:脚本里别 `import` 它们,用 `def` / `Map` 接注入变量。完整清单、判定顺序与报错文案见 [thinglinks-util 的 Groovy 引擎](../../../thinglinks-util/references/groovy-engine.md)。

## 运行时可用类库(两版都能用,也都在商业版白名单内)

| 类 | 用途 |
| --- | --- |
| `com.alibaba.fastjson2.JSON` | `JSON.parseObject` / `JSON.toJSONString`(**首选**) |
| `com.mqttsnet.basic.utils.SnowflakeIdUtil` | `nextLong()` 数值雪花 ID(给 `mid`) |
| `cn.hutool.core.util.HexUtil` | `decodeHex` / `encodeHexStr` |
| `org.apache.commons.codec.digest.DigestUtils` | `sha256Hex(...)` 算 dataSign |
| `java.text.SimpleDateFormat` | 时间格式化(DateTime 属性) |
| `java.util.*` / `java.math.*` / `java.time.*` / `groovy.json.*` | 集合、`BigDecimal`、时间、`JsonSlurper` |

> 常见不能用的(商业版):`cn.hutool.json.JSONUtil`(用 fastjson2)、`java.io.File` / `java.net.URL` 等文件网络类、`Thread`、`System.getenv` / `getProperty`、`com.mqttsnet.*` 下除 `SnowflakeIdUtil` 外的平台类。

> ⚠️ **时间格式化用 `new SimpleDateFormat("yyyy-MM-dd HH:mm:ss").format(new Date(ts))`,不要 `new Date(ts).format(...)`** —— 引擎未带 Groovy GDK `Date.format` 扩展,会运行期 `MissingMethodException`。

## ⚠️ 数值序列化(必须 toJSONString)

`mid` / `timeStamp` / `eventTime` 是 Long。脚本结果要从 rule 服务经内部 HTTP 返回 mqs;若**直接返回 payload 的 Map**,响应序列化时 `LampJacksonModule`(util `thinglinks-core`,`com.mqttsnet.basic.jackson`)按防 JS 精度策略把 **Long 序列化成 String**,下游协议解析强转报错 `class java.lang.String cannot be cast to class java.lang.Long`。
**做法**:`payload: JSON.toJSONString(payload)` —— 整个信封作为 String 透传,数值保真。`mid` 用 `SnowflakeIdUtil.nextLong()`(数值),不用 `nextId()`(String)。

## 转换范式

```groovy
// 改名
def data = [battery: raw.getInteger("b"), play_mode: raw.getString("mode")]
// 布尔(containsKey 区分"未上报"与"0")
charging: raw.containsKey("chg") ? raw.getInteger("chg") == 1 : null
// 枚举映射
online_status: ["0":"OFFLINE","1":"ONLINE"][raw.getString("st")] ?: "OFFLINE"
// 换算/缺省
battery_temperature: raw.getInteger("temp") * (config?.TEMP_RATIO ?: 0.1)
// 文本分隔
def parts = (originBody ?: "").split(",")        // "25.6,60"
// 十六进制(越界守卫)
def bytes = originBodyHex ? HexUtil.decodeHex(originBodyHex) : (originBody ?: "").getBytes("UTF-8")
def b0 = bytes.length > 0 ? (bytes[0] & 0xFF) : null
// 只上报有值(避免污染影子)
def clean = { Map m -> m.findAll { k, v -> v != null } }
```

`config`(extend_params)= 把"会变的旋钮"(阈值/系数/开关/映射表)外置,改配置不动脚本。

## 物模型对齐

`services[].serviceCode` = 物模型 `serviceCode`;`data` 的键 = `propertyCode`;值类型按 `datatype`(`string` / `int` / `decimal` / `bool` / `DateTime` / `jsonObject`;枚举是 `string` + `enumlist`,不是独立类型)。没上报的属性**不要输出**。停用的服务在运行时模型里不存在,上报会被跳过。类型与时序列的对应见 [thing-model.md](thing-model.md)。

## 命中三要素(运行时,缺一不命中;调试台不校验)

1. **渠道** = 设备接入方式(`mqtt`/`webSocket`,由事件的 `protocolType` 决定;其它协议不走转换);2. **版本** = 设备绑定的产品版本(脚本的「版本号」字段 `objectVersion`);3. **主题模式**能匹配上行 topic。WebSocket 帧不是 `{topic, payload}` 信封时(纯文本 / hex / 非约定 JSON),broker 把 topic 兜底成 `#`(`DeviceOpenAccessProtocolWebSocketHandler.FALLBACK_TOPIC`),这类设备的脚本主题模式要配 `#`。

- 实现:`InboundScriptTransformer` 读 Redis HASH 桶(`GroovyScriptCacheKeyBuilder.transformHashKey`,业务段 `topicInboundTransform:{渠道}:{产品}:{boundProductVersionNo}`,前面还有缓存前缀和租户段),field = 主题模式,value = `{content, extendParams}`;`${...}` 占位符先换成 `+` 再用 `MqttTopicMatcher` 比对,桶内多条都能匹配时取先匹配到的一条(HASH 无序,不保证优先级),同一产品版本下的主题模式不要互相覆盖。
- 只有 `enable=true` 的脚本进桶。保存 / 修改 / 删除 / 启停的事务提交后,`BridgeRuleChangedEventListener` 按「渠道 + 产品 + 版本」从库里重建整桶。
- **脚本按版本绑定,平台不会随版本发布自动复制**:设备改绑到新版本后,旧版本下的脚本不再命中,要在新版本下再建一份(复制 → 改版本号 → 保存)。发布新版本前先确认脚本已就位。
- **设备 `boundProductVersionNo` 为空时一律不命中**(不回退 `activeVersionNo`)。
- 「该产品该版本没有脚本」会在 mqs 本地缓存 **30 秒**:给原本没脚本的组合新发布脚本,最多等 30 秒才生效(每个 mqs 实例各自计时)。
- 脚本执行失败或抛异常一律降级为原样透传(`[InboundTransform] failed (passthrough)` / `script exec non-success`),不阻断上行。具体原因看 rule 服务日志:编译失败 / 沙箱拒绝打 `Failed to execute script content`(mqs 对应 `script exec non-success`);运行期异常 / 超时打 `execute groovy script error`,这时 rule 仍返回成功、上下文为空,**mqs 不打任何日志直接透传**。调试台在结果的 `errorMessage` 里给出原因。
- 执行统计:rule 按「脚本类型:渠道:产品:主题模式」在 Redis 计 total / success / fail(**不分版本**),控制台看 `GET /groovyScript/execStat/{id}`。
> 命中标志:mqs 日志 `[InboundTransform] applied ... -> /v1/devices/.../datas`。没命中时转换环节**没有任何提示**,私有 topic 只会在后面留下 mqs warn `[DefaultHandler] 未匹配到 topic 处理器,报文未落库`(2026-12-20 商业版开发环境实测)。

## 保存与在线调试的权限(两版一致)

- **保存 / 修改 / 复制**(rule 服务 `/groovyScript` 的新增、编辑、`saveGroovyScript`、`updateGroovyScript`、copy)走 `OperationsAccess.requireScriptPublisher`:当前企业须在脚本发布企业名单 `THINGLINKS_SCRIPT_PUBLISHER_TENANT_IDS`(缺省 = 受信运营企业 `THINGLINKS_OPERATIONS_TENANT_IDS`,默认 `1`)内,会话企业 / 员工一致且会话版本有效,并持有 `rule:groovy:ruleGroovyScript:add` / `edit` / `copy`。普通企业即使有菜单权限也会 403。
- **在线调试**(mqs `POST /transform/debug`、rule `POST /groovyScript/runDirectCompile`)走 `requireScriptDebug`:部署变量 `THINGLINKS_SCRIPT_DEBUG_ENABLED`(`thinglinks.operations.script-debug-enabled`)**默认 false**,未开直接 403「当前环境未开启脚本在线调试」;开了还要受信运营企业 + `rule:groovy:ruleGroovyScript:mockDebug`。mqs 与 rule 两个服务都要配。受信运营企业、会话版本等通用口径见 [../system/auth.md](../system/auth.md)。
- **复制**只返回一份去掉 id 的草稿,不直接入库;改好唯一身份字段(类型 / 渠道 / 产品 / 主题模式 / 版本)后走保存。
- **删除**(`deleteGroovyScript/{id}` 与批量删除)不走 `requireScriptPublisher`,只受接口权限与数据范围约束。
- 调试台和运行时的差异:调试优先用页面选的版本(其次设备绑定版本、产品生效版本)解析物模型,输入以 `0x` 开头按十六进制解出 `originBodyHex`;它不看渠道 / 版本 / 主题模式是否命中。
- 保存 / 修改 / 删除都在事务里加行锁,身份字段变了会先清旧缓存桶再刷新桶(避免「幽灵脚本」);唯一性按库里的完整身份校验。

## 最小骨架

见 `assets/rule-script/01-data-report.groovy`。完整示例与信封字段见 `protocol-envelope.md`;排查见 `troubleshooting.md`。

## 自检清单

- [ ] `import` fastjson2.JSON、SnowflakeIdUtil(及 HexUtil/DigestUtils/SimpleDateFormat);商业版只用白名单内的类
- [ ] `mid` 用 `nextLong()`;`timeStamp`/`eventTime` 毫秒数值
- [ ] `cipherFlag` 明文填 `0`;`dataSign` 留空
- [ ] `return [topic, payload]` 且 **payload 用 `JSON.toJSONString`**
- [ ] `serviceCode`/`data` 键与物模型一致;只上报有值字段
- [ ] 时间用 `SimpleDateFormat`;全程 `?.`/`?:` null 安全
- [ ] 关键步骤 `log.info`;ACL + 三要素已配;新版本发布前脚本已在新版本下建好

---

> 📌 **最后核对**:2026-12-20(绑定变量类型、命中与未命中日志、发布 / 调试权限默认值对照 `2faf2f0bb` / 开源版 `824e1c78`),其余 2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`,含 `42639e740` 脚本发布 / 调试权限)与开源版 `thinglinks`(`feature/202612_v1.5`)mqs / rule / oauth-api / broker 代码一致;脚本沙箱对照 `thinglinks-util-pro`(`feature/2026.12-feature-syncCode`)`ScriptSecurityCustomizer` 与开源版 `thinglinks-util/` 旧黑名单实现。

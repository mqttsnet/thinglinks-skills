# 排查(上行不生效 / 影子无数据)

## 0. 总流程:先定位卡在哪一关

```
设备发布 → ①能连/能发吗(认证 + ACL) → ②命中转换吗(三要素) → ③脚本执行成功吗 → ④进 datas 吗 → ⑤入库/刷影子吗
```

| 关 | 服务 | 日志锚点(级别) | 含义 |
| --- | --- | --- | --- |
| ① | link / BifroMQ | link `设备认证失败: …`(warn,后接 设备不存在 / 认证模式不匹配 / 已锁定未激活 等原因)/ 插件开启 ACL 时 BifroMQ 侧 `ACL deny`、`Server-initiated disconnect` | 认证不过 / 发布主题被 ACL 拒 → 断连 |
| ② | mqs | `[InboundTransform] applied clientId=… topic … -> …`(info)/ `[InboundTransform] failed (passthrough)`(warn) | 命中并转换成功;无 = 没命中(原样透传) |
| ③ | rule | logger `groovy.script`;`Failed to execute script content`(error,编译错误 / 商业版沙箱拒绝,mqs 同时有 `[InboundTransform] script exec non-success` warn);`execute groovy script error`(error,运行期异常 / 5 秒超时,**mqs 侧无日志**) | 脚本 `log.*` 输出 / 执行失败 |
| ④ | mqs | `Received DEVICE_DATA message`(**debug**)、`[DevicePublish] dispatch handler=…`(**debug**);`协议格式不正确` / `Device with ID … not found in cache`(warn) | 进入 datas 处理 / 路由到哪个 handler —— debug 两条线上默认看不到,要临时把 `com.mqttsnet.thinglinks.mqs` 调到 debug;warn 两条 = 信封不合法 / 设备不在缓存,该条直接丢弃 |
| ⑤ | mqs | `batch insert table data failed`、`处理设备数据消息失败`(error,解密 / 验签失败也是这条)/ `boundProductVersionNo cannot be resolved`(error)/ `Product Model not found (cache + DB miss)`(warn) | 写库失败(会进 DLT)/ 没版本 / 没物模型;**成功不打 info 日志**,用影子或历史查询确认 |

## 常见错误对照

| 现象 / 日志 | 原因 | 解决 |
| --- | --- | --- |
| 设备全部连不上(认证接口 403) | 商业版服务端口只认网关签名,BifroMQ 插件 `baseUrl` 直连了 link 端口 | `baseUrl` 指向网关(默认 `:18760`,路径带 `/link` 前缀) |
| 一发消息**设备就断开**(`ACL deny`) | 插件开启了 ACL,发布主题没被放行 | 主题带前导 `/`(匹配 `/#`),或改 ACL 为 `#`/`aw/#`(见 `acl-topic-match.md`) |
| WS 设备发了数据没反应(broker `[ws-acl] 拒绝越权上行`) | WS 上行越权门:topic 里的设备段 ≠ 本连接设备,帧被丢弃 | 用本设备(或网关自己)的 topic;子设备放 payload 的 `devices[].deviceId` |
| `String cannot be cast to Long` | payload 直接返回 Map,rule 回传时 Long(还有 BigDecimal)被序列化成 String | payload 用 `JSON.toJSONString`;mid 用 `nextLong()` |
| `Integer cannot be cast to Long` | 信封 `timeStamp` 用了 10 位秒级(落在 int 范围),解密时强转失败 | `timeStamp` 用 13 位毫秒 |
| `处理设备数据消息失败 … Invalid data sign`(进 DLT) | `dataSign` 非空但不等于 `sha256Hex(timeStamp:signKey)` | 明文可留 `""`;要签按 `protocol-envelope.md` 公式,用设备当前 `signKey` |
| `协议格式不正确`(warn,消息被丢) | 信封缺 `dataSign` 字段、`mid`/`timeStamp` ≤ 0 或 `cipherFlag` 不在 0–2 | 补 `dataSign: ""`,`mid` 用 `nextLong()` |
| `MissingMethodException: Date.format` | 用了 `new Date().format(...)`(引擎没带 `groovy-dateutil`) | 改 `SimpleDateFormat` |
| `脚本安全校验未通过,禁止使用:…` | 商业版类型白名单拒绝了某个类 / 方法 / 属性 | 换白名单内的写法;确需的类在 rule 服务配 `thinglinks.groovy.engine.security.allowed-types`(见 `rule-script.md`) |
| 命令 dataBody 多层 `\\\"` | 双重 `toJSONString` | 只序列化一次(见 `downlink-command.md`) |
| `batch insert table data failed` / 表不存在 | 该版本服务的时序超表未建;或刚切了扩展库引擎 | 重新发布产品版本(建表 DDL 成功);切引擎后每个存量产品都要重发一次(见 `device-data.md`) |
| `batch insert table data failed … 非法的 TDengine 标识符[tableName]: …_{设备标识}`,网关自己的数据也没了 | 报文里某个设备标识含 `-` 等字符(多见于 `topo/add` 注册的子设备),子表名过不了 `TdsSqlGuard`,整批写失败进 DLT | 标识只用字母 / 数字 / 下划线;已注册的删掉后换新标识(删过的标识不能复用,见 `device-access.md`) |
| 调试正确但**真机无数据** | 命中三要素不齐,或设备没有绑定版本 | 核对 渠道/版本(=设备绑定版本)/主题模式;绑定版本为空的设备不会命中任何转换脚本 |
| 刚发布的脚本不生效 | mqs 对「该产品该版本没有脚本」有 30s 本地空桶缓存(每个 mqs 实例各自计时);或脚本没启用(只有 `enable=true` 进桶) | 等 30s 再测;仍不生效回三要素 |
| 产品发布新版本后脚本不再生效 | 脚本按版本绑定,设备改绑到新版本后旧版本的脚本不命中,平台不自动复制 | 在新版本下复制一份脚本(复制 → 改版本号 → 保存) |
| 高并发下上行**偶发丢数据**,mqs 无任何报错 | BifroMQ 事件采集插件 DISTED 一次分发多条只上报一条(**待合入**修复 `hotfix/2026.12-bifromq-auth-disted` / `fix/bifromq-auth-disted`) | 合入插件修复并重新部署插件;见 `uplink-pipeline.md` |
| 影子**部分服务**无数据 | 上报的 `serviceCode` 不在设备绑定版本的物模型里,或属性一个都没命中 | 对齐服务 / 属性编码;必要时发布新版本并改绑(debug 日志 `reported service is not present in product model`) |
| 影子各属性时间对不上 | 影子是**逐列最新非空值**,不同属性可能来自不同上报 | 要看同一次上报,按时间范围查历史 |
| `productModel` 为 null/空 | 版本未解析/服务未发布 | `?.` 容错;确保服务发布 |
| 脚本不生效也无报错 | 未命中 → 原样透传;或脚本运行期抛错(mqs 不打日志) | 看有无 `[InboundTransform] applied`;无 = 没命中(回三要素)或去 rule 日志找 `execute groovy script error` |
| 自定义 handler 不生效 | topic 正则不匹配 / 被规则脚本改写了 topic | debug 级 `[DevicePublish] dispatch handler=...`;同 topic 勿同时配脚本+handler |
| 场景联动不触发 | 新建 / 新启用的规则对**持续上报的设备不生效**(索引桶被读取续期),停报 5 分钟以上或删索引桶;其余见 `scene-linkage.md` 的排查表(桥接开关、五道闸、当前版本限制、未命中不落日志);`thinglinks.mqs.bridge.enabled=false` 会让设备事件整体停发 | — |

## 排查顺序(真机)

①认证 / ACL(link 认证日志、BifroMQ 断连原因)→ ②mqs `[InboundTransform] applied` → ③`groovy.script` 脚本日志 → ④(debug)`Received DEVICE_DATA message` → ⑤影子 / 历史查询能否查到本次数据;写失败看 `batch insert table data failed` 与 Kafka `<topic>.DLT`。

## 在线调试注意

- 调试端点默认关闭:部署变量 `THINGLINKS_SCRIPT_DEBUG_ENABLED=true` 才能用,还要受信运营企业 + `rule:groovy:ruleGroovyScript:mockDebug` 权限(见 `rule-script.md`);
- 调试**只验脚本逻辑,不校验 ACL/主题/版本** → 调试通过 ≠ 真机命中;
- 日志要用注入的 `log`(不是自建 logger)才回显调试台;
- 「变量检视」`device`/`product`/`productModel`/`config` 为空 → 设备/产品未命中缓存或服务未发布。

---

> 📌 **最后核对**:2026-12-19(「非法的 TDengine 标识符」「场景联动不触发」两行 2026-12-20 对照 `2faf2f0bb` / `824e1c78`,与文档站开发环境 mqs 日志一致),商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)与开源版 `thinglinks`(`feature/202612_v1.5`);日志锚点取自 `InboundScriptTransformer`、`DeviceDatasHandler`、`DevicePublishProcessor`、`DeviceDataProcessingServiceImpl`、link `DeviceServiceImpl`、rule `RuleOpenInnerController`、broker `DeviceOpenAccessProtocolWebSocketHandler`;信封校验对照 util `ProtocolMessageSignatureVerifierUtils`。

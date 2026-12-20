# IoT 测试 playbook(下发 / 脚本调试 / 校验)

平台自带可测的真实端点。网关前缀(`StripPrefix=1`):`/link/**`→link · `/mqs/**`→mqs · `/rule/**`→rule · `/broker/**`→broker · `/tds/**`→tds · WS `/wsBroker/**`→broker。响应统一 `R<T>`(`{code,msg,data,isSuccess}`)。**设备接入 + 上行模拟**见 `device-access.md`;本篇是**下发 / 调试 / 校验**。

## 〇、先确认怎么进来(两版不同)

- **一律经网关**(带登录 token)。商业版的服务端口只接受网关或内部服务签名的请求(HMAC 头 `X-Thinglinks-Internal-Auth`,`InternalAuthFilter`,`/actuator/**` 除外),**直连某服务端口 curl / Swagger / Postman 一律 403「请通过网关访问」**,`/inner/**` 也不例外。开源版 1.5.0 未合入签名,直连端口仍能通,但测试结论应以经网关为准。
- `/inner/**` 经网关被拒绝是正确行为;它只供服务间 HTTP Interface 调用(调用方自动签名)。不要为了测试去关签名 —— `thinglinks.security.internal-auth.enabled=false` 只用于单机排障。签名格式、排除路径与本地生成签名的办法见 [../security/internal-api-governance.md](../security/internal-api-governance.md)。
- 网关与所有服务必须共用 `THINGLINKS_INTERNAL_AUTH_SECRET`(≥32 字符,缺失或示例占位值拒绝启动);服务间调用 403 先核对两端密钥、时钟偏差(`max-clock-skew` 默认 5m)、目标服务名是否在 `signed-services` 内(默认 `thinglinks-*-server` / `thinglinks-*-executor`)。

## 一、下发 / 发报文

| 用途 | 端点 | 请求关键字段 | 说明 |
| --- | --- | --- | --- |
| **物模型命令下发**(控制台) | `POST /link/deviceCommand/issueCommands` | `{serial[],parallel[]}` 内 `CommandIssueRequestParam`:`deviceIdentification`(`ALL`=产品下全部已激活)、`productIdentification`、`msgType=cloudReq`、`serviceCode`、`cmd`、`params{}`(必填)、`versionNo`(可选) | 构信封(取**接收方**设备缓存;子设备命令接收方是父网关)→ `DeviceDownlinkFacade.dispatch` → 落 `device_command`(type=0,带 `commandIdentification`)。设备不在缓存报 "Device does not exist!" |
| **MQTT 自定义发报文**(MQTT 调试页) | `POST /link/deviceCommand/sendMqttCustomMessage` | `topic`、`qos`、`payload`(文本/JSON/Base64 二进制)、`tenantId`、`expirySeconds`、`deviceIdentification`(可选,带了才记录) | 直走 MQTT broker facade(**不**经协议路由);payload 自动判 Base64 |
| **WS 自定义发报文**(WS 调试页) | `POST /link/deviceCommand/sendWebSocketCustomMessage` | `tenantId`、`clientId`、`topic`、`payload` | 经 broker `WebSocketBrokerService` 定向投递;设备不在线只告警 |
| 协议无关下行(服务间) | `POST /inner/deviceDownlinkOpen/dispatch`(broker) | `DownlinkCommand`:`protocolType`(MQTT/WEBSOCKET/TCP,空→兜底 MQTT)、`tenantId`、`clientId`(WS 必填)、`topic`、`qos`、`payload`… | `issueCommands` 内部走的就是它;**不是测试入口**(网关拒绝,商业版直连 403) |
| broker 裸 MQTT 发布(服务间) | `POST /inner/mqttBrokerOpen/sendMessage`(broker) | `PublishMessageRequestVO`:`tenantId`、`topic`、`qos`、`payload`、`forceBase64Decode` | 同上,只供服务间调用 |

> 手工投 Kafka(`/mqs/kafka/**`,`KafkaProviderController`)和手工灌总线报文(`/mqs/bus/test/**`,`DeviceBusTestController`)两个端点**已删除**(它们能伪造任意企业的设备事件)。要走完整上行链路,用真实设备 / MQTT 客户端经 BifroMQ 上报,或跑 mqs 的流水线单测。

## 二、规则脚本调试(上线前 dry-run)

`POST /mqs/transform/debug`(规则脚本调试面板 `transformDebug`,`InboundTransformDebugController`);rule 侧另有 `POST /rule/groovyScript/runDirectCompile`(直接编译执行)。

- **默认关闭**:两者都过 `OperationsAccess.requireScriptDebug()` —— 部署变量 `THINGLINKS_SCRIPT_DEBUG_ENABLED`(或 `thinglinks.operations.script-debug-enabled`)默认 `false`,未开时 403「当前环境未开启脚本在线调试」;开了还要求当前企业在受信运营企业名单 `THINGLINKS_OPERATIONS_TENANT_IDS`(默认 `1`)、会话企业 / 员工与请求一致且会话版本有效、拥有权限码 `rule:groovy:ruleGroovyScript:mockDebug`。mqs 与 rule 两个服务各自读这组变量;`OperationsAccess` 的完整口径见 [../system/auth.md](../system/auth.md)。
- 请求 `TransformDebugParam`:`scriptContent`(Groovy)、`deviceIdentification`、`originTopic`、`originBody`(`0x…` 视为十六进制)、`extendParams`(→ `config` 绑定)、`objectVersion`(选物模型版本;空则回退设备绑定版本 → 产品 `activeVersionNo`)、`scriptUniqueKey`。
- `scriptUniqueKey` = `topicInboundTransform:{渠道}:{产品}:{主题模式}`,**只用于按脚本记执行统计**(不含版本),传空则不计;它不是命中条件。
- 响应 `TransformDebugResultVO`:`result`(执行状态 / context / 异常 = 转换后的标准 datas + 日志)、`binding`(注入变量快照)、`deviceResolved` / `productResolved`。

> 调试不校验 ACL / 渠道 / 版本 / 主题模式 —— 调试通过 ≠ 真机命中。命中条件见 `rule-script.md`。

## 三、校验落库

| 校验 | 端点 | 关键参数 | 看什么 |
| --- | --- | --- | --- |
| **设备影子**(最新值) | `GET /link/deviceShadow/queryDeviceShadow` | `deviceIdentification`、`serviceCode`、`startTime`/`endTime`(19 位**纳秒**,成对,跨度 ≤60min)、`versionNo`(回看历史版本快照) | 不带时间 = 各列最新非空值(见 `device-data.md`);带时间 = 区间内各行 |
| 影子(北向) | `GET /inner/deviceOpen/queryDeviceShadowByNorthbound`(link) | 同上 | 已是 `/inner` 服务间接口,不能经网关调 |
| **时序历史** | `GET /tds/tds/getDataInRangeOrLastRecord` | `tableName`(子表 `{超表}_{设备}`)、`startTime`/`endTime`(纳秒,都给才按区间) | 只给表名 = 最新记录;从没上报过返回空列表。表结构 `GET /tds/tds/describeSuperOrSubTable?tableName=` |
| **指令记录** | `POST /link/deviceCommand/page` | `{current,size,model:{deviceIdentification, commandType(0=下发/1=响应/2=OTA), status}}` | 下发记录状态 = 派发结果;响应记录状态 = `errCode==0` 才 SUCCESS;两者靠 `commandIdentification` 关联 |
| **调试历史** | `GET /link/deviceCommand/debugHistory` | `deviceIdentification`(空 = 当前企业全部)、`topic`(模糊匹配 content/remark)、`limit`(默认 100,上限 500) | 近 N 条下发(0)/响应(1),不含 OTA |

## 四、端到端测试流

1. **造数据**:建设备(记下 `userName` / `password`,见 `device-access.md`);批量造设备可用 `POST /link/device/generator/generate`(`tenantId` 必须等于当前登录企业)。
   接口建单台设备用 `POST /link/device/saveDevice`(控制台同一个接口,平台生成 `clientId` / `deviceIdentification`,产品、`appId`、账号密码、`deviceSdkVersion` 等照表单给);基类 `POST /link/device` 会按 `DeviceSaveVO` 校验,要求调用方自带设备标识和连接状态,不要用。产品的 `appId` 必填,取值是应用场景字典 `LINK_APPLICATION_SCENARIO` 的条目 key(开源版基线只有 `thinglinks-test`)。(商业版 1.0.9 / 开源版 1.5.0,2026-12-20 核对)
2. **模拟上行**:连设备 + 发 datas —— 或先 `POST /mqs/transform/debug` 干跑转换(需先开调试开关)。
3. **下发命令**:`issueCommands`(物模型命令)/ `sendMqttCustomMessage` / `sendWebSocketCustomMessage`(裸报文)。
4. **校验**:影子 `queryDeviceShadow` · 历史 `getDataInRangeOrLastRecord` · 指令 `deviceCommand/page`(看响应记录的 `commandIdentification` 与 `errCode`)。

> 前端也直接提供这套测试工具:WS/MQTT 调试页(`运维管理 > 调试中心`)+ 规则脚本调试面板,底层就是上面的端点(见 `thinglinks-web` skill)。WS 调试页连的是 `/wsBroker/anyUser/deviceOpenSocket/accessProtocol/socket/{tenantId}/{clientId}`。

## ⚠️ 测试注意

- `*` 必填走 bean 校验;**TDengine 时间戳是 19 位纳秒**,不是毫秒。
- `issueCommands` 按**接收方**设备缓存的 `encryptMethod` 构信封(0 明文 / 1 SM4 / 2 AES),`dataSign` 无论是否加密都按 `signKey` 计算(见 `protocol-envelope.md`);设备须存在于 `LinkCacheDataHelper` 缓存。
- `sendMqttCustomMessage`(直发 broker,不路由) vs `dispatch`(协议路由,`issueCommands` 内部用)—— 别混。
- 端点为 controller 相对路径,经网关加模块前缀;类名/行号随版本演进,核对真实代码 `com.mqttsnet.thinglinks.*`。

## 北向桥接与场景联动验证

- 桥接规则执行有**落库轨迹**:`rule_bridge_execution_trace` / `rule_bridge_execution_step`(按 `(trace_id, bridge_rule_id)` 唯一,只拦重复落库、不拦重复发送);**只有命中规则的事件才有轨迹**。测试发送 `POST /rule/dataBridge/testSink/{id}`,查询 / 重放 / 清理见 `data-bridge.md`。
- 场景联动只落「触发了动作或评估异常」的执行日志,未命中的评估不写库 —— 验证方法见 `scene-linkage.md`。

---

> 📌 **最后核对**:2026-12-19(建设备接口 2026-12-20 复核 `2faf2f0bb` `DeviceController#saveDevice` 与 web `a5d4937a` 设备 / 产品表单),商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`,含 `3eb45c6a0` 内部签名、`42639e740` 调试权限与删除手工消息入口)与开源版 `thinglinks`(`feature/202612_v1.5`);两版 IoT 代码一致,差异只有内部签名。网关前缀对照 `docs/config/nacos/DEFAULT_GROUP/thinglinks-gateway-server.yml`。

# IoT 排障与测试(上行定位 · 测试端点 · 命令回执)

> 官网:[数据没有入库](https://thinglinks.mqttsnet.com/develop/mqtt/property-report.md)、[规则脚本排查](https://thinglinks.mqttsnet.com/guide/rule-script.md)、[调试中心](https://thinglinks.mqttsnet.com/guide/debug.md)、[设备消息链路](https://thinglinks.mqttsnet.com/develop/business/iot/device-message.md)。本篇只写官网没有的代码细节。

场景联动、告警、桥接的排查分别见 [scene-linkage.md](scene-linkage.md)、[rule-alarm.md](rule-alarm.md)、[data-bridge.md](data-bridge.md)。

## 上行卡在哪一关(日志锚点)

| 关 | 锚点 |
| --- | --- |
| ① 认证 / ACL | link warn `设备认证失败: …`;BifroMQ `ACL deny`、`Server-initiated disconnect` |
| ② 脚本命中 | mqs `[InboundTransform] applied`(info)/ `failed (passthrough)`(warn) |
| ③ 脚本执行 | 见 [rule-script.md](rule-script.md)「失败时的日志」 |
| ④ 进 datas | mqs `Received DEVICE_DATA message`、`[DevicePublish] dispatch handler=…`(都是 debug,要临时调 `com.mqttsnet.thinglinks.mqs`);warn `协议格式不正确` / `Device with ID … not found in cache` = 消息丢弃 |
| ⑤ 入库 | error `batch insert table data failed`、`处理设备数据消息失败`(含解密 / 验签)、`boundProductVersionNo cannot be resolved`;warn `Product Model not found`。**成功不打 info**,用影子 / 历史确认;失败消息看 `<topic>.DLT` |

## 设备连接与 ACL

- 认证与 ACL 是两件事,先看认证结果 `certificationResult`。`clientId` 形如 `{雪花}@{tenantId}`。
- 开源版插件默认 `acl.enabled: false`;开启后先用连接时下发的规则匹配,无适用规则才回退 `clientAclValidation`。商业版看 `acl.mode`,在插件内存里判断(见 [acl-topic-match.md](acl-topic-match.md))。
- 商业版设备收到「服务不可用」而不是「密码错误」:平台接口没有给出结论,查网关、link 和两边的共享密钥。被断开、拒绝或限速的原因看 `mqtt.diagnostic.topic` 的连接诊断。
- 连接阶段 ACL 拉取失败降级为空列表,不否决认证。读 ACL 缓存用 typed-list helper;反序列化异常时回源 DB 并记 key / field。
- 商业版:插件 `baseUrl` 直连 link 端口会全部 403,设备一台都连不上;指向网关(`:18760`,路径带 `/link`)。

## 官网没有的错误对照

| 现象 / 日志 | 原因与处理 |
| --- | --- |
| `String cannot be cast to Long` | 脚本 payload 直接返回了 Map,见 [rule-script.md](rule-script.md) |
| `Integer cannot be cast to Long` | `timeStamp` 用了 10 位秒级 |
| `脚本安全校验未通过` | 商业版类型白名单 |
| WS 发了数据没反应,broker `[ws-acl] 拒绝越权上行` | topic 里的设备段不是本连接设备 |
| `非法的 TDengine 标识符`,网关数据也没了 | 子设备标识含非法字符,整批进 DLT;换标识(删过的不能复用) |
| 表不存在 | 超表未建或刚切扩展库引擎:存量产品都要重发版本(见 [device-data.md](device-data.md)) |
| 高并发偶发丢数据且 mqs 无报错 | 开源版 1.5.0 的 BifroMQ 事件插件遇到 DISTED 多条只报一条,见 [event-collector](../../../bifromq-plugin/references/v3/event-collector.md) |
| 消费组停住、反复掉线,重启 Kafka 才恢复 | Kafka 4.0.0、4.1.0、4.1.1 的缺陷 KAFKA-19888,升级到 4.0.2、4.1.2 或更高 |
| 影子部分服务无数据 | `serviceCode` 不在绑定版本(debug `reported service is not present in product model`) |
| 影子各属性时间对不上 | 影子是逐列最新非空值 |
| 自定义 handler 不生效 | topic 正则不匹配,或同 topic 被脚本改写 |
| 命令 dataBody 多层转义 | 双重 `toJSONString`(见 [downlink-command.md](downlink-command.md)) |

## 测试:怎么进来

- 一律经网关带登录 token(`/link`、`/mqs`、`/rule`、`/broker`、`/tds`、WS `/wsBroker`;响应 `R<T>`)。
- 商业版服务端口只认网关 / 内部签名(`X-Thinglinks-Internal-Auth`,`/actuator/**` 除外),直连 curl / Swagger 一律 403,`/inner/**` 也是。内部接口经它的业务入口或单测验证。
- 服务间 403:核对 `THINGLINKS_INTERNAL_AUTH_SECRET`、时钟偏差(`max-clock-skew` 5m)、`signed-services`;日志前缀 `[internal-auth]`。见 [internal-api-governance.md](../security/internal-api-governance.md)。

## 下发与造数端点

| 用途 | 端点 | 要点 |
| --- | --- | --- |
| 物模型命令 | `POST /link/deviceCommand/issueCommands` | `{serial[],parallel[]}`,项为 `CommandIssueRequestParam`(`deviceIdentification` 可 `ALL`、`productIdentification`、`msgType=cloudReq`、`serviceCode`、`cmd`、`params` 必填);按接收方缓存构信封,子设备发父网关 |
| MQTT 裸报文 | `POST /link/deviceCommand/sendMqttCustomMessage` | 不经协议路由;带 `deviceIdentification` 才记录 |
| WS 裸报文 | `POST /link/deviceCommand/sendWebSocketCustomMessage` | `tenantId`、`clientId`、`topic`、`payload` |
| 建设备 | `POST /link/device/saveDevice` | 平台生成 `clientId` / 标识;基类 `POST /link/device` 要自带标识,别用。产品 `appId` 取字典 `LINK_APPLICATION_SCENARIO` 的 key |
| 批量造设备 | `POST /link/device/generator/generate` | `tenantId` 必须是当前登录企业 |

服务间下行是 `/inner/deviceDownlinkOpen/dispatch`,不是测试入口。手工投 Kafka / 灌总线的端点(`/mqs/kafka/**`、`/mqs/bus/test/**`)已删除。模拟上行用真实客户端([device-access.md](device-access.md))或控制台 WS 调试。

脚本 dry-run `POST /mqs/transform/debug`(默认关闭,权限见 [rule-script.md](rule-script.md)):`TransformDebugParam` 的 `scriptUniqueKey`(`topicInboundTransform:{渠道}:{产品}:{主题模式}`)只用于记统计,不是命中条件。

## 校验端点

| 校验 | 端点 | 要点 |
| --- | --- | --- |
| 影子 | `GET /link/deviceShadow/queryDeviceShadow` | `startTime` / `endTime` 为 19 位**纳秒**,成对,跨度 ≤60min;`versionNo` 可回看 |
| 时序 | `GET /tds/tds/getDataInRangeOrLastRecord` | `tableName` = `{超表}_{设备}`;结构看 `/tds/tds/describeSuperOrSubTable` |
| 指令记录 | `POST /link/deviceCommand/page` | `commandType` 0 下发 / 1 响应 / 2 OTA |
| 调试历史 | `GET /link/deviceCommand/debugHistory` | 只含 0 / 1;`topic` 在 content / remark 里模糊匹配;`limit` 默认 100,上限 500 |

## 命令回执闭环

- 回执 `dataBody` 原样带回 `commandIdentification`;`errCode == 0` 才记 SUCCESS,缺失记 FAILURE;`msgType=deviceRsp` 平台不校验。
- 子设备:下发记录挂子设备,响应记录挂网关。经 Edge 的情况见 [edge-integration.md](edge-integration.md)。
- 排接口先核对前端调用、controller mapping、内部客户端 path 三者。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19/20(商业版 `feature/2026.12-feature-syncCode`、开源版 `feature/202612_v1.5`),官网比对 2026-12-22。

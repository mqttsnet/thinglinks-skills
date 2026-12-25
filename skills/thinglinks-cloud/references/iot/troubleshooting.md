# IoT 排障与测试(上行定位 · 测试端点 · 命令回执)

> 官网:[数据没有入库](https://thinglinks.mqttsnet.com/develop/mqtt/property-report.md)、[规则脚本排查](https://thinglinks.mqttsnet.com/guide/rule-script.md)、[调试中心](https://thinglinks.mqttsnet.com/guide/debug.md)、[设备消息链路](https://thinglinks.mqttsnet.com/develop/business/iot/device-message.md)。本篇只写官网没有的代码细节。

场景联动、告警、桥接的排查分别见 [scene-linkage.md](scene-linkage.md)、[rule-alarm.md](rule-alarm.md)、[data-bridge.md](data-bridge.md)。

## 上行卡在哪一关(日志锚点)

| 关 | 锚点 |
| --- | --- |
| ① 认证 / ACL | link warn `设备认证失败: …`,证书认证是 `SSL认证失败: …`;BifroMQ `ACL deny`、`Server-initiated disconnect` |
| ② 脚本命中 | mqs `[InboundTransform] applied`(info)/ `failed (passthrough)`(warn);商业版另有 `dropped by script`(脚本主动丢弃) |
| ③ 脚本执行 | 见 [rule-script.md](rule-script.md)「失败时的日志」 |
| ④ 进 datas | 商业版:warn `[uplink] rejected scene=… device=… reason=…` = 消息丢弃,同一设备同一原因 60 秒只记一次,也写进设备动作;通过的是 debug `[uplink] accepted`。开源版:warn `协议格式不正确` / `Device with ID … not found in cache` = 消息丢弃。两版的 `[DevicePublish] dispatch handler=…` 都是 debug,要临时调 `com.mqttsnet.thinglinks.mqs` |
| ⑤ 入库 | error `batch insert table data failed`、`处理设备数据消息失败`(含解密 / 验签)、`boundProductVersionNo cannot be resolved`;warn `Product Model not found`。**成功不打 info**,用影子 / 历史确认;失败消息看 `<topic>.DLT` |

商业版的 `reason` 取自 `UplinkRejectReason`,常见的:

| reason | 查什么 |
| --- | --- |
| `SENDER_MISMATCH` | 主题里的设备不是连接的设备,也不是它的子设备 |
| `CIPHER_MISMATCH` / `DECRYPT_FAILED` | 设备配置的加密方式、密钥、向量 |
| `SIGN_MISSING` / `SIGN_INVALID` / `SIGN_VERSION_UNSUPPORTED` | 产品的安全策略和签名写法 |
| `TIMESTAMP_EXPIRED` | 报文时间与平台收到的时间相差超过 5 分钟;时间同步主题不受限 |
| `PROPERTY_INVALID` | 只丢不合法的属性,其余照常入库,细节里有属性名 |
| `TOPIC_UNSUPPORTED` | 不是平台主题,也没有命中脚本 |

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
| `脚本安全校验未通过` | 脚本用了不允许的类型,见 [rule-script.md](rule-script.md) |
| WS 发了数据没反应,broker `[ws-acl] 拒绝…` | `拒绝越权上行`:topic 里的设备段不是本连接设备;`拒绝上报`(商业版):访问控制规则不允许,看日志里的 `reason` |
| `非法的 TDengine 标识符`,网关数据也没了 | 开源版 1.5.0:子设备标识含非法字符,整批进 DLT,换标识(删过的不能复用)。商业版只跳过这台设备 |
| 表不存在 | 超表未建或刚切扩展库引擎:存量产品都要重发版本(见 [device-data.md](device-data.md)) |
| 高并发偶发丢数据且 mqs 无报错 | 开源版 1.5.0 的 BifroMQ 事件插件遇到 DISTED 多条只报一条,见 [event-collector](../../../bifromq-plugin/references/v3/event-collector.md) |
| 数据和在线状态普遍延迟,没有报错 | 商业版看站内信有没有「平台消息处理不过来」,见 [mqtt-monitor.md](mqtt-monitor.md);开源版查 Kafka 消费组积压 |
| 消费组停住、反复掉线,重启 Kafka 才恢复 | Kafka 4.0.0、4.1.0、4.1.1 的缺陷 KAFKA-19888,升级到 4.0.2、4.1.2 或更高 |
| 影子部分服务无数据 | `serviceCode` 不在绑定版本(debug `reported service is not present in product model`) |
| 影子各属性时间对不上 | 影子是逐列最新非空值 |
| 自定义 handler 不生效 | topic 正则不匹配,或同 topic 被脚本改写 |
| 命令 dataBody 多层转义 | 双重 `toJSONString`(见 [downlink-command.md](downlink-command.md)) |

## 测试:怎么进来

- 一律经网关带登录 token(`/link`、`/mqs`、`/rule`、`/broker`、WS `/wsBroker`;响应 `R<T>`)。
- 商业版服务端口只认网关 / 内部签名(`X-Thinglinks-Internal-Auth`,`/actuator/**` 除外),直连 curl / Swagger 一律 403,`/inner/**` 也是。内部接口经它的业务入口或单测验证。
- 服务间 403:日志 `[internal-auth] 拒绝未经网关签名的请求 … 签名=缺失/无效或已过期`。「缺失」查目标服务名是否符合 `thinglinks-*-server/-executor`(不符合就不会签名);「无效」查两端 AES 密钥是否相同、时钟偏差是否在 5 分钟内。见 [internal-api-governance.md](../security/internal-api-governance.md)。

## 下发与造数端点

| 用途 | 端点 | 要点 |
| --- | --- | --- |
| 物模型命令 | `POST /link/deviceCommand/issueCommands` | `{serial[],parallel[]}`,项为 `CommandIssueRequestParam`(`deviceIdentification` 可 `ALL`、`productIdentification`、`msgType=cloudReq`、`serviceCode`、`cmd`、`params` 必填);按接收方缓存构信封,子设备发父网关 |
| MQTT 裸报文 | `POST /link/deviceCommand/sendMqttCustomMessage` | 不经协议路由;带 `deviceIdentification` 才记录 |
| WS 裸报文 | `POST /link/deviceCommand/sendWebSocketCustomMessage` | `tenantId`、`clientId`、`topic`、`payload` |
| 建设备 | `POST /link/device/saveDevice` | 平台生成 `clientId` / 标识。开源版不要用基类的 `POST /link/device`,它要自带标识;商业版两个接口走同一流程。产品 `appId` 取字典 `LINK_APPLICATION_SCENARIO` 的 key |
| 批量造设备 | `POST /link/device/generator/generate` | `tenantId` 必须是当前登录企业;商业版 `username`、`password` 必填,一次最多 1 万台 |

服务间下行是 `/inner/deviceDownlinkOpen/dispatch`,不是测试入口。手工投 Kafka / 灌总线的端点(`/mqs/kafka/**`、`/mqs/bus/test/**`)已删除。模拟上行用真实客户端([device-access.md](device-access.md))或控制台 WS 调试。

脚本 dry-run `POST /mqs/transform/debug`(默认关闭,权限见 [rule-script.md](rule-script.md)):只跑传入的 `scriptContent`,不检查主题和版本能不能命中。

## 校验端点

| 校验 | 端点 | 要点 |
| --- | --- | --- |
| 影子 | `GET /link/deviceShadow/queryDeviceShadow` | `startTime` / `endTime` 为 19 位**纳秒**,成对,跨度 ≤60min;`versionNo` 可回看 |
| 时序 | 商业版 `GET /link/deviceShadow/queryPropertyTrend`;开源版 `GET /tds/tds/getDataInRangeOrLastRecord` | 商业版按段返回平均、最小、最大和最后一个值,最长 31 天,tds 不再有对外接口。开源版 `tableName` = `{超表}_{设备}`,结构看 `/tds/tds/describeSuperOrSubTable` |
| 指令记录 | `POST /link/deviceCommand/page` | `commandType` 0 下发 / 1 响应 / 2 OTA |
| 调试历史 | `GET /link/deviceCommand/debugHistory` | 只含 0 / 1;`topic` 在 content / remark 里模糊匹配;`limit` 默认 100,上限 500 |

## 命令回执闭环

- 回执 `dataBody` 原样带回 `commandIdentification`;`errCode == 0` 才记 SUCCESS,缺失记 FAILURE;`msgType=deviceRsp` 平台不校验。
- 子设备:下发记录挂子设备;商业版的响应记录也挂子设备(`dataBody` 里的 `deviceIdentification` 必须是该网关的子设备,否则挂网关)。经 Edge 的情况见 [edge-integration.md](edge-integration.md)。
- 排接口先核对前端调用、controller mapping、内部客户端 path 三者。

---

> 📌 **最后核对**:2026-12-25,商业版 `e791790da`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

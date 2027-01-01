---
name: thinglinks-cloud
description: >
  Use when developing or debugging the ThingLinks cloud backend (com.mqttsnet.thinglinks): IoT
  uplink/downlink, Groovy rule scripts, protocol envelope, thing model and version publishing, OTA,
  scene linkage, alarms, data bridging, ACL; the BifroMQ broker plugins (authentication, ACL modes, events, tenant
  quotas, deployment, clustering, upgrading from 3.x); system foundation (gateway, login, data
  scope, multi-tenant, /inner APIs, service-to-service calls, XXL-Job, SOP open platform, MCP plumbing); and video
  (GB28181, ONVIF, RTSP, JT/T 1078, ZLMediaKit). Gives class locators, log anchors, edition
  differences and known defects that the official docs do not cover.
  Trigger on 规则脚本, 设备上行/下行, 数据不入库, 命令没响应, 物模型/版本发布/灰度, 场景联动不触发, 告警没收到,
  数据桥接, BifroMQ 插件/部署/集群/升级, 设备认证被拒/服务不可用, ACL 不生效, 命令回执, 租户额度, 接口 403/401, 多租户串库, 数据范围/看不到数据, 服务间调用, 定时任务没跑, API Key, 大屏分享, 物联卡同步, 开放平台验签, 国标注册不上/没画面/录像.
  Field devices behind ThingLinks Edge belong to thinglinks-edge.
---

# ThingLinks Cloud(云平台后端)

开源版 1.5.0 与商业版 1.0.9 目录同构,但**实现已经分叉**:数据范围、登录、OTA、场景联动、桥接、下行、视频都不同,先确认是哪一版。各篇没标版本的说法两版一致。开源版 1.4.x 仍是 OpenFeign + JDK 17。两版差异见 [`thinglinks-workspace`](../thinglinks-workspace/SKILL.md)。

**改代码前先读 [coding-rules.md](references/coding-rules.md)**:配置默认不加、先做最简单通用的,以及缓存键、改表、租户上下文、接口登记和提交的硬性要求。
**任务里有前端页面或页面原型时,动手前先加载 [`thinglinks-web`](../thinglinks-web/SKILL.md) 并读它的[默认 UI 规则](../thinglinks-web/references/ui-design.md)**。从后端一路做到页面时最容易漏掉这一步。

## 先查官网,再看这里

概念、控制台操作、配置项、部署和开发步骤官网已写全,**先读对应页面**(都是 Markdown,可直接抓取)。
这里只写官网没有的:类和日志在哪、两版差异、已知缺陷、改代码时的坑。两者不一致时以当前源码为准,并告诉用户以哪个为准。

| 要做什么 | 官网页面 |
| --- | --- |
| 找页面 | [全站目录 llms.txt](https://thinglinks.mqttsnet.com/llms.txt)(每行一页,带摘要) |
| 架构、模块、请求链路 | [project-structure](https://thinglinks.mqttsnet.com/develop/architecture/project-structure.md) · [request-flow](https://thinglinks.mqttsnet.com/develop/architecture/request-flow.md) · [create-feature](https://thinglinks.mqttsnet.com/develop/backend/create-feature.md) |
| 设备接入协议 | [mqtt/overview](https://thinglinks.mqttsnet.com/develop/mqtt/overview.md) · [message-format](https://thinglinks.mqttsnet.com/develop/mqtt/message-format.md) · [topics](https://thinglinks.mqttsnet.com/develop/mqtt/topics.md) |
| 写规则脚本 | [rule-script](https://thinglinks.mqttsnet.com/develop/rule-script.md) · [rule-script-examples](https://thinglinks.mqttsnet.com/develop/rule-script-examples.md) |
| 联动、告警、桥接怎么配 | [linkage](https://thinglinks.mqttsnet.com/guide/linkage.md) · [alarm](https://thinglinks.mqttsnet.com/guide/alarm.md) · [bridge-rule](https://thinglinks.mqttsnet.com/guide/bridge-rule.md) |
| 接入摄像机、NVR | [guide/video](https://thinglinks.mqttsnet.com/guide/video.md) · [gb28181](https://thinglinks.mqttsnet.com/develop/business/video/gb28181.md) |

离线环境可先下载 `https://thinglinks.mqttsnet.com/llms-full.txt`(全站正文)再检索。

## 主链路

- **上行**:设备 → BifroMQ 插件 → Kafka → `*KafkaInboundConsumer` → `BusPipelineDispatcher` → `DevicePublishProcessor` → 规则脚本 `InboundScriptTransformer` → `TopicHandlerFactory` → handler → `DeviceDataProcessingService` 落库与影子。
- **下行**:业务层(商业版统一走 `DeviceDownlinkSender`)→ `DeviceDownlinkFacade.dispatch` → 选 MQTT / WebSocket / HTTP(商业版)发送。子设备命令发给父网关;开源版的 OTA 不走这个 Facade。
- **请求**:网关校验会话、重建身份头 → 服务只信网关的头 → 按租户切库。
- **视频**是独立平台,不走设备消息总线。

## 容易写错的地方

**系统底座**
- 网关对未登记的接口一律 403,管理员也一样;新接口要登记资源接口。权限服务不可用是 503。
- 401 的文案恒为"请重新登录",按 `code` 判断。
- 商业版直连服务端口 403 是预期行为,测试、设备认证回调、流媒体 Hook 都要经网关。
- 客户端凭据是 `base64(clientId:clientSecret)`,**不带 `Basic ` 前缀**。
- 列租户插件只改写标了 `@TenantLine` 的 Mapper,不会自动隔离数据。商业版的新表要登记到 `DataScopeTables`,接口要标 `@DataScoped`;开源版按页面找配置,查不到就不过滤。
- 网关自身的 `/actuator/**` 要在部署层挡住。
- 异步线程不带租户上下文(只有商业版不写池名的 `@Async` 自动带),漏带时下游会切到默认库。

**IoT**
- 脚本的 payload 必须 `JSON.toJSONString(...)` 后返回;`mid` 用 `SnowflakeIdUtil.nextLong()`;时间用 `SimpleDateFormat`。
- 脚本命中要同时满足渠道、设备绑定版本、主题模式;商业版没命中时再找「所有版本」的脚本。发布新版本不会复制脚本。运行期异常不打日志,原消息直接透传。
- 下行报文体只序列化一次。回执靠 `commandIdentification` 关联,不是 `head.mid`;响应另存一条,不回写下发记录。商业版判断命令发没发出用 `isIssued`,不要只比「成功」。
- 自定义 `TopicHandler` 落库失败要外抛,吞掉就静默丢数据。失败消息进 `<topic>.DLT`。
- `thinglinks.mqs.bridge.enabled=false` 会让场景联动一起停。
- 开源版 1.5.0 的联动条件组之间的"或"、"介于"、"持续 N 秒"不起作用,商业版 1.0.9 可用。已发布的 1.4.0 / 1.0.8 还有新规则不生效、冷却顺延两个缺陷。
- 告警不去重,只有 `EDGE` 模式会自动结单。
- 数值属性的 `min` / `max` 必填。ACL 默认关闭,开启后发布主题要有前导 `/`。

**视频**
- 开源版 1.5.0 的断流自动恢复、告警推送、上下线与断流通知都不触发,截图不可用;商业版 1.0.9 可用,自动恢复只限国标实时点播。
- 上级平台点播我方通道,两版都会回 503,见 [gb28181.md](references/video/gb28181.md)。

## References Index

### IoT

| File | Content | When to read |
| --- | --- | --- |
| [uplink-pipeline.md](references/iot/uplink-pipeline.md) | 上行类链路、失败语义、丢消息、`TopicHandler` 与扩展点 | 上行丢数据,写私有 topic 处理器 |
| [device-access.md](references/iot/device-access.md) | 鉴权接口与共享密钥、限频、设备 HTTP 接入、凭证来源、上行归属校验 | 设备连不上,接鉴权,用 HTTP 接设备 |
| [protocol-envelope.md](references/iot/protocol-envelope.md) | 信封编解码与序列化陷阱 | 拼信封,验签或类型转换报错 |
| [downlink-command.md](references/iot/downlink-command.md) | 下行 Facade 与选通道、子设备接收方、命令状态与回执 | 命令下发改造或排障 |
| [ws-downlink-broadcast.md](references/iot/ws-downlink-broadcast.md) | WebSocket 会话、多节点定向投递、Redis 键 | WS 设备下行收不到 |
| [rule-script.md](references/iot/rule-script.md) | 执行链路、版本匹配、下行转换、丢弃与透传、失败日志、保存与调试权限 | 脚本不生效或报错 |
| [scene-linkage.md](references/iot/scene-linkage.md) | 触发索引与缓存、条件求值、五道闸代码点、开源版差异 | 联动不触发,改规则引擎 |
| [rule-alarm.md](references/iot/rule-alarm.md) | 告警表与类、动作内部、WebHook、变量打底、发送失败 | 告警没收到,改渠道或模板 |
| [data-bridge.md](references/iot/data-bridge.md) | 匹配链、重试队列与熔断、连接缓存、入站验签、轨迹 | 桥接或订阅源不生效 |
| [thing-model.md](references/iot/thing-model.md) | 脚本产出类型、服务端校验、建表字节上限 | 改物模型校验,建表失败 |
| [product-version-publish.md](references/iot/product-version-publish.md) | 发布编排顺序、改绑、灰度指针、重试 | 发布卡住,改发布策略 |
| [ota.md](references/iot/ota.md) | 两版执行规则、版本切换、开源版缺陷 | OTA 二开,任务异常 |
| [mqtt-monitor.md](references/iot/mqtt-monitor.md) | 租户 MQTT 额度、运行指标、节点提醒、消息量来源(商业版) | 改额度或监控,消息量不对 |
| [device-data.md](references/iot/device-data.md) | 落库链路日志、影子读取、表不存在 | 数据不入库,影子异常 |
| [cache.md](references/iot/cache.md) | `LinkCacheDataHelper`、key / TTL / 失效 | 读缓存,缓存脏数据 |
| [acl-topic-match.md](references/iot/acl-topic-match.md) | ACL 判断顺序、IP 白名单、两版差异 | ACL 拒绝,主题模式不命中 |
| [device-product-admin.md](references/iot/device-product-admin.md) | CA 与设备证书、断开设备、分组、导入、产品 Topic、看板 | 管理面功能二开 |
| [rule-plugin.md](references/iot/rule-plugin.md) | 插件引擎、安装链路、删除路径 | 插件安装失败 |
| [card.md](references/iot/card.md) | 物联卡同步、停复机、关联设备、运营商调用链 | 改物联卡,对接运营商 |
| [edge-integration.md](references/iot/edge-integration.md) | 经 Edge 上云的身份、归属与回执 | 云边状态或回执不一致 |
| [troubleshooting.md](references/iot/troubleshooting.md) | 上行各关日志锚点、错误对照、测试与校验端点 | 上行无数据,要造数或验证落库 |

### BifroMQ 插件

| File | Content | When to read |
| --- | --- | --- |
| [plugin.md](references/bifromq/plugin.md) | 认证结果、访问控制三种方式、事件与回执、额度、构建 | 改插件,查认证、ACL 或上行 |
| [deploy.md](references/bifromq/deploy.md) | 必须遵守的部署要求、配置、集群、从 3.x 升级、节点状态 | 部署、扩容、升级,节点异常 |

### 系统底座与安全

| File | Content | When to read |
| --- | --- | --- |
| [gateway.md](references/system/gateway.md) | 过滤器顺序、鉴权判定、API Key、来源地址、灰度、actuator | 401 / 403 / 503,改网关 |
| [auth.md](references/system/auth.md) | 令牌签发、登录规则、会话版本、**数据范围**、运营权限 | 改登录,会话不失效,加业务表或接口,看不到数据 |
| [multi-tenant.md](references/system/multi-tenant.md) | 切库链路、连接池建立与恢复、`@TenantLine`、建表脚本 | 切错库,加租户表 |
| [service-rpc.md](references/system/service-rpc.md) | facade 双实现、`@Lazy`、`R.timeout`、签名、1.4.x Feign | 加或排查服务间调用 |
| [platform-admin.md](references/system/platform-admin.md) | 企业开通与状态、危险接口、消息链路、文件 | 改 system / base |
| [open-platform.md](references/system/open-platform.md) | 开放网关链路、缓存刷新、密钥接口、回调 | 做开放接口,查 ISV 问题 |
| [view.md](references/system/view.md) | 大屏发布副本、平台数据、免登录分享 | 改大屏后端,分享打不开 |
| [job-scheduling.md](references/system/job-scheduling.md) | 执行器分工、示例任务风险、排查 | 任务没跑,加任务 |
| [ai-mcp-service.md](references/system/ai-mcp-service.md) | MCP 凭证过滤、下游端点归属、数据权限 | 为 MCP 改平台侧 |
| [product-configuration.md](references/system/product-configuration.md) | 产品清单、渲染、跨版本同步、MQ 路由 | 改版本号或授权 |
| [internal-api-governance.md](references/security/internal-api-governance.md) | `/inner` 规则、服务间签名、403 排查 | 服务间 403,迁接口 |
| [tdengine-script-hardening.md](references/security/tdengine-script-hardening.md) | 时序 SQL、错误收口、脚本执行治理 | 改 SQL 或脚本执行 |
| [coding-rules.md](references/coding-rules.md) | 开发硬性规范:通用规则(配置、方案、验证、提交)与后端规则(缓存、数据库、租户、权限、编码) | 改任何代码之前 |
| [build-run.md](references/build-run.md) | 源码树、构建、两版启动差异、跨仓库联动 | 编译与本地启动 |

### 视频

| File | Content | When to read |
| --- | --- | --- |
| [video.md](references/video/video.md) | 模块落点、协议能力、点播与选节点、表与任务 | 视频域上手,找代码 |
| [gb28181.md](references/video/gb28181.md) | 租户路由、注册判定、事件、录像聚合、级联 | 改信令,注册不上 |
| [media-access.md](references/video/media-access.md) | Hook 鉴权、RTSP / ONVIF 实现、部标 JT/T 1078 接入 | 接回调、部标,在线状态不对 |
| [runtime-state.md](references/video/runtime-state.md) | 设备活跃与节点离线判定、事件与通知、WebSocket | 状态、推送、告警 |
| [stream-resources.md](references/video/stream-resources.md) | SSRC、端口、会话缓存、回放下载、录像调度 | 资源泄漏,录像没落库 |
| [troubleshooting.md](references/video/troubleshooting.md) | 官网之外的现象判据、配置缺省值、日志前缀 | 部署与使用排障 |

## 相关 skill

[`thinglinks-util`](../thinglinks-util/SKILL.md)(底座实现)· [`thinglinks-web`](../thinglinks-web/SKILL.md)(控制台)· [`thinglinks-ai`](../thinglinks-ai/SKILL.md)(MCP 工具用法与服务内部)· [`thinglinks-edge`](../thinglinks-edge/SKILL.md)(现场接入)

---

> 📌 **最后核对**:2026-12-25,商业版 `298746039`(1.0.9)与开源版 `fa656ad7`(1.5.0);各篇页脚写明各自核对的部分。

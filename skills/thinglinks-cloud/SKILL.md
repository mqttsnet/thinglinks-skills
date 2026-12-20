---
name: thinglinks-cloud
description: >
  Use when developing on the ThingLinks cloud platform (com.mqttsnet.thinglinks), across its
  core domains and governance surfaces. (1) IoT: Groovy device-uplink rule scripts (规则脚本), the protocol envelope
  (head/dataBody/dataSign, cipherFlag), custom uplink TopicHandler, downlink commands via
  DeviceDownlinkFacade, thing-model, device/product cache, TDengine + device shadow, ACL / MQTT
  topic matching, WS downlink (node registry + Redis Stream), the uplink bus (DeviceEventProcessor / TopicHandler),
  scene linkage rule triggering (RuleTriggerEventConsumer, execution logs), alarms and notification
  channels, data bridging / rule integration (DataSource, DataBridge, SubscriptionSource, bridge traces),
  rule plugins, IoT SIM cards (thinglinks-card), device/product admin (CA certificates, groups, locations,
  product topics),
  产品版本发布编排 / 灰度名单 / 改绑 (publish orchestrator:FULL/CANARY/SHADOW 策略),
  设备版本切换与分布 (switchBoundProductVersion / version distribution),
  OTA 升级与物模型版本切换 (OtaModelVersionSwitcher).
  (2) System foundation: the reactive WebFlux gateway (Sa-Token auth, Nacos routing, Sentinel),
  oauth login/token (Sa-Token grant types), the system/base modules (Def* vs Base*), the
  boot/cloud Facade duality, `/inner/**` internal API governance, XXL-Job scheduling (the
  `thinglinks-job-admin` scheduler lives in its own engineering repo while the base/iot executors
  stay in cloud), and the DATASOURCE_COLUMN multi-tenant model (dynamic datasource +
  created_org_id tenant line, data scope), session-version invalidation and operator checks
  (OperationsAccess), platform and enterprise administration (tenant onboarding, applications/resources,
  dictionaries, message templates and channels, file storage), the SOP open platform (sop-gateway, ISV
  signing, @Open APIs, callbacks, northbound SDK), product manifest rendering, and Nacos/Seata deployment namespaces.
  (3) Video: the streaming platform (GB28181 SIP signalling and cascade, ONVIF, RTSP proxies,
  JT/T 1078 vehicle video with platform-side PS muxing, ZLMediaKit hooks and per-node hook credentials, device liveness). (4) Security/runtime governance: the gateway's default-deny of unregistered APIs, the Commercial service-to-service signature (X-Thinglinks-Internal-Auth), the AI/MCP service (thinglinks-ai: MCP credential filter and scopes, `/inner/mcp/**` downstream contract), TDS/TDengine SQL hardening, Groovy/SpEL/FreeMarker sandboxing,
  internal service RPC endpoints (Spring HTTP Interface on both editions; OpenFeign only in Open Source 1.4.x and earlier),
  ACL cache/runtime debugging. Trigger whenever the user mentions ThingLinks, 规则脚本, 设备上行/下行, 物模型, 设备影子, 场景联动/联动规则/告警不触发/执行日志/规则引擎, 告警通知/告警渠道/告警记录/告警没收到/钉钉·企业微信·飞书告警, 数据桥接/规则集成/数据源/订阅源/桥接日志/死信重放, 规则插件/插件实例, 物联卡/SIM 卡/运营商通道, CA 证书/SSL 双向认证/设备分组/设备位置/批量生成设备/产品 Topic, Groovy 白名单/allowed-types,
  网关/鉴权/Sa-Token, 多租户/数据范围, 会话失效/会话版本, `/inner`, 服务间调用/服务间签名/X-Thinglinks-Internal-Auth/请通过网关访问, 接口权限登记/未登记接口 403/unregisteredApis, 服务间调用/Feign/HttpExchange, 定时任务/XXL-Job/执行器/调度中心/accessToken, 开放平台/ISV/SOP/北向接口/sop-gateway, 企业开通/租户初始化/绑定管理员, 文件存储/OSS/MinIO, 消息模板/通知通道, actuator, 产品配置/版本号/Nacos/Seata, TDS/TDengine 安全, MCP/AI 服务/内部接口, Groovy 沙箱, 流媒体/GB28181/国标级联/ONVIF/RTSP/JT1078/车载视频/视频设备接入/摄像机注册不上/点播没画面, 版本发布/灰度/影子, OTA 升级/版本切换, or the
  gateway/oauth/system/base/broker/mqs/rule/link/video modules — even without saying "ThingLinks".
---

# ThingLinks Cloud Platform Development

> 适用于 ThingLinks Cloud 后端源码树；具体工作区映射见 `thinglinks-workspace`。产品身份、发行信息和版本以根目录 `.thinglinks-product.env` 为准，不从检出目录名推断。
> 开源版 1.5.0 与商业版 1.0.9 的 cloud 源码几乎一致；目前确认的差异是商业版已合入**服务间签名**（见 `security/internal-api-governance.md`）和 util 的 **Groovy 类型白名单**（见 `iot/rule-script.md`），开源版的移植在 `fix/security-sync-from-pro` 待合入。开源版 1.4.x 及以前仍是 OpenFeign + JDK 17 + util 1.0.8.x，回移代码时注意。

涉及 **ThingLinks Edge / Node-RED 现场设备接入、点表、配置引导、实例或维护**，以 [`thinglinks-edge`](../thinglinks-edge/SKILL.md) 为主；本 skill 处理其云端契约和消费链路。跨云边诊断读 [云边协同](references/iot/edge-integration.md)，只读 MCP 查询结合 `thinglinks-ai`。云端 `ProtocolEdgeAdapter` 与独立 Edge 产品是不同边界。

ThingLinks 云端是多模块平台,技术栈 **Spring Cloud(WebFlux 网关 + Sa-Token)+ BifroMQ(MQTT broker)+ Kafka + TDengine + Redis + Nacos + Vue3**,JDK 25。平台内部消息总线只用 Kafka;RocketMQ 等只作为规则数据桥接的外部目标出现。包名 `com.mqttsnet.thinglinks`。**三大应用域:系统基础 / 物联网 IoT / 流媒体 video**,references 按域分目录。

## 模块速览(按域)

### 系统基础(`references/system/`)
| 模块 | 职责 |
| --- | --- |
| `thinglinks-gateway` | WebFlux 网关:Sa-Token 认证、Nacos 动态路由、Sentinel 限流、CORS、灰度 |
| `thinglinks-oauth` | 登录/令牌(Sa-Token:验证码/密码/短信/refresh) |
| `thinglinks-system` | 平台级 `Def*` 实体(租户/用户/客户端/应用·资源/字典/区域),见 `system/platform-admin.md` |
| `thinglinks-base` | 租户级 `Base*` 业务(组织/员工/角色/字典/文件/消息/操作日志),见 `system/platform-admin.md` |
| `thinglinks-public`(common/-config) | 共享属性·MQ 路由常量·缓存 key、鉴权放行表、Mybatis 租户/数据权限拦截器、动态数据源 |
| `thinglinks-gateway` 的子模块 `thinglinks-sop-gateway-server` | 独立**开放平台网关**(Gitee SOP,ISV 签名,`:18750/api`,平台网关没有到它的显式路由),见 `system/open-platform.md` |
| `thinglinks-sop-admin` | 开放平台**管理端**:ISV 信息、接口/文档信息、系统配置、回调(`/sopadmin`,18765) |
| `thinglinks-support`(monitor / base-executor / iot-executor) | Spring Boot Admin 监控 + **XXL-Job 执行器**(调度中心在独立工程,见 `system/job-scheduling.md`) |
| `thinglinks-ai` | MCP Server:把平台与 IoT 数据以只读工具开放给外部 AI 客户端 |

### 物联网 IoT(`references/iot/`)
| 模块 | 职责 |
| --- | --- |
| `thinglinks-broker` | MQTT/WS 接入(BifroMQ 插件、ACL 鉴权、WS 端点)+ 下行传输(`DeviceDownlinkFacade`、WS 节点注册表 + Stream 投递) |
| `thinglinks-mqs` | 上行核心:bus 管道、handler 路由、规则脚本前置转换、落库 |
| `thinglinks-rule` | 规则引擎(场景联动触发与执行日志、告警与通知、数据桥接 / 规则集成、插件管理)+ Groovy 脚本管理与执行 |
| `thinglinks-link` | 设备/产品/物模型业务、缓存、下行命令构造;管理面(CA 证书、分组、位置、二维码、产品 Topic、动作记录、看板) |
| `thinglinks-card` | 物联卡:卡档案、运营商通道与分派、卡-设备登记,见 `iot/card.md` |
| `thinglinks-tds` / `sdk` / `openapi` | 时序(TDengine / ClickHouse / IoTDB)/ 北向(ISV)Java SDK / 开放 API(后两者见 `system/open-platform.md`) |

### 流媒体 video(`references/video/`)
| 模块 | 职责 |
| --- | --- |
| `thinglinks-video` | 独立视频平台:GB28181 / ONVIF / RTSP / JT/T 1078 接入,前置 ZLMediaKit/ABL,**与 IoT 模型独立** |

### 其余一级模块(存在,但本 skill 无专篇)

列在这里是为了**别把它们当成不存在** —— 要改这些模块时按当前源码来,不要套用上面三个域的约定。

| 模块 | 职责 |
| --- | --- |
| `thinglinks-view` | 可视化大屏后端:项目 / 模板 / 免登录发布访问 + MCP inner controller(18792) |
| `thinglinks-mobile` | 移动端接口:空间、空间二维码(18798) |
| `thinglinks-generator` | 代码生成器 `DefGen*`:项目 / 表 / 列(18780) |
| `thinglinks-dependencies-parent` | 依赖版本收口(含 `mcp-sdk.version` + 官方 `mcp-bom`) |

> 框架仓(`com.mqttsnet.basic.*`:协议编解码、Groovy 引擎、core 工具、租户上下文/DB 插件)见 **`thinglinks-util`** skill；前端控制台见 **`thinglinks-web`** skill。

## References Index

### 系统基础
| File | Content | When to read |
| --- | --- | --- |
| [system/architecture.md](references/system/architecture.md) | 系统基础模块图 + **boot/cloud Facade 双实现**(与 IoT 下行 Facade 同范式) | 看系统基础全貌 / 改 facade |
| [system/service-rpc.md](references/system/service-rpc.md) | **服务间调用**:两条线都是 Spring HTTP Interface 三件套(`@HttpExchange` + `@ImportHttpServices` + `@HttpServiceFallback`)、商业版服务间签名、header 透传、`@Lazy`、`R.timeout()` 语义;开源版 1.4.x 的 Feign 写法 | 加/改任何下游服务调用 |
| [system/gateway.md](references/system/gateway.md) | WebFlux 网关:过滤器链顺序、Nacos 路由、Sa-Token 鉴权、**未登记接口默认拒绝与登记方法**、Sentinel、CORS、放行表、403/401/503 速查、sop-gateway | 改网关路由/鉴权/限流;新接口 403 |
| [system/auth.md](references/system/auth.md) | Sa-Token 登录/令牌、授权类型、刷新令牌轮换、**会话版本失效**、权限来源、**运营权限 `OperationsAccess`**、网关校验 + header 信任 | 改登录/认证/权限;账号停用后会话未失效 |
| [system/multi-tenant.md](references/system/multi-tenant.md) | DATASOURCE_COLUMN:动态数据源 + `created_org_id` 列租户线 + 数据范围(无所属机构退回本人);Def* vs Base* | 改多租户/数据隔离 |
| [system/product-configuration.md](references/system/product-configuration.md) | 产品清单、版本渲染、Kafka 常量、Nacos/Seata 运行命名空间、授权与跨发行同步边界 | 改版本/产品配置/部署命名空间 |
| [system/job-scheduling.md](references/system/job-scheduling.md) | 定时任务:调度中心(独立工程 `thinglinks-job`)与两个执行器的分工、**访问令牌必填**、全部 JobHandler 清单、注册不上/调不动的排查顺序 | 任务没跑、加定时任务、改缓存刷新 |
| [system/platform-admin.md](references/system/platform-admin.md) | 平台与企业管理:Def*(默认库)vs Base*(租户库)边界与例外、企业状态机与「审核/initData→建库→各服务连池→启用→绑定管理员→员工登录」、应用/资源/接口与企业授权记录、字典参数覆盖、消息模板与通道、「接口日志」实为通道日志、操作/登录日志、文件存储 `FileServerProperties`(五种类型、LOCAL 需 nginx)、排查 | 开通企业/绑定管理员、开通后登录失败或缺菜单、改应用资源授权、发消息通知、配文件存储、找 Def*/Base* 表在哪个库 |
| [system/open-platform.md](references/system/open-platform.md) | 开放平台(SOP):sop-gateway(18750 `/api`)验签顺序与 Dubbo 泛化调用、ISV 签名算法、开 ISV/密钥/权限组、`@Open` 注册会覆盖管理端改动、缓存刷新坑、回调通知与重试、Dubbo 通道无认证、北向 SDK 用法、错误码排查 | 第三方/ISV 接北向接口;新增开放接口;验签失败/无权限/回调收不到 |
| [system/ai-mcp-service.md](references/system/ai-mcp-service.md) | AI 服务(MCP)接入链路:网关凭证过滤器与 header 重写、凭证作用域、下游 `/inner/mcp/*` 专用 controller、`XxxMcpResultVO`/Converter 分层、数据权限显式开 | 为 MCP 加下游接口 / 改凭证链路 |

### 安全治理
| File | Content | When to read |
| --- | --- | --- |
| [security/internal-api-governance.md](references/security/internal-api-governance.md) | `/inner/**` 内部 RPC、下游信任 header 的两层防线、**商业版服务间签名**(`X-Thinglinks-Internal-Auth`、密钥与轮换、本机生成签名头)与 403 排查、AnyUser→Inner 迁移检查 | 改内部接口/内部调用路径/网关放行表;直连服务 403 / 服务间调用被拒 |
| [security/tdengine-script-hardening.md](references/security/tdengine-script-hardening.md) | TDengine SQL `${}`/`#{}` 边界、TdsSqlGuard、Groovy/SpEL/FreeMarker 沙箱 | 修 TDS 注入/脚本表达式执行风险 |

### 物联网 IoT
| File | Content | When to read |
| --- | --- | --- |
| [iot/rule-script.md](references/iot/rule-script.md) | Groovy 上行前置转换:执行位置(rule 服务现编译执行)与沙箱(商业版类型白名单)、脚本按产品版本绑定、输出契约、注入变量、范式、调试、自检 | 写/改规则脚本 |
| [iot/protocol-envelope.md](references/iot/protocol-envelope.md) | 信封 head/dataBody/dataSign、cipherFlag、加签、序列化坑 | 构造/解析平台报文 |
| [iot/topic-handler.md](references/iot/topic-handler.md) | 自定义上行 `TopicHandler`:`topicPattern()` 正则 + `handle()` | 厂商私有 topic 走 Java 链路 |
| [iot/uplink-pipeline.md](references/iot/uplink-pipeline.md) | bus 管道全链路(consumer→dispatcher→stage→processor→handler) | 看懂/改上行链路 |
| [iot/downlink-command.md](references/iot/downlink-command.md) | 下行两层(业务构造 + `DeviceDownlinkFacade` 协议派发)、**子设备命令经父网关**(业务目标 / 接收方分离)、buildResponse、单次序列化、OTA | 写设备下行命令 |
| [iot/ws-downlink-broadcast.md](references/iot/ws-downlink-broadcast.md) | WS 下行:Redis 节点注册表 + 每节点一条 Stream 定向投递(`WsDeviceClusterHolder`)、会话 TTL / 心跳、越权门 `WsTopicOwnership`、网关接入路径 | 改 WS 下行/多节点会话/WS 设备接不上 |
| [iot/scene-linkage.md](references/iot/scene-linkage.md) | 场景联动:设备事件 → `RuleTriggerEventConsumer`、触发索引与缓存(**新规则对持续上报的设备不生效**的已知缺陷)、条件类型、五道闸(防抖/持续时长/边沿/冷却/生效窗口)、动作(COMMAND/ALERT)、执行日志、清理任务、"规则不触发"排查 | 改/排查联动规则、告警触发、执行日志 |
| [iot/rule-alarm.md](references/iot/rule-alarm.md) | 告警与通知后端:告警规则 / 渠道(钉钉·企业微信·飞书·站内信)配置校验、ALERT 动作→告警记录→通知发送、模板变量与预览、记录处理与 EDGE 自动结单、"告警没收到"排查 | 配告警渠道 / 模板、告警有记录没消息、告警刷屏或不结单 |
| [iot/data-bridge.md](references/iot/data-bridge.md) | 数据桥接 / 规则集成:与 util databridge SPI 的分工、数据源 / 桥接规则 / 订阅源三表与启停约束、出站(mqs 开关、匹配、限流 / 重试 / 死信、Groovy 转换)、入站(tenantId 映射、HTTP 入站验签)、执行轨迹与重放、清理任务 | 配置或排查数据桥接、第三方收不到数据、订阅源 / HTTP 入站不生效 |
| [iot/rule-plugin.md](references/iot/rule-plugin.md) | 规则插件:open-exp 插件包(不是 pf4j)、插件 / 实例 / 映射 / 心跳四表、安装请求发往实例 `/inner/ruleOpen/installPlugin`、商业版只给 Nacos 注册的规则实例签名 | 安装插件失败(403)、插件实例登记、改插件管理 |
| [iot/thing-model.md](references/iot/thing-model.md) | 物模型 services/properties/datatype/enumlist、版本发布建表 | 对齐字段/类型、版本发布 |
| [iot/product-version-publish.md](references/iot/product-version-publish.md) | 发布编排:FULL/CANARY/SHADOW 策略、灰度名单(去百分比)、整条记录幂等 rerun 重试、灰度期 previousFullVersionNo | 改发布编排/灰度/影子改绑/重试 |
| [iot/ota.md](references/iot/ota.md) | OTA 升级包 `product_version_no` 目标版本 + `OtaModelVersionSwitcher` 双触发迁绑;设备版本切换/分布原语(switchBoundProductVersion / countDeviceVersionDistribution);**任务节奏与已知缺陷**(5 分钟一轮、「全部设备」圈不到、任务删不掉、失败不自动重发、版本提前改写) | 改 OTA 切版本 / 设备改绑原语 / 版本分布;OTA 任务不动或结果不对 |
| [iot/cache.md](references/iot/cache.md) | LinkCacheDataHelper / DeviceCacheVO / ProductCacheVO / productModel | handler/脚本里取缓存 |
| [iot/device-data.md](references/iot/device-data.md) | DeviceDataProcessingService 落库:TDengine 超表/子表 + 设备影子 | 落库流程、子表排查 |
| [iot/acl-topic-match.md](references/iot/acl-topic-match.md) | ACL 在 BifroMQ 插件内判定(打包默认关闭、元数据优先、HTTP 回退、结果缓存)+ 两套 matcher(`#`、前导 `/` 规则);handler 路由是 Java 正则 | topic 匹配 / ACL 断连 |
| [iot/device-access.md](references/iot/device-access.md) | 设备接入:连接鉴权 / ACL 端点、clientId·凭证派生、WS/MQTT 接入、上行 topic→handler、上行帧、**子设备在线状态与标识规则** | 接设备 / 模拟上行测试 / 网关子设备离线或数据丢失 |
| [iot/device-product-admin.md](references/iot/device-product-admin.md) | 设备 / 产品管理面:CA 证书(SSL 认证、吊销、客户端证书包、SSL 测试器)、设备分组 / 位置、二维码、批量造设备、产品 Topic(基础 Topic 重建)、设备动作记录、看板计数、缓存刷新 / 连接状态同步 inner 接口 | 设备证书连不上、管分组 / 位置 / Topic、批量造数、看板对不上、在线状态不准 |
| [iot/card.md](references/iot/card.md) | 物联卡:卡档案 / 运营商通道 / 卡-设备登记、运营商分派(三家策略)、`/cardSimOpen` 需登录(`carrierQuery` / `carrierOperate`)、无同步任务、已知缺陷 | 改物联卡、对接运营商、排查卡查询 / 变更失败 |
| [iot/edge-integration.md](references/iot/edge-integration.md) | Edge 网关/子设备身份、绑定版本、数据/状态/命令 Topic、Cloud 落库及独立回执记录边界;**Edge `main` / 1.0.2 镜像拒收带 `commandIdentification` 的命令,`dev`(PR #19)已修**;结合只读 MCP | 现场设备经 Edge 上云、云边数据/在线状态/回执不一致、Cloud 下发了 Edge 没执行 |
| [iot/extension-points.md](references/iot/extension-points.md) | 上行三层扩展(DeviceEventProcessor / TopicHandler / 规则脚本)+ bus SPI | 给平台加动作/旁路/topic |
| [iot/troubleshooting.md](references/iot/troubleshooting.md) | 4 道关排查 + 常见错误对照 + 日志锚点 | 上行不生效/影子无数据/脚本报错 |
| [iot/testing.md](references/iot/testing.md) | 测试 playbook:下发(`sendMqttCustomMessage`/`dispatch`)、脚本调试(`transformDebug`)、影子/TDengine/指令记录校验、端到端流 | 测试上下行 / 验证落库 |
| [iot/runtime-debugging.md](references/iot/runtime-debugging.md) | 连接认证 vs ACL、命令响应闭环、调试历史、路径/运行时定位 | 调运行时连接/ACL/命令响应/调试台问题 |

### 流媒体 video
| File | Content | When to read |
| --- | --- | --- |
| [video/video.md](references/video/video.md) | 总览:模块拆分与放置判据、**多协议 SPI + 能力位**(GB28181 / ONVIF / RTSP / JT1078,无 ISUP)、表/缓存基线、定时任务两处、**多副本约束**(独立可达地址、JT1078 单副本)、多租户 | 视频域上手/找东西放哪/部署多副本 |
| [video/gb28181.md](references/video/gb28181.md) | 信令层:**SIP 租户路由**、transmit 管线(query/response/notify/control)、**信令事件体系(18 类事件)**、cmd、会话/SSRC、版本与厂商适配、**级联上级请求授权**、语音对讲 | 改信令处理/加联动 listener/级联 |
| [video/media-access.md](references/video/media-access.md) | ZLM hook 与**每节点 Hook 凭据**、stream/record(云端 + 设备端录像、截图)、**RTSP / ONVIF / JT1078** 接入细节与封装陷阱、**ONVIF/RTSP 设备在线状态**(代理流到达 + 分片探测) | 接媒体回调/新协议/1078 没画面/设备一直显示在线 |
| [video/runtime-state.md](references/video/runtime-state.md) | 在线状态:设备 `updateDeviceLiveness` 唯一入口 + **HLC CAS**、通道联动、保活超时公式、媒体节点「hook 只写在线 / 离线只认探测」、事件分层地图、WebSocket 集群推送 | 状态显示不对/加状态联动/改前端推送 |
| [video/stream-resources.md](references/video/stream-resources.md) | 媒体资源:**SSRC 池**(编号规则)、RTP 收发端口、SSRC 事务与流信息的缓存结构、Hook 订阅、断流恢复、回放/下载准入、录像计划/上传/补传/清理 | 点播资源泄漏/SSRC 耗尽/录像没落库 |
| [video/device-onboarding.md](references/video/device-onboarding.md) | **设备接入指南**:平台侧前置(媒体节点、可达地址),GB28181 / RTSP / ONVIF / JT1078 各自的**设备侧填什么、平台侧建什么**(对应控制台字段)、注册 / 鉴权每一步的判据、验收步骤 | 协助用户接入摄像机 / NVR / 下级平台 / 车载终端 |
| [video/troubleshooting.md](references/video/troubleshooting.md) | **用户问题排查**:按阶段(平台就绪 / 注册上线 / 通道 / 点播 / 回放录像 / 云台对讲推送)的现象 → 判据、四段单向链路、配置清单、运维接口、日志锚点、Redis 门禁用例 | 注册不上/没通道/没画面/录像不录/部署排障 |

> **协助用户接入设备、排查使用问题**:先读 `video/device-onboarding.md` 确认用户卡在哪一步、各项填得对不对,再按 `video/troubleshooting.md` 的阶段对照现象。给用户的说法以控制台字段名为准。

### 通用
| File | Content | When to read |
| --- | --- | --- |
| [build-run.md](references/build-run.md) | 编译(JDK 25、先装 Util 再构建 Cloud)、模块/跨仓库依赖、必填环境变量、本地直连服务端口为何 403、提交规范 | 构建、本地起服务、跨仓库改动 |

## 系统基础硬约定(反幻觉,细节见 `system/*` / `security/*`)

- 网关对**未登记的接口一律 403**,租户管理员也一样;没有 `notConfigUriAllow` 这类开关。新接口要登记资源接口,见 `system/gateway.md`。
- 下游上下文只来自网关已验证的会话;客户端自带的身份头会被清掉,`TenantId` 与会话租户不一致直接 403。代码里没有 `TEST_TOKEN` 旁路。
- 商业版绕过网关直连服务端口返回 403「请通过网关访问」是**预期行为**,不是 bug;开源版 1.5.0 尚未合入签名(待合入 `fix/security-sync-from-pro`)。
- 两条线都不是 Feign;往开源版 1.4.x 回移代码才要改回 `@FeignClient`。
- 执行器与调度中心的 `XXL_JOB_ACCESS_TOKEN` 必须两端都配且相同,空值启动即失败。
- 网关返回的 401 消息恒为「请重新登录」(会话版本失效与令牌过期同为 code 11013),按 code 判断,不要按文案。权限表取不到时是 503「鉴权服务不可用」,不是 403。
- 网关与开放平台网关**自身**的 `/actuator/**` 目前匿名可达(含 shutdown),修复待合入(商业版 `hotfix/2026.12-gateway-actuator-auth`、开源版 `fix/gateway-hotfix-from-pro`);部署层必须挡住。业务服务的 actuator 要求 Basic 认证,缺 `ACTUATOR_USERNAME/PASSWORD` 启动即失败。
- `OperationsAccess` 只管企业 `updateStatus` / `initData` 与规则脚本发布/调试;删企业(`/deleteAll` 会删租户库)、`/ds/remove` 等只靠权限码保护。

## 物联网核心:上行 / 下行 + 硬约定

> 系统基础的关键约束(令牌仅网关校验、下游信任 header;DATASOURCE_COLUMN 切库+列过滤;Sa-Token 非 JWT;`/inner/**` 只服务间调用)见上节与 `system/*`、`security/*`;视频(独立平台、不走总线)见 `video/video.md`。下面是**最易踩坑的 IoT 上下行**。

产品身份与 Cloud/Util 版本只改 `.thinglinks-product.env` 后走 `product-config.sh`;Kafka topic 与 Consumer Group 是代码里的固定常量,不从清单派生;`NACOS_NAMESPACE` / `SEATA_NAMESPACE` 是独立的部署变量。详见 `system/product-configuration.md`。

- **上行**:设备 PUBLISH → BifroMQ(认证/ACL 插件)→ 事件采集插件 DISTED 事件 → Kafka `mqtt.distribution.completed.topic`(WS 由 broker 端点直接投 Kafka)→ `*KafkaInboundConsumer` → `BusPipelineDispatcher` → 边缘适配器归一 → `DeviceBizDispatchStage` → `DeviceEventDispatcher` → `DevicePublishProcessor` →(规则脚本前置转换 `InboundScriptTransformer`)→ `TopicHandlerFactory` 按 topic 正则路由 → handler → `DeviceDataProcessingService` 落 TDengine + 设备影子。
- **下行**:业务层 `buildCommandMessage`(序列化一次)→ `ProtocolMessageAdapter.buildResponse` → 传输层 `DeviceDownlinkFacade.dispatch(DownlinkCommand)`(boot 直调 / cloud 走内部 HTTP 调用)→ `DeviceDownlinkDispatchService` 按协议选 sender(MQTT→BifroMQ / WS→注册表定位节点 + Redis Stream 定向投递 / TCP 占位)。设备回执靠下发体里的 `commandIdentification` 关联,不是 `head.mid`。OTA 直接调 MQTT/WS 发送,不走 `DeviceDownlinkFacade`。

### ⚠️ IoT 硬约定(反幻觉,细节见 `iot/*`)
- 规则脚本 `payload` **必须 `JSON.toJSONString(...)` 返回**(否则 `LampJacksonModule` 把 Long 序列化成 String → 下游 `String cannot be cast to Long`)。
- `mid` 用 `SnowflakeIdUtil.nextLong()`(数值),**不要** `nextId()`(返回 String)。
- 脚本时间格式化用 `new SimpleDateFormat(...)`,**不要** `new Date().format(...)`(Groovy 引擎无该扩展)。
- 上行明文信封 `cipherFlag=0`;`dataSign` 字段必须存在,空串表示不校验,非空就按 `sha256Hex(timeStamp:signKey)` 校验(与 cipherFlag 无关,不覆盖报文体);平台下行总会计算 dataSign。dataBody 是 JSON **对象**不是转义串。
- 下行命令**只序列化一次**(`buildCommandMessage` 已 `toJSONString`,别再 `.map(JSON::toJSONString)`)。
- 插件开启 ACL 时(打包默认 `acl.enabled: false`),发布主题要被放行(默认 `/#` 需**前导 `/`**),否则 broker 断连。
- 转换命中三要素:**渠道 + 版本(=设备绑定版本)+ 主题模式**,缺一不命中(调试台不校验这三项);设备没有绑定版本时一律不命中;WS 非信封帧的 topic 兜底为 `#`。
- 规则脚本按产品版本绑定,发布新版本时平台**不复制**脚本,要在新版本下重建。
- 商业版脚本受类型白名单约束(补类型在 rule 服务配 `thinglinks.groovy.engine.security.allowed-types`);开源版 1.5.0 仍是黑名单(待合入)。脚本运行期异常和超时不打日志、直接透传原消息。
- `thinglinks.mqs.bridge.enabled=false` 会同时停掉 RAW / THING_MODEL 设备事件,场景联动跟着停。
- 上行失败记录直接投 `<topic>.DLT` 后照常提交位点,不是"不 ACK 重试"。
- 告警层不去重,只有 EDGE 触发模式会自动结单。
- 联动新规则对持续上报的设备不生效(停报 5 分钟以上或删索引桶);条件组之间的「或」、「介于」、「持续 N 秒」当前都不起作用,见 `iot/scene-linkage.md`「当前版本限制」。
- 脚本在线调试默认关闭(`THINGLINKS_SCRIPT_DEBUG_ENABLED=false`),调试与保存/编辑/复制都要求受信运营企业(`mockDebug` 是权限码,不是接口;调试接口是 `/mqs/transform/debug` 与 `/rule/groovyScript/runDirectCompile`),见 `system/auth.md`。
- 商业版测试、BifroMQ 认证回调、ZLM hook 一律经网关;直连服务端口会 403。
- 数值属性(int / decimal)的 `min` / `max` 必填。
- 自定义 `TopicHandler` 写库失败**要外抛**,吞掉异常会让消息被确认、数据静默丢失。

## Assets

`assets/rule-script/` — 规则脚本骨架(复制即改):`01-data-report`(单服务改名)/ `02-multi-service`(多服务 + config)/ `03-non-json`(文本/十六进制)。
`assets/diagrams.md` — 上行 / 下行 / WS 下行 / 请求入口与服务间签名 四张 Mermaid 架构图(GitHub 直接渲染)。

## 相关 skill

- **[`thinglinks-edge`](../thinglinks-edge/SKILL.md)** — 现场协议接入、点表与模板配置、云边排障、命令执行及实例维护。
- **[`thinglinks-util`](../thinglinks-util/)** — 协议编解码、Groovy 引擎、HLC、core 工具、租户上下文/DB 插件的**实现**(`com.mqttsnet.basic.*`)。
- **[`thinglinks-web`](../thinglinks-web/)** — 前端控制台 / 规则脚本调试面板 / 物模型编辑。
- **[`bifromq-plugin`](../bifromq-plugin/)** — broker 侧 ACL/认证 + 事件采集(IoT 上行的源头,喂 mqs)。
- **[`thinglinks-ai`](../thinglinks-ai/)** —— MCP 工具怎么选怎么串、回答边界与排查工作流;以及 `thinglinks-ai` 模块内部怎么加工具。

---

> 📌 **最后核对**：2026-12-19，system / security / iot / video / build-run / diagrams 全部对照商业版 `thinglinks-cloud-pro-datasource-column`（`feature/2026.12-feature-syncCode`，1.0.9）与开源版 monorepo `thinglinks-cloud`（`feature/202612_v1.5`，1.5.0 发布候选）。
> 类名、包名和配置契约随版本演进，落地前核对当前源码 `com.mqttsnet.thinglinks.*` 与根目录产品清单；
> **两条线代码基本一致，差异主要是商业版的服务间签名与 Groovy 类型白名单**（开源版移植待合入）；已提交未合入的 hotfix 见 `thinglinks-workspace` §2；开源版 1.4.x 及以前是 Feign / JDK 17 / util 1.0.8.x，动手前先确认版本。

# 架构图(Mermaid)

GitHub 可直接渲染。文字版细节见对应 reference;此处只给"一眼看全貌"的图。

> 核对基线 2026-12-19:商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)与开源版 monorepo `feature/202612_v1.5`;
> 图中类名逐个在两版源码中核对过(`ProtocolMessageAdapter` 在 util `thinglinks-protocol-starter`)。

## 上行链路(设备 → 影子/时序)

> 细节:`references/iot/uplink-pipeline.md`、`references/iot/rule-script.md`、`references/iot/device-data.md`

```mermaid
flowchart LR
  D[设备 PUBLISH] --> B[BifroMQ broker<br/>ACL 鉴权]
  B --> K[(Kafka)]
  K --> C["*KafkaInboundConsumer"]
  C --> DP[BusPipelineDispatcher]
  DP --> AD[边缘适配器归一]
  AD --> ST[DeviceBizDispatchStage]
  ST --> ED[DeviceEventDispatcher]
  ED --> PP[DevicePublishProcessor]
  PP --> RS["规则脚本前置转换<br/>InboundScriptTransformer"]
  RS --> TH["TopicHandlerFactory<br/>按 topic 正则路由"]
  TH --> H["DeviceDatasHandler 等"]
  H --> DD[DeviceDataProcessingService]
  DD --> TD[(TDengine 超表/子表)]
  DD --> SH[(设备影子)]
```

## 下行链路(业务构造 → DeviceDownlinkFacade → broker)

> 细节:`references/iot/downlink-command.md`

```mermaid
flowchart TB
  subgraph 业务层
    BC[buildCommandMessage<br/>序列化一次] --> BR[ProtocolMessageAdapter.buildResponse]
    BR --> TP[拼下行 topic]
    TP --> DC[DownlinkCommand]
  end
  DC --> F[DeviceDownlinkFacade.dispatch]
  F -->|boot 单体| DS[DeviceDownlinkDispatchService]
  F -->|cloud 微服务| FE["DeviceDownlinkApi<br/>→ thinglinks-broker-server"]
  FE --> CT[DeviceDownlinkController] --> DS
  DS -->|MQTT| MS[MqttDownlinkSender] --> MB[MqttBrokerService] --> BF[BifroMQ /pub]
  DS -->|WEBSOCKET| WSS[WebSocketDownlinkSender] --> WB[WebSocketBrokerService] --> WC["WsDeviceClusterHolder<br/>本节点直推 / Redis Stream 定向投递"]
  DS -->|TCP| TS[TcpDownlinkSender 占位]
```

## WS 下行定向投递(任意节点 → 持有节点 → 客户端)

> 细节:`references/iot/ws-downlink-broadcast.md`。跨节点走 Redis 注册表 + 每节点一条 Stream(`thinglinks-websocket-ext` 的 `cluster` 包),**不是 MQ 广播**。

```mermaid
flowchart TB
  P[任意 broker 节点 publishMessage] --> OC{在线?<br/>WsDeviceSessionRegistry.isOnline}
  OC -->|否| X[throw 设备不在线]
  OC -->|是| EN[编码一次 WS 帧]
  EN --> LK["WsDeviceClusterHolder.push<br/>WsNodeRegistry 查目标节点(Redis,带 TTL 续期)"]
  LK -->|目标含本节点| L["publishLocal<br/>WebSocketSubject.Holder ► 客户端"]
  LK -->|目标是其他节点| ST[("Redis Stream<br/>键含目标 nodeId")]
  ST --> C[目标节点 WsStreamConsumer] --> L2["publishLocal ► 客户端<br/>本地无会话 → 丢弃(best-effort)"]
```

## 请求入口与服务间签名(网关 → 服务 → 服务)

> 细节:`references/system/gateway.md`、`references/system/auth.md`、`references/security/internal-api-governance.md`。标「商业版」的两步开源版 1.5.0 没有(待合入开源版 `fix/security-sync-from-pro`)。
> MCP 请求过了凭证过滤器后,`TokenContextFilter` 见到已验证标记直接放行;`/inner/**` 在鉴权第一步就被拒。开放平台(ISV)不走这张图,见 `references/system/open-platform.md`。

```mermaid
flowchart TB
  subgraph GW["thinglinks-gateway-server :18760"]
    T[TraceFilter] --> MQ{"MCP 路径?"}
    MQ -->|是| MF["McpCredentialFilter<br/>凭证 → 身份头"]
    MQ -->|否| TC["TokenContextFilter<br/>清掉客户端自带身份头"]
    MF --> AU
    TC --> AU["AuthenticationSaInterceptor<br/>inner 拒绝 → 会话重建身份头 → URI 授权(未登记即拒)"]
    AU --> LB[灰度负载均衡选实例]
    LB --> IA["InternalAuthGatewayFilter(商业版)<br/>写 X-Thinglinks-Internal-Auth"]
  end
  IA --> S1["thinglinks-*-server<br/>InternalAuthFilter 验签(商业版)<br/>→ HeaderThreadLocalInterceptor → ContextUtil"]
  S1 -->|"HTTP Interface<br/>透传 header + 签名"| S2["其他平台服务 /inner/**"]
  D[绕过网关直连服务端口] -.->|"无签名 → 403(商业版)"| S1
```

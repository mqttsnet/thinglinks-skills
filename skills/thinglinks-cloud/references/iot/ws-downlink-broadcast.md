# WS 设备会话与下行投递(注册表 + Redis Stream)

> 官网:[WebSocket 设备接入](https://thinglinks.mqttsnet.com/develop/access/websocket.md)、[实时推送与集群](https://thinglinks.mqttsnet.com/develop/backend/websocket.md)。本篇只写官网没有的代码细节。

文件名沿用旧称:现在按节点定向投递,不是广播,也不依赖 RocketMQ。

## 类

| 类 | 模块 | 职责 |
| --- | --- | --- |
| `DeviceOpenAccessProtocolWebSocketHandler` | broker-controller `broker.ws.endpoint` | `TextWebSocketHandler`,别改回 `@ServerEndpoint`(并发握手会互相覆盖凭据) |
| `WsDeviceHandshakeInterceptor` | 同上 | 把凭据写进每连接的 session 属性(query 参数;商业版优先读 `Authorization: Basic` 请求头) |
| `WsDeviceSessionRegistry` | broker-biz `broker.common.session` | Redis 会话信息,只回答「在不在线」 |
| `WsDeviceClusterHolder` / `WebSocketBrokerServiceImpl` / `WsHeartbeatTimeoutChecker` | broker-biz `broker.ws.*` | 登记与 `push`;`publishMessage` / `publishLocal`;30s 扫描超时并续会话 TTL |
| `WsClusterPusher` / `WsNodeRegistry` / `WsStreamConsumer` / `WsRegistryRenewer` | `thinglinks-websocket-ext` `common.ws.cluster` | 通用集群组件;`RedisStreamOps` 在 util `thinglinks-cache-starter` |
| `DeviceConnectionService`(商业版) | broker-biz `broker.connection` | 查在线、断开时 WebSocket 和 MQTT 一起处理,新代码用它 |

socket 本身在 `WebSocketSubject.Holder`(单节点内存)。

## 流程要点

- 走网关接入。建连回调里**同步**认证(`authMode=0`、`protocolType=WEBSOCKET`),别改成异步,否则连上就发的第一帧会丢;成功后顶掉**本节点**的旧连接(先发 KICK)→ 本地注册 → 集群登记 → Redis save → Kafka CONNECT。
- 关闭时 `removeIfChannel` 只删本连接;曾认证过才投 DISCONNECT / HEART_TIMEOUT / KICKED。平台主动断开也是 KICKED,`kickReason=FORCED_BY_PLATFORM`,顶替是 `DUPLICATE_CONN`(设备仍在线)。
- 商业版上下线事件在 Kafka 不可用时排队重试最多 10 分钟(`WsDeviceEventPublisher`);数据和心跳只发一次。
- 下行:`isOnline` 否则抛「设备不在线」→ 编码 → 查节点注册表:本节点直推,其他节点 `XADD` 到它的 Stream;**注册表为空仍尝试本地**。
- 平台 topic 的设备段必须是连接设备自己,否则丢弃,日志 `[ws-acl] 拒绝越权上行`;私有 topic / `#` 放行。商业版再过一遍访问控制(见 [acl-topic-match.md](acl-topic-match.md)),连接地址带 `debug=1` 时会把拒绝原因发回客户端。
- 上行帧只刷本地心跳时间,Redis 续期由扫描统一写。业务帧进 Kafka `websocket.distribution.completed.topic`,与 MQTT 同一链路。

## 键与参数

| 项 | 值 |
| --- | --- |
| 会话信息 | `{prefix}:{tenantId}:broker:def_ws_session:id:obj:{clientId}`,TTL 90s |
| 节点注册表 | `{prefix}:{tenantId}:broker:ws.command.downlink:node:string:{clientId}` → Set<nodeId>,TTL 90s,每 30s 重写 |
| 节点 Stream | `{prefix}:broker:ws.command.downlink:stream:{nodeId}`(无租户段),组 `ws-push`,`MAXLEN≈1000`;商业版 TTL 10 分钟,每分钟续 |
| nodeId | `服务名@IP:端口`;随机端口时 `local-<uuid>`。多台服务器用 Docker 部署时容器 IP 可能相同,商业版要配 `spring.cloud.nacos.discovery.ip`,标识变成 `服务名@注册IP/容器IP:端口` |
| 参数 | `thinglinks.ws.heartbeat.check-interval-ms` 默认 30000,**改了要重启**;`timeout-ms` 90000,可热调;文本帧上限 `thinglinks.ws.max-text-message-size` 32768,超了以 1009 断开 |

## 排查

| 现象 | 原因 |
| --- | --- |
| 连接地址的租户与 clientId 后缀不一致 | 商业版拒绝连接(日志 `[ws] 拒绝连接`);开源版 1.5.0 下行报设备不在线(日志 `[ws] 租户口径不一致`) |
| `Local ws session not found` | 注册表过期、设备刚迁走,或只有会话信息没有注册项时落到非持有节点 |
| 重启后收到迟到命令 | Stream 消费后无论成败都 ACK、不重试;异常退出时没消费的消息留着,nodeId 不变就会补投(商业版只留 10 分钟;正常停机会删) |
| `[ws-cluster] 投递失败` / `消息处理失败` | 目标节点的 Stream 不存在或 `XADD` 失败 / 消费侧异常 |

---

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

# WS 设备会话与下行投递(注册表 + Redis Stream)

> 官网:[WebSocket 设备接入](https://thinglinks.mqttsnet.com/develop/access/websocket.md)、[实时推送与集群](https://thinglinks.mqttsnet.com/develop/backend/websocket.md)。本篇只写官网没有的代码细节。

文件名沿用旧称:开源版 1.4.x 及以前是 RocketMQ `BROADCASTING` 全节点扇出,1.5.0 / 商业版 1.0.9 改为按节点定向投递,不再依赖 RocketMQ(`mqs-entity` 残留的 `WsCommandBroadcastEvent` 没有消费者)。

## 类

| 类 | 模块 | 职责 |
| --- | --- | --- |
| `DeviceOpenAccessProtocolWebSocketHandler` | broker-controller `broker.ws.endpoint` | `TextWebSocketHandler`(不是 `@ServerEndpoint`,其 userProperties 并发握手会互相覆盖凭据) |
| `WsDeviceHandshakeInterceptor` | 同上 | 把 query 凭据写进每连接的 session 属性;认证在建连回调里做,不在握手阶段 |
| `WsDeviceSessionRegistry` | broker-biz `broker.common.session` | Redis 会话信息,只回答「在不在线」 |
| `WsDeviceClusterHolder` / `WebSocketBrokerServiceImpl` / `WsHeartbeatTimeoutChecker` | broker-biz `broker.ws.*` | 登记与 `push`;`publishMessage` / `publishLocal`;30s 扫描超时并续会话 TTL |
| `WsClusterPusher` / `WsNodeRegistry` / `WsStreamConsumer` / `WsRegistryRenewer` | `thinglinks-websocket-ext` `common.ws.cluster` | 通用集群组件;`RedisStreamOps` 在 util-pro `thinglinks-cache-starter` |
| `WsTenantResolver` / `WsTopicOwnership` | broker-biz `broker.ws.session` | 租户:路径段优先,缺失取 `@租户`;上行越权门 |

socket 本身在 `WebSocketSubject.Holder`(单节点内存)。

## 流程要点

- 建连回调里**同步**认证(`authMode=0`、`protocolType=WEBSOCKET`),所以「连上就发一帧」不会丢;成功后顶旧连接(先发 KICK)→ 本地注册 → 集群登记 → Redis save → Kafka CONNECT。
- 关闭时 `removeIfChannel` 只删本连接;曾认证过才投 DISCONNECT / HEART_TIMEOUT / KICKED。
- 下行:`isOnline` 否则抛「设备不在线」→ 编码 → 查节点注册表:本节点直推,其他节点 `XADD` 到它的 Stream;**注册表为空仍尝试本地**。
- 越权丢弃日志 `[ws-acl] 拒绝越权上行`;私有 topic / `#` 放行。
- 上行帧只刷本地心跳时间,Redis 续期由扫描统一写。业务帧进 Kafka `websocket.distribution.completed.topic`,与 MQTT 汇到同一链路。

## 键与参数

| 项 | 值 |
| --- | --- |
| 会话信息 | `{prefix}:{tenantId}:broker:def_ws_session:id:obj:{clientId}`,TTL 90s |
| 节点注册表 | `{prefix}:{tenantId}:broker:ws.command.downlink:node:string:{clientId}` → Set<nodeId>,TTL 90s,每 30s 重写 |
| 节点 Stream | `{prefix}:broker:ws.command.downlink:stream:{nodeId}`(无租户段),组 `ws-push`,`MAXLEN≈1000` |
| nodeId | `服务名@IP:端口`;随机端口时 `local-<uuid>` |
| 参数 | `thinglinks.ws.heartbeat.check-interval-ms` 默认 30000,**改了要重启**(`timeout-ms` 可热调);二进制帧上限 `thinglinks.ws.max-binary-message-size` 8192 |

## 排查

| 现象 | 原因 |
| --- | --- |
| 明明在线却报设备不在线 | 认证返回的租户与路径段不一致(日志 `[ws] 租户口径不一致`),会话按路径段建 |
| `Local ws session not found` | 注册表过期、设备刚迁走,或只有会话信息没有注册项时落到非持有节点 |
| 重启后收到迟到命令 | Stream 消费后无论成败都 ACK、不重试;异常退出时 Stream 保留,固定端口重启后 nodeId 不变,积压消息会补投(正常停机会删) |
| `[ws-cluster] 投递失败` / `消息处理失败` | `XADD` 返回 null / 消费侧异常 |

两版都走网关;商业版直连 broker 端口握手会 403(只认网关签名)。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(两版 broker / websocket-ext / common 一致),官网比对 2026-12-22。

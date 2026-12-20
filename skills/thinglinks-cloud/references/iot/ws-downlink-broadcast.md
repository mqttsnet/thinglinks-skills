# WS 下行投递 + 设备会话(集群注册表 + Redis Stream 定向投递)

`thinglinks-broker` 的设备 WebSocket 接入、会话管理与下行投递。**现在是「Redis 注册表 + 每节点一条 Stream」定向投递**(`WebSocketBrokerServiceImpl.publishMessage` → `WsDeviceClusterHolder.push`,`WebSocketBrokerServiceImpl.java:78`):谁持有连接就只投给谁。商业版 1.0.9 / 开源版 1.5.0 两版一致;开源版 1.4.x 及以前是 RocketMQ `BROADCASTING` 全节点扇出(`WsCommandDownlinkListener` / `WsHeartbeatSyncListener`),现已删除,MQ 命名空间派生的 WS topic / 消费组也随之移除(文件名沿用旧称)。

## 核心理念(先记这三条)

- **socket 只在一个节点的内存里**:`WebSocketSubject.Holder`(`clientId → WebSocketSubject`,内含 `WebSocketSession`)。
- **Redis 里有两份不同用途的数据**,别混:
  - 会话信息 `WsDeviceSessionInfo`(`WsDeviceSessionRegistry`)—— 只回答「设备全局在不在线」,下行前拦截用;
  - 节点注册表 `WsNodeRegistry`(`clientId → Set<nodeId>`)—— 回答「连接在哪个节点」,下行路由用。
- **下行 = 查注册表 → 本节点直推 / 其它节点各投一条 Stream**。每个节点只消费自己的 Stream,不需要再判断归属。

## 类 / 职责

| 类 | 模块 / 包 | 职责 |
| --- | --- | --- |
| `DeviceOpenAccessProtocolWebSocketHandler` | broker-controller `broker.ws.endpoint` | Spring `TextWebSocketHandler`(已不是 `@ServerEndpoint`),路径 `/anyUser/deviceOpenSocket/accessProtocol/socket/{tenantId}/{clientId}`;建连同步认证、顶旧连接、注册本地 + 集群 + Redis、投 Kafka 生命周期事件 |
| `WsDeviceHandshakeInterceptor` | 同上 | 握手时把 query 里的 `username`/`password` 写进**每连接一份**的 session 属性;握手一律放行,认证在建连回调里做 |
| `WebSocketConfig` | broker-server `broker.config` | `WebSocketConfigurer` 注册 handler;文本帧上限 `thinglinks.ws.max-text-message-size`(默认 32768)、二进制 `max-binary-message-size`(8192) |
| `WsDeviceSessionRegistry` | broker-biz `broker.common.session` | Redis 会话信息:`save` / `get` / `isOnline` / `remove` / `removeIfChannel`(只删本连接那条);失败只 warn |
| `WsDeviceClusterHolder` | broker-biz `broker.ws.session` | 集群登记 `register` / `unregister`,下行 `push`(委托 `WsClusterPusher`) |
| `WsClusterPusher` / `WsNodeRegistry` / `WsStreamConsumer` / `WsRegistryRenewer` / `WsNodeIdProvider` | public `thinglinks-websocket-ext` `common.ws.cluster` | 通用 WS 集群组件(base 站内信、link 影子、video 推送共用) |
| `WsBrokerClusterConfig` | broker-biz | 发送侧装配:`nodeId = 服务名@IP:端口`(随机端口时退化为 `local-<uuid>`) |
| `WebSocketClusterConfig` | broker-server `broker.config` | 接收侧装配:本节点 Stream 消费者(落到 `publishLocal`)+ 注册项续期线程 |
| `WebSocketBrokerServiceImpl` | broker-biz `broker.ws.service.impl` | `publishMessage`:在线校验 → 编码一次 → `WsDeviceClusterHolder.push`;`publishLocal` 本节点直推 |
| `WsHeartbeatTracker` / `WsHeartbeatTimeoutChecker` / `WsHeartbeatProperties` | broker-biz `broker.ws.heartbeat` | 本地 lastActiveTime;每 30s 扫描:超时关连接,未超时重写 Redis 会话续 TTL |
| `WsTenantResolver` | broker-biz `broker.ws.session` | 租户口径:路径段优先,缺失退到 `clientId` 的 `@租户` 后缀 |
| `WsTopicOwnership` | 同上 | 上行越权门:平台形状 topic 的设备段必须等于本连接设备 |

## 建连 / 关闭

```
握手(WsDeviceHandshakeInterceptor 取 username/password)
 → afterConnectionEstablished(同步):
     DeviceOpenAnyTenantFacade.clientConnectionAuthentication(authMode=0, protocolType=WEBSOCKET)
     失败 → 关连接("认证失败")
     成功 → 顶掉本节点同 clientId 旧连接(先发 KICK,再关,关闭原因 KICKED)
          → Holder 注册 session → WsDeviceClusterHolder.register(tenant, clientId)
          → session 属性写 WsDeviceSessionInfo(=已认证标记)→ Redis save → Kafka CONNECT
 → afterConnectionClosed:removeIfChannel(只删本连接)→ 曾认证才投 DISCONNECT / HEART_TIMEOUT / KICKED
     → 该 clientId 无其它 session 时 removeSubject + 注销集群注册项
```

- 认证是**同步**的:Tomcat 保证建连回调跑完才派发首帧,「连上就报一帧」不会被静默丢。
- 会话租户与认证返回的租户不一致时只告警(`[ws] 租户口径不一致`),会话仍按路径段建 —— 下行会查不到,表现为「明明在线却报设备不在线」。

## 下行投递(业务下发 → 持有节点 → 设备)

```
DeviceDownlinkFacade.dispatch → WebSocketDownlinkSender → WebSocketBrokerServiceImpl.publishMessage
   ├ 1. 租户 = WsTenantResolver.resolve(请求 tenantId, clientId)
   ├ 2. WsDeviceSessionRegistry.isOnline(tenant, clientId) 否 → BizException "设备不在线: …"
   ├ 3. WsCommandProtocolEncoder.encodeDown → {"type":"DOWN","topic","payload","messageId","ts"}
   └ 4. WsDeviceClusterHolder.push → WsClusterPusher.push:
          nodes = WsNodeRegistry.lookup(tenant, clientId)
          ├ nodes 为空 → 仍尝试本地 publishLocal(注册可能因 Redis 抖动失败)
          ├ nodeId == 本节点 → publishLocal → subject.notify → sendText
          └ 其它节点 → XADD {prefix}:broker:ws.command.downlink:stream:{nodeId}
                         → 目标节点 WsStreamConsumer(消费组 ws-push)→ publishLocal
```

- `publishLocal` 在本节点找不到 subject 抛 "Local ws session not found"(注册表过期或设备刚迁走)。
- Stream 投递是 **best-effort**:消费后无论成败都 ACK,不重试。
- nodeId = `服务名@IP:端口`,固定端口部署**重启后不变**。正常停机时 `WsStreamConsumer.stop()` 删掉本节点 Stream;进程异常退出则 Stream 留在 Redis,同一 nodeId 重启后消费组(`lastConsumed`)会把停机期间积压的未投递消息补投 —— 设备若已重连到该节点会收到迟到的命令。随机端口退化为 `local-<uuid>` 时每次启动都是新 Stream,旧的不再消费。
- 每次 `XADD` 后按 `MAXLEN ≈ 1000` 近似裁剪;投递返回 null 时日志 `[ws-cluster] 投递失败`。消费侧处理失败日志 `[ws-cluster] 消息处理失败`。

## 关键键值与参数

| 项 | 值 | 出处 |
| --- | --- | --- |
| 会话信息 key | `{prefix}:{tenantId}:broker:def_ws_session:id:obj:{clientId}` → `WsDeviceSessionInfo`,TTL **90s** | `WsDeviceSessionCacheKeyBuilder` / `CacheKeyTable.Broker.WS_SESSION` |
| 节点注册表 key | `{prefix}:{tenantId}:broker:ws.command.downlink:node:string:{clientId}` → Set<nodeId>,TTL **90s** | `WsNodeRegistryCacheKeyBuilder` / `CacheKeyTable.Broker.WS_COMMAND_DOWNLINK` |
| 注册项续期 | 每 TTL/3(30s)重写一次,Redis 丢键可自愈 | `WsRegistryRenewer` |
| 节点 Stream | `{prefix}:broker:ws.command.downlink:stream:{nodeId}`(无租户段),消费组 `ws-push`,每次最多读 32 条、阻塞 2s | `WsStreamKeys`(thinglinks-common `common.cache.ws`)/ `WsStreamConsumer` |
| 心跳超时 | `thinglinks.ws.heartbeat.timeout-ms`(默认 90000,每轮重读可热调) | `WsHeartbeatProperties` |
| 扫描周期 | `thinglinks.ws.heartbeat.check-interval-ms`(默认 30000,**改了要重启**) | 同上 |

## 上行与心跳

- 任何上行帧先 `WsHeartbeatTracker.update`(只刷本地,不写 Redis);Redis 会话续期由 30s 扫描统一重写。
- `{"type":"PING"}` → 回 `PONG` + Kafka `websocket.ping.req.topic`;业务帧 `{"topic","payload"}` → Kafka `websocket.distribution.completed.topic`(按 PUBLISH 处理,与 MQTT 汇到同一条 mqs 链路)。
- 非 `{topic,payload}` 的文本 / hex → 整体当 payload、topic 兜底 `#`(交 `topicPattern=#` 的规则脚本)。
- **越权门**:topic 形如 `/{v}/devices/{id}/…` 时 `{id}` 必须等于本连接设备标识,否则丢弃(warn `[ws-acl] 拒绝越权上行`);厂商私有 topic / `#` 放行。网关代子设备上报用网关自己的 topic,不受影响。WS 侧只做归属校验,**不按 ACL 规则匹配**(与 MQTT 的 BifroMQ ACL 不同)。

## 接入地址

设备与调试台都经网关路由 `wsBroker`(`lb:ws://thinglinks-broker-server`,`StripPrefix=1`):
`ws://<网关>/wsBroker/anyUser/deviceOpenSocket/accessProtocol/socket/{tenantId}/{clientId}?username=U&password=P`。
商业版服务端口只认网关 / 内部服务签名(`X-Thinglinks-Internal-Auth`),**直连 broker 端口握手会 403**;开源版 1.5.0 尚未合入签名,但同样应走网关。

## ⚠️ 反幻觉

- 不要再写「RocketMQ BROADCASTING 广播下行」或 `<mq-namespace>-ws-command-downlink`:WS 下行已不依赖 RocketMQ。`mqs-entity` 里残留的 `WsCommandBroadcastEvent` 类与若干注释是旧模型遗留,没有消费者。
- 在线判断(会话信息)与路由(节点注册表)是两份 key;只有会话信息没有注册项时,`push` 会退回本地尝试,非持有节点上会报 "Local ws session not found"。
- 端点是 Spring `WebSocketHandler`,凭据在握手属性里按连接隔离;不要改回 `@ServerEndpoint`(其 userProperties 被所有连接共享,并发握手互相覆盖凭据)。
- 类名随版本演进,核对 `com.mqttsnet.thinglinks.broker.ws.*` 与 `com.mqttsnet.thinglinks.common.ws.cluster.*`。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)与开源版 `thinglinks`(`feature/202612_v1.5`)broker / websocket-ext / common 代码一致;`RedisStreamOps` 在 `thinglinks-util-pro` 的 `thinglinks-cache-starter`;1.4.x 的 RocketMQ 模型对照开源版 `main`。

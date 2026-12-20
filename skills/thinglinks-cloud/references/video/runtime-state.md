# 视频运行时状态与事件(设备 / 通道 / 媒体节点 / 前端推送)

在线状态有多个写入方并发写,事件只在真正翻转时发。改这块先分清「谁写库、谁发事件、谁只听」。总览见 [video.md](video.md),排查见 [troubleshooting.md](troubleshooting.md)。

## 设备:唯一写入口 + HLC CAS

所有协议的设备在线状态都走 `VideoDeviceService.updateDeviceLiveness(deviceIdentification, lastKeepaliveTime, onlineStatus, eventHlc)`,协议包里不自己写库。

- **CAS 单调写**:库内 `last_status_event_hlc` 严格小于本次 `eventHlc` 才覆盖。返回 `false` 表示已有更新的事件落库,本次是迟到事件,按 event-time 丢弃(日志 `[设备存活] CAS 拒绝`),不是故障。
- **时钟** `VideoStatusEventClock`(HLC:物理毫秒作高位、同毫秒逻辑序号作低位,严格单调):注册、心跳、注销、超时判定、强制下线,每次状态变更都取新时钟。超时判定与真实心跳按时钟**公平竞争**:判定期间心跳先落库,超时那次写入被 CAS 拒绝;超时先写入,随后的心跳照样能把设备改回在线。调用方**不要**再叠加「原状态是什么」「心跳够不够旧」这类条件。
- **返回 `true` 才跟进副作用**(发事件、推前端)。方法内部已做完两件事,调用方别重复:① 设备缓存刷成同一状态(缓存失败只告警,库是权威,下次读会回源);② 置离线时,该设备名下的通道一并置离线。
- **置在线不联动国标通道**:国标通道状态由 Catalog 上报决定。JT/T 1078 例外 —— 通道是平台按通道数生成的逻辑位,没有第二个信息源,设备上线时通道跟着置回在线。
- `lastKeepaliveTime` 只有心跳传值;注册、注销、强制下线传 null(不动该列)。

### 写入方

| 协议 / 来源 | 位置 |
| --- | --- |
| GB28181 | `RegisterRequestProcessor`(注册 / 注销)、`KeepaliveNotifyMessageHandler`(心跳)、`DeviceStatusResponseMessageHandler`(设备状态查询应答) |
| JT/T 1078 | `TerminalAuthHandler`、`TerminalHeartbeatHandler`、`Jt808ChannelHandler` |
| ONVIF / RTSP | `OnvifService`、`RtspPlayService`、`RtspProxyLivenessListener`、`ActiveStreamLivenessProbe`(见 [media-access.md](media-access.md) 的主动拉流设备一节) |
| 保活超时 | `DeviceKeepaliveTimeoutServiceImpl`(XXL `deviceKeepaliveTimeoutCheckJobHandler`) |

### 保活超时

- 候选集是库里 `online_status = true` 的设备;RTSP / ONVIF(`isActiveStream`)整类跳过 —— 它们的 `last_keepalive_time` 与 `register_time` 恒为空,不跳过会被全部判成超时。
- 判据只看库里的 `last_keepalive_time`(为空退到 `register_time`):`当前时间 − 最近心跳 > keepaliveInterval × keepaliveTimeoutCount`,缺省 60 秒 × 3 次。两个字段都空视为超时;时间解析失败**保持在线**并告警(格式问题不是设备没了的证据)。
- 判超时同样取新时钟走 `updateDeviceLiveness`,翻转后发 `DeviceInfoOfflineEvent`。

## 媒体节点:hook 只写在线,离线只认探测

| 写入方 | 写 | 说明 |
| --- | --- | --- |
| hook 到达(`ZlmHookOnlineStateWriter`) | 只写在线 | 报文到达本身就是存活证据;`hook_alive_interval` 通常比心跳任务密,上线更快被看见 |
| 心跳任务(XXL `zlmMediaServerHeartbeatJobHandler` / `ablMediaServerHeartbeatJobHandler` → `ZLMMediaServerStatusManager` / `ABLMediaServerStatusManager`) | 在线 / 离线 | 平台 → 节点 `getServerConfig` 反向探测;探通时顺带采集指标,并纠正 hook 配置漂移、刷新凭据(节点关闭了自动配置时只告警、不下发) |
| 启动探测(`ZlmStartupProbeRunner`) | 在线 / 离线 | video-server 启动后尽力刷一次,不阻塞就绪 |

- hook 停了**不**判离线:可能只是回调地址配错,要一次真实探测来定性。
- `serverOnline` / `serverOffline` 是带「当前值 ≠ 目标值」的条件更新,**返回值取真正影响的行数**,并发写入里只有一个拿到 `true`;上线 / 离线事件只跟着这个结果发。别拿调用方手里的 DTO 快照判翻转。
- `MediaServerStatusEventListener` 只做事后通知,**不写库**,也别在里面再调 `serverOnline` / `serverOffline` 兜底。

## 事件分层

| 层 | 事件 | 约束 |
| --- | --- | --- |
| entity(协议无关) | `DeviceInfoOnline` / `Offline` / `UpdatedEvent`、`ChannelInfoOnline` / `Offline` / `UpdatedEvent`、`DeviceKeepaliveEvent`、`MediaServerOnline` / `Offline` / `Change` / `DeleteEvent`、`DeviceAlarmEvent`、`AudioBroadcastEvent` | 协议层要通知业务层时只能用这一层 |
| biz(媒体 hook / 设备档案) | `MediaArrivalEvent` / `MediaDepartureEvent` / `MediaPublishEvent` / `MediaNotFoundEvent` / `MediaRecordMp4Event` / `MediaRtpServerTimeoutEvent`、`HookZlmServerStartEvent` / `HookZlmServerKeepaliveEvent`、`MediaServerRegisteredEvent` / `MediaServerCapabilityDetectedEvent`、`VideoDeviceDeletedEvent` | biz 的 listener 不得依赖协议 bean |
| biz-protocol(协议专属) | GB28181 的 18 类信令事件(见 [gb28181.md](gb28181.md))、`Jt1078DeviceOnlineEvent` / `Jt1078DeviceOfflineEvent` / `Jt1078StreamReadyEvent` | 定义、发布、监听都在协议包内闭环,不渗透到 biz |

- `DeviceInfoOnlineEvent` / `DeviceInfoOfflineEvent` 只由 `SipEventPublisher`(国标注册 / 注销)和 `DeviceKeepaliveTimeoutServiceImpl`(超时)发。**其它协议的翻转不走这两个事件**:
  - ONVIF / RTSP 探测翻转后,`ActiveStreamLivenessProbe` 往 Redis 频道 `video:device:liveness:changed`(`VideoChannelConstant.DEVICE_LIVENESS_CHANGED`)发 `DeviceLivenessChangedEventSource`;**当前后端没有订阅方**。
  - JT/T 1078 鉴权上线 / 断链下线发 `Jt1078DeviceOnlineEvent` / `Jt1078DeviceOfflineEvent`,**当前没有监听器**。
  - 结果:这两类设备的上下线不会经 `DeviceStatusWebSocketPusher` 实时推给前端(库与缓存是对的,页面刷新可见)。要接实时推送,订阅那个 Redis 频道 / 给 JT1078 事件加 listener,桥接成 `DeviceInfoOnline/OfflineEvent`,别在协议包里直接调推送器。
- iot-executor 会加载 biz 的 listener;hook 类 listener 在执行器里没有事件源,不会触发。
- **删除设备**:`VideoDeviceServiceImpl` 删除时发 `VideoDeviceDeletedEvent`(源在 entity `VideoDeviceDeletedEventSource`),`DeviceGroupDeviceDeletedListener` **同步、同事务**清理:先断该设备的分组绑定,再按层级由深到浅删它名下由 Catalog 同步建出来的分组(`sourceDeviceIdentification`);仍有其它设备或子分组的分组保留(日志 `[设备删除] 分组仍有内容，保留`)。清理失败会连带回滚删除。要做跨 `@DS` 的清理得改 `AFTER_COMMIT`,别直接加在这个同步监听里。

## 前端推送(Spring WebSocket,集群路由)

| 服务内端点 | 内容 |
| --- | --- |
| `/anyone/videoSocket/deviceStatus/{tenantId}` | 设备上下线(`DeviceStatusWebSocketPusher` 听 `DeviceInfoOnline` / `OfflineEvent`),外加每条连接一个定时快照(通道状态、拉流代理、推流清单) |
| `/anyone/videoSocket/alarm/{tenantId}` | 告警(`AlarmWebSocketPusher` 听 `DeviceAlarmEvent`;`DeviceAlarmNotificationListener` 同时发通知)——**当前代码里没有任何地方发布 `DeviceAlarmEvent`**,这一路实际不会推,见下文「告警与通知」 |
| `/anyone/videoSocket/mediaServerMetrics/{tenantId}/{serverId}` | 媒体节点实时指标 |

- 网关对应路由 id `wsVideo`(`Path=/wsVideo/**`)。
- 会话表 `VideoWebSocketSessionHolder` 是 Spring Bean:设备状态与告警是两个租户级广播频道(principal 固定为 `broadcast`,租户由 `WsPrincipal` 携带)。推送方与连接持有方常不在同一节点,走集群注册表 + Stream 投递,发送侧装配在 `WsVideoClusterConfig`。
- 身份放在每连接一份的 `WebSocketSession#getAttributes()`(握手拦截器 `WebSocketAuthHandshakeInterceptor` 写入网关传来的用户 / 企业 / 员工头),`WebSocketAuthGuard.requireSameTenant` 校验租户。**不要**改回 `@ServerEndpoint`:它的 `getUserProperties()` 被同一端点的所有连接共享,握手并发时会互相覆盖身份。
- **设备状态端点**握手时同样冻结身份快照,每条连接每 10 秒(`SNAPSHOT_INTERVAL_MS`)在该快照的上下文里查一次通道状态、拉流代理、推流清单推给自己(不含设备在线状态,设备上下线只靠事件推)。
- **媒体指标端点**不走集群路由:每条连接自己起定时任务查指标推给自己。它要求握手时冻结的身份快照(`WebSocketAuthGuard.requireLoginIdentitySnapshot`,只含 tenant / company / dept / user),每次推送在 `WebSocketContextScope.open(snapshot)` 里执行,定时线程按该连接自己的身份(租户 / 单位 / 部门 / 用户)建立上下文,不会串到别的连接或池线程残留的上下文;快照缺失或租户不符直接按策略违规关闭。
- 浏览器经网关 `/wsVideo/...` 连入;商业版 video-server 端口只认网关签名,直连握手 403。
- 通道上下线、目录新增通道、拉流代理 / 推流的增删改**不单独铺事件**,靠 `deviceStatus` 端点的定时快照覆盖。


## 告警与通知

- **落库**:GB28181 `AlarmNotifyMessageHandler`、ONVIF `OnvifAlarmService` 调 `VideoDeviceAlarmService.saveAlarm` 写 `video_device_alarm`(`handle_status` 缺省 0)。JT/T 1078 目前不产生告警记录。
- **处理流转**(`/deviceAlarm/*`):`handle_status` 0 待处理 → `confirm` 1 处理中(记处理人)→ `resolve` 2 已处理;`ignore` / `batchIgnore` 3 已忽略。状态机是严格的:`confirm` 只认 0,`resolve` 只认 1,`ignore` 认 0 / 1,不满足时**静默不变**、接口仍返回成功(待处理的告警直接点「解决」不会生效);另有 `page` / `list` / `statistics` / `unhandledCount` / `clear`。通用的 `/deviceAlarm/handle` 直接写传入的 `handleStatus`,参数说明写的是「1 已处理 / 2 已忽略」,与表注释不一致,前端应优先用前三个专用接口。
- **通知订阅** `video_notify_subscription`(`/notifySubscription`,`GET /notifySubscription/variables?eventType=` 列模板变量):异步(`videoDefaultExecutor`)按事件类型匹配启用的订阅,`priority_filter` 非空时再按告警级别过滤 → 渲染模板 → `MsgFacade.sendByTemplate` 走消息中心(钉钉 / 企业微信等渠道凭据放 `channel_config`)。变量表 `NotifyVariableEnum` 列了 `ALARM` / `DEVICE_ONLINE` / `DEVICE_OFFLINE` / `STREAM_CLOSE` 四类,但**只有 `ALARM` 有发送方**(`DeviceAlarmNotificationListener`),而它听的 `DeviceAlarmEvent` 目前没人发布 —— 所以现在配了订阅也收不到视频告警通知。`${sys.domain}` 取 Nacos `notify.domain`。
- 要让实时告警与通知生效,应在 `saveAlarm` 成功后发布 `DeviceAlarmEvent`(带 `alarmId` 与设备信息),不要在各协议 handler 里各自调推送器 / 通知器。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`,含 `d63293448` 删除设备清理分组、`e3c72cdf9` 媒体指标连接身份)与开源版 `thinglinks`(`feature/202612_v1.5`)代码一致;事件发布方 / 订阅方按全仓 grep 核对。

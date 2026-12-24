# 视频运行时状态与事件

> 官网:[视频监控](https://thinglinks.mqttsnet.com/guide/video.md)、[高可用与容灾](https://thinglinks.mqttsnet.com/develop/architecture/high-availability.md)。本篇只写官网没有的代码细节。

## 设备:唯一写入口 + HLC CAS

所有协议都走 `VideoDeviceService.updateDeviceLiveness(deviceIdentification, lastKeepaliveTime, onlineStatus, eventHlc)`,协议包不自己写库。

- 库内 `last_status_event_hlc` 严格小于 `eventHlc` 才覆盖;返回 `false` 是迟到事件被丢弃(`[设备存活] CAS 拒绝`),不是故障。
- 时钟 `VideoStatusEventClock`(HLC),每次状态变更取新时钟;超时判定与真实心跳按时钟竞争,调用方不要再叠加「原状态」「心跳够不够旧」条件。
- 返回 `true` 才做副作用。方法内已做:刷设备缓存(失败只告警);置离线时名下通道一并离线。
- 置在线不联动国标通道(由 Catalog 决定);JT/T 1078 例外,通道跟着在线。
- `lastKeepaliveTime` 只有心跳传值。
- 写入方:`RegisterRequestProcessor`、`KeepaliveNotifyMessageHandler`、`DeviceStatusResponseMessageHandler`(国标);JT1078 三个 handler、ONVIF / RTSP 路径见 [media-access.md](media-access.md);超时 `DeviceKeepaliveTimeoutServiceImpl`。

**保活超时**(XXL `deviceKeepaliveTimeoutCheckJobHandler`):候选是库里 `online_status = true` 的设备,`isActiveStream` 整类跳过。`当前时间 − last_keepalive_time`(空退 `register_time`)`> keepaliveInterval × keepaliveTimeoutCount`(缺省 60 秒 × 3)。两字段都空算超时;时间解析失败保持在线并告警。

## 媒体节点:hook 只写在线,离线只认探测

| 写入方 | 写 |
| --- | --- |
| `ZlmHookOnlineStateWriter`(hook 到达) | 只写在线 |
| 心跳任务 `zlm` / `ablMediaServerHeartbeatJobHandler` → `*MediaServerStatusManager`(平台 → 节点 `getServerConfig`) | 在线 / 离线;探通时采指标、纠正 hook 配置漂移、刷新凭据 |
| `ZlmStartupProbeRunner` | 在线 / 离线,启动后尽力一次 |

- `serverOnline` / `serverOffline` 是条件更新,返回值取影响行数,上线 / 离线事件只跟着它发;别用 DTO 快照判翻转。
- `MediaServerStatusEventListener` 只通知,不写库。
- 节点离线只由心跳任务判(`[ZLM-心跳失败]` / `[ZLM-状态翻转]`):hook 能到但节点一直离线 = 平台到节点的 openAPI 不通。

## 事件分层

| 层 | 事件 |
| --- | --- |
| entity(协议层通知业务只用这层) | `DeviceInfoOnline` / `Offline` / `UpdatedEvent`、`ChannelInfo*`、`DeviceKeepaliveEvent`、`MediaServer*`、`DeviceAlarmEvent`、`AudioBroadcastEvent` |
| biz(listener 不得依赖协议 bean;执行器也会加载) | `Media{Arrival,Departure,Publish,NotFound,RecordMp4,RtpServerTimeout}Event`、`HookZlmServer*`、`MediaServerRegistered` / `CapabilityDetected`、`VideoDeviceDeletedEvent` |
| biz-protocol | 国标 18 类(见 [gb28181.md](gb28181.md))、`Jt1078DeviceOnline` / `Offline` / `StreamReadyEvent` |

- **缺口**:`DeviceInfoOnline` / `Offline` 只由 `SipEventPublisher` 和超时服务发。ONVIF / RTSP 翻转只发 Redis 频道 `video:device:liveness:changed`(`DEVICE_LIVENESS_CHANGED`,无订阅方);JT1078 上下线事件无监听器。所以这两类上下线不实时推前端(库和缓存正确,刷新可见)。要接就订阅频道 / 加 listener 桥接成 `DeviceInfoOnline/OfflineEvent`。
- **删除设备**:`VideoDeviceDeletedEvent` → `DeviceGroupDeviceDeletedListener` 同步同事务解绑分组,由深到浅删 Catalog 建出的分组(`sourceDeviceIdentification`);有其他设备或子分组的保留(`[设备删除] 分组仍有内容，保留`)。清理失败回滚删除;跨 `@DS` 清理要改 `AFTER_COMMIT`。

## 前端推送(Spring WebSocket)

| 端点 | 内容 |
| --- | --- |
| `/anyone/videoSocket/deviceStatus/{tenantId}` | 设备上下线 + 每连接每 10 秒(`SNAPSHOT_INTERVAL_MS`)快照(通道状态、拉流代理、推流清单) |
| `/anyone/videoSocket/alarm/{tenantId}` | 告警(`AlarmWebSocketPusher` 听 `DeviceAlarmEvent`) |
| `/anyone/videoSocket/mediaServerMetrics/{tenantId}/{serverId}` | 节点指标,每连接自起定时任务,不走集群路由 |

- 会话表 `VideoWebSocketSessionHolder`;两个租户广播频道走集群注册表 + Stream(`WsVideoClusterConfig`)。
- 身份在 `WebSocketSession#getAttributes()`(`WebSocketAuthHandshakeInterceptor`),`WebSocketAuthGuard.requireSameTenant` 校验。不要改回 `@ServerEndpoint`(`getUserProperties()` 端点内共享,身份会互相覆盖)。定时推送用握手时冻结的身份快照(`requireLoginIdentitySnapshot` + `WebSocketContextScope`),缺失或租户不符即关闭。
- 通道上下线、代理 / 推流增删改不单独发事件,靠快照覆盖。

## 告警与通知

- 落库:`AlarmNotifyMessageHandler`、`OnvifAlarmService` → `VideoDeviceAlarmService.saveAlarm` → `video_device_alarm`。JT1078 不产生告警。
- **告警推送与通知**:商业版 1.0.9 在 `VideoDeviceAlarmServiceImpl` 保存告警后发布 `DeviceAlarmEvent`;开源版 1.5.0 没有发布方,告警只能在列表里看到(官网视频监控页写了实时弹出和发通知)。
- **画面断开、设备上下线通知**:商业版 1.0.9 支持;开源版 1.5.0 没有触发点(见 [stream-resources.md](stream-resources.md))。
- 处理状态机:`handle_status` 0 待处理 →`confirm`→ 1 →`resolve`→ 2;`ignore` / `batchIgnore`(0 / 1)→ 3。不满足时静默不变、接口仍成功(待处理直接「解决」无效)。通用 `/deviceAlarm/handle` 直接写传入值,参数说明(1 已处理 / 2 已忽略)与表注释不一致,优先用专用接口。
- 订阅 `/notifySubscription`(`variables?eventType=`):`videoDefaultExecutor` 异步匹配,`priority_filter` 过滤级别 → `MsgFacade.sendByTemplate`;渠道凭据在 `channel_config`,`${sys.domain}` 取 Nacos `notify.domain`。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19/20,官网比对 2026-12-22;当日复核两版开发分支的告警事件与流关闭事件发布点。

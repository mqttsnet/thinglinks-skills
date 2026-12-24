# 流媒体接入与多协议(ZLM hook / RTSP / ONVIF / JT/T 1078)

> 官网:[流媒体服务](https://thinglinks.mqttsnet.com/guide/video-media.md)、[部署流媒体服务](https://thinglinks.mqttsnet.com/deploy/zlmediakit.md)、[视频监控](https://thinglinks.mqttsnet.com/guide/video.md)、[流媒体系统架构](https://thinglinks.mqttsnet.com/develop/business/video/overview.md)。本篇只写官网没有的代码细节。

## ZLM hook

- 入口 `/video/anyTenant/zlmHook/index/hook/{type}`(`HookTypeEnum`)。前缀优先取节点 `hookHost`,否则 Nacos `media.hook-domain-prefix`(缺省 `http://127.0.0.1:18760/...`);必须指向网关。
- 处理链:认证 → 解析 `mediaServerId@<tenantId>` → 转 Spring 事件(`media/zlm/event/HookZlmServer*Event`、`media/server/event/hook/{HookData,HookSubscribe}`、`MediaArrivalEvent`、`MediaRecordMp4Event`)→ 各 listener。加行为 = 加 listener。
- `on_publish` 应答的 `enable_audio`(`HookResultForOnPublish`,缺省 true)逐流覆盖节点配置,改 false 整条音频轨丢失。
- 下发的 hook(`ZLMMediaServerStatusManager` `setServerConfig`,`hook.timeoutSec=30`):on_play / on_publish / on_stream_changed / on_stream_none_reader / on_stream_not_found / on_server_started / on_server_keepalive / on_send_rtp_stopped / on_rtp_server_timeout / on_record_mp4;其余置空。

### 推流 / 播放鉴权(按 app,失败一律拒绝)

`ZlmHookAnyTenantController#authorizePublishBusinessDecision` / `#authorizePlayBusiness`,在凭据认证之后;查询异常也拒绝(`on_publish / on_play business authorization failed closed`)。

| app | `on_publish` | `on_play` |
| --- | --- | --- |
| `rtp`(国标 / 1078) | stream 是该节点 SSRC 池已分配值 | 同左 |
| `proxy`(RTSP / ONVIF 拉流) | 走「其它」规则 | Redis 有 `RtspPlayService` 登记的代理授权(`StreamInfoManager#authorizeProxyStream`,停流撤销) |
| `talk` | 对讲会话授权 | 同左 |
| 其它 | `video_stream_push` 有同 app + stream + 节点的未删记录(区分大小写) | 同左 |

「拉流代理」页(`video_stream_proxy`,`VideoStreamProxyServiceImpl`)按页面的 app / stream 调 `addStreamProxy`,不写代理授权、也不进 `video_stream_push`,所以播放被「其它」分支拒绝(官网已列为已知问题)。

### Hook 凭据

- 每节点一份:`hex(HMAC-SHA256(节点 secret, mediaIdentification))`(`ZlmHookTokenService`),作为 `?hookToken=` 拼进各 hook URL。
- `ZlmHookCredentialManager` 在 Redis 只存 token 的 SHA-256、属主(`mediaIdentification` / `tenantId` / `createdOrgId`)和状态。
- `putPending` → `setServerConfig` 成功后 `activate` → 节点写库失败按「属主 + token」精确 `revoke`。只有 ACTIVE 能认证。
- ZLM 节点保存 / 编辑时不允许关闭自动配置(不填按开启);库里存量关闭节点,心跳只告警不下发,回调全部 401。
- `createdOrgId` 为 null 或 ≤0 视为同一个「无组织」属主,不是通配;同租户其他组织改写 / 激活 / 吊销不生效。
- `withAuthenticatedHook`:`authenticateActive` → 凭据租户须等于 `@<tenantId>` → 设租户 → 查库取节点行,**组织上下文只取该行 `createdOrgId`**(不取凭据缓存或请求参数)。token 不符 401,Redis / 数据库不可用 503。

> 官网不一致:部署页示例 `mediaServerId` 写 `thinglinks-zlm`;代码(`VideoMediaServerServiceImpl#validateMediaIdentifier`)要求 `节点名@当前租户ID`,以「流媒体服务」页为准。

## stream / record 域

`manager/stream`:`StreamInfoManager`、RTP 端口、级联出站租约 `OutboundRtpResourceLeaseCoordinator`、断流恢复计数;`StreamReadyEvent` / `StreamClosedEvent`。录像与截图见 [stream-resources.md](stream-resources.md)。

## RTSP

- `protocol_config.streamSource`(`url` / `username` / `streamPath` / `rtpType`),完整 URL 优先,否则 `RtspSourceUrlBuilder` 拼;口令放「认证凭据」。标识不填自动生成 `RTSP_{host}_{port}`,默认通道标识 = 设备标识。
- `RtspPlayService`:`addStreamProxy`,app 固定 `proxy`,stream = `rtsp_` + MD5(设备 + 通道)前 16 位;停止先 `closeStreams` 再 `delStreamProxy`。
- 回放按 `playbackUrlTemplate`(必须含 `{startTime}`)渲染(`RtspPlaybackUrlBuilder`),时间格式缺省 `yyyyMMdd'T'HHmmss'Z'`(UTC);没配就报不支持。
- 地址含口令,日志只记 `host:port`。

## ONVIF

- `OnvifDiscoveryService`(组播 `239.255.255.250:3702`,按 EndpointReference 去重,要求同一二层网段)→ `OnvifSoapClient`(手写 envelope)→ `OnvifAuthenticator`(WS-Security UsernameToken,用平台时间,不补偿时钟偏差)。
- `/onvif/discover` → `/onvif/profiles`(可直接传设备 `xaddr`,控制台只能从扫描结果选)→ `/onvif/import`,RTSP 地址注入凭据写 `streamSource.url`,点播复用 `RtspPlayService`。
- `OnvifPtzService`、`OnvifDeviceControlService`;回放走 Profile G(`FindRecordings` → `GetReplayUri`)。
- 告警是拉取点:`OnvifEventSubscriptionManager` 订阅地址只在进程内存,`OnvifAlarmPollScheduler` 每 5 秒 `PullMessages`,重启后由 `OnvifAlarmSubscriptionReconciler` 重建。只能跑在 video-server,挂到 XXL 执行器会空跳。

## JT/T 1078(车载)

媒体必须经平台转封装:终端 → 平台 `media-port`(帧重组 · PS · RTP)→ 媒体节点。

**接入**

- 配置 `thinglinks.video.jt1078.*`(`Jt1078Config`):`signal-port`(代码缺省 7611,模板 5061)、`media-port`(无缺省,模板 5062,不配则下发不了预览 / 回放)、`media-ip`(空回落 `sip.public-host`)、`read-idle-seconds` 180、`media-idle-seconds` 30、`stream-ready-timeout-millis` 15000、`talk-receive-host`(一般不配)。
- 「设备信息」新增,协议选 JT1078,设备标识 = 终端手机号(全平台唯一,被其他租户占用则拒绝保存)。`authSecret` 即鉴权码,留空时等于手机号(知道号就能接入,生产按台设置)。`channelCount` 必填 1~255,生成 `手机号_N`,调小不删通道。
- 终端填平台地址 + `signal-port`;808-2013 / 2019 按报文头识别;媒体地址不用配,由 `0x9101` / `0x9201` 带下。**指令里是平台 `media-ip:media-port`**,填成媒体节点端口时不报错也不出画面。
- 注册 `0x0100`:未建档回 `0x04`;成功下发鉴权码,此时不算在线。鉴权 `0x0102` 通过才在线(不匹配断链,`[JT808] 鉴权码不匹配`);`0x0002` 续期;断链 / `0x0003` / 180 秒无报文置离线。

**代码**

- `jt1078/`:`codec`、`server`(`Jt808SignalServer`,Netty)、`handler`(`TerminalAuthHandler`、`TerminalHeartbeatHandler`、`Jt808ChannelHandler`)、`session`、`cmd`(`Jt1078PlayCommander`:0x9101 / 0x9201 / 0x9205,`Jt1078ControlCommander`)、`media`(`Jt1078MediaServer` → `Jt1078FrameAssembler` → `PsMuxer` → `RtpPacketizer` → `Jt1078RtpForwarder`)、`sdk`(`EmbeddedJt1078GatewayAdapter`,无真实适配器才回落 `MockJt1078GatewayAdapter`)。对讲 `Jt1078TalkStrategy` / `Jt1078TalkDownlinkService`。
- 租户路由:`Jt1078TenantRouter` 查 Redis 全局 Hash `def_jt1078_tenant_index`(field = 手机号,value 带 `tenantId` / `createdOrgId`);建档写入,`Jt1078TenantIndexReconciler` 对账(启动 30 秒后,每 10 分钟)。Netty IO 线程复用,用完必须 `clear()`。
- 只能单副本(会话在进程内 `Jt808SessionRegistry`)。
- **封装陷阱**:1078 包头长度随类型变(视频 30、音频 26、透传 18 字节),按 30 解析时只有音频和透传错位;PSM 起始码 `0x000001BC`(不是 `0xBB`),CRC32 用 MPEG-2 多项式,不能用 JDK 的 `CRC32`。

## 主动拉流设备(ONVIF / RTSP)在线状态

`AccessProtocolEnum.isActiveStream` 的设备不注册不发心跳,`DeviceKeepaliveTimeoutServiceImpl` 整类跳过,建档即在线。**往 `isActiveStream` 加协议必须同时给探测手段**,否则探测 `SKIPPED`,永远不离线。

| 写入路径 | 方向 |
| --- | --- |
| `RtspProxyLivenessListener`(`MediaArrivalEvent`,app=`proxy`,按代理授权反查设备) | 只写在线;流离开不判离线 |
| `RtspPlayService` 注册代理失败 | 只写离线 |
| `ActiveStreamLivenessProbe` 周期探测 | 双向;连续失败达阈值才离线 |

- 判据是「对端是不是那台设备在回答」:ONVIF(`GetSystemDateAndTime`)只认 SOAP 1.1/1.2 Envelope(含 Fault)或 HTTP 401;502/504、404 页、200 HTML 都算不可达;`xaddr` 不合法 → `SKIPPED`。
- RTSP(`RtspProbeClient`)对完整流地址(保留查询串)发 `DESCRIBE`:2xx / 401 / 403 在线;404、454、5xx、连不上、3 秒超时、非 RTSP 应答不可达。不用 `OPTIONS`(服务器对任意路径都回 200)。两者都显式 `NO_PROXY`。
- 只在翻转时调 `updateDeviceLiveness`。配置 `video.liveness-probe.interval-ms`(300000)、`failure-threshold`(3)。
- 失败计数:每租户一把 Redis Hash(`LivenessFailureCacheKeyBuilder`,`{prefix}:{tenantId}:video:def_liveness_failure:obj:{tenantId}`),缺租户抛错;TTL = 间隔 ×(阈值 + 1),探通删 field。不要加全局清理,也不要改回进程内 Map。
- `ActiveStreamLivenessProbeScheduler` 是 video-server 的 `@Scheduled`。多副本按 `LivenessProbeNodeManager` 分片(`nodeId` 排序);节点死活看 field 的 `registerTime`(超过「间隔 × 2 + 60 秒」摘除),不能靠 Hash 的 key TTL。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19/20(商业版与开源版开发分支),官网比对 2026-12-22;当日复核商业版媒体标识校验。

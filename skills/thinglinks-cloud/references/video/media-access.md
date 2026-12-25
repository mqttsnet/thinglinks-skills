# 流媒体接入与多协议(ZLM hook / RTSP / ONVIF / JT/T 1078)

> 官网:[流媒体服务](https://thinglinks.mqttsnet.com/guide/video-media.md)、[部署流媒体服务](https://thinglinks.mqttsnet.com/deploy/zlmediakit.md)、[视频监控](https://thinglinks.mqttsnet.com/guide/video.md)、[流媒体系统架构](https://thinglinks.mqttsnet.com/develop/business/video/overview.md)。本篇只写官网没有的代码细节。

## ZLM hook

- 入口 `/video/anyTenant/zlmHook/index/hook/{type}`(`HookTypeEnum`)。前缀优先取节点 `hookHost`,否则 Nacos `media.hook-domain-prefix`(缺省 `http://127.0.0.1:18760/...`);必须指向网关。
- 处理链:认证 → 解析 `mediaServerId@<tenantId>` → 转 Spring 事件(`HookZlmServer*Event`、`MediaArrivalEvent`、`MediaRecordMp4Event` 等)→ 各 listener。加行为 = 加 listener。
- `on_publish` 应答的 `enable_audio`(`HookResultForOnPublish`,缺省 true)逐流覆盖节点配置,改 false 整条音频轨丢失。
- 下发哪些 hook 看 `ZLMMediaServerStatusManager` 的 `setServerConfig`(`hook.timeoutSec=30`),没列的置空。

### 推流 / 播放鉴权(按 app,失败一律拒绝)

`ZlmHookAnyTenantController#authorizePublishBusinessDecision` / `#authorizePlayBusiness`,在凭据认证之后;查询异常也拒绝(日志 `business authorization failed closed`)。商业版 1.0.9 的规则:

| app | `on_publish` | `on_play` |
| --- | --- | --- |
| `rtp`(国标 / 1078) | stream 是该节点 SSRC 池已分配值 | 地址里的 `playTicket` 有效 |
| `proxy` 且有 `RtspPlayService` 登记的代理授权(`StreamInfoManager#authorizeProxyStream`,停流撤销) | 走「其它」规则 | 同上 |
| `talk` | 对讲会话授权 | 同左 |
| 其它 | 推流登记已启用且 `pushKey` 一致;或平台自己的 FFmpeg 代理推回 | 同 app + stream + 节点(区分大小写)有启用的拉流代理或推流登记 |

- **`playTicket`**(`StreamPlayTickets`):绑定企业、流和设备通道,600 秒有效,已在播的不断。只在 controller 出口签(点播、回放、下载、`/play/streamInfo`),缓存的 `StreamInfo` 不带;过期用 `GET /play/streamInfo` 重取。新接口返回设备播放地址,要先过设备数据范围再 `sign`。
- **推流密钥**:登记时生成,推流地址(详情接口 `pushUrl` / `pushUrlRtsp`)带 `?pushKey=`。停用、换密钥、删除会断开正在推的流。升级前的登记没有密钥,在详情页更换一次才要求。
- **拉流代理**(`video_stream_proxy`):保存时就拉,拉不到直接报错;有人播放时按需拉,节点恢复后重拉(`RegisteredStreamListener`),原因记 `last_error`(日志 `[stream-proxy]`)。无人观看按登记选项删除 / 停用 / 保留。`timeout_ms` 列存的是秒。
- 外部推流没人看也保留;`push_ing` 随流和节点上下线更新。

开源版 1.5.0:「拉流代理」页建的流播放被拒绝(官网已列为已知问题);外部推流没人看会被断开。

### Hook 凭据

- 每节点一份:`hex(HMAC-SHA256(节点 secret, mediaIdentification))`(`ZlmHookTokenService`),拼成 `?hookToken=`。
- `ZlmHookCredentialManager` 在 Redis 只存 token 的 SHA-256、属主和状态:`putPending` → `setServerConfig` 成功后 `activate` → 节点写库失败精确 `revoke`。只有 ACTIVE 能认证。
- ZLM 节点不允许关闭自动配置(不填按开启);存量的关闭节点只告警不下发,回调全部 401。
- 属主含 `createdOrgId`:为 null 或 ≤0 是同一个「无组织」属主,不是通配。
- `withAuthenticatedHook`:认证 → 凭据租户须等于 `@<tenantId>` → 设租户 → 查库取节点行,**组织上下文只取该行 `createdOrgId`**。token 不符 401,Redis / 数据库不可用 503。

> 官网不一致:部署页示例 `mediaServerId` 写 `thinglinks-zlm`;代码(`VideoMediaServerServiceImpl#validateMediaIdentifier`)要求 `节点名@当前租户ID`,以「流媒体服务」页为准。

## RTSP

- `protocol_config.streamSource`(`url` / `username` / `streamPath` / `rtpType`),完整 URL 优先,否则 `RtspSourceUrlBuilder` 拼;口令放「认证凭据」,商业版会把地址里的账号口令自动拆过去,拉流时再拼回并编码特殊字符(`StreamUrlCredentials`)。标识不填自动生成 `RTSP_{host}_{port}`,默认通道标识 = 设备标识。
- `RtspPlayService`:`addStreamProxy`,app 固定 `proxy`,stream = `rtsp_` + MD5(设备_通道_会话类型)前 16 位。停止要先 `delStreamProxy`(key 是 `__defaultVhost__/proxy/<stream>`)再 `closeStreams`,否则来源断开时节点会一直重试;开源版 1.5.0 传的是 stream,不是 key。
- 回放按 `playbackUrlTemplate`(必须含 `{startTime}`)渲染(`RtspPlaybackUrlBuilder`),时间格式缺省 `yyyyMMdd'T'HHmmss'Z'`(UTC);没配就报不支持。地址含口令,日志只记 `host:port`。

## ONVIF

- `OnvifDiscoveryService`(组播 `239.255.255.250:3702`,按 EndpointReference 去重,要求同一二层网段)→ `OnvifSoapClient`(手写 envelope)→ `OnvifAuthenticator`(WS-Security UsernameToken,用平台时间,不补偿时钟偏差)。
- `/onvif/discover` → `/onvif/profiles`(可直接传设备 `xaddr`,控制台只能从扫描结果选)→ `/onvif/import`,RTSP 地址写 `streamSource.url`,点播复用 `RtspPlayService`。
- **通道**:商业版一个视频源一个通道(`channelConfig.onvif`),第一路标识 = 设备标识,其余加 `_2`、`_3`;再导入同一视频源的其他码流是替换;云台、录像、点播按通道取 Profile。开源版一台设备只有一个通道。
- 回放走 Profile G(`FindRecordings` → `GetReplayUri`)。
- 告警是拉取点:`OnvifEventSubscriptionManager` 只在进程内存,`OnvifAlarmPollScheduler` 每 5 秒 `PullMessages`,重启后由 `OnvifAlarmSubscriptionReconciler` 重建,所以只能跑在 video-server。订阅有效期 300 秒:商业版 240 秒换新、连续 3 次拉取失败重订,多副本按 `DeviceShardResolver` 分设备;开源版不续订,失效后要重启服务。

## JT/T 1078(车载)

媒体必须经平台转封装:终端 → 平台 `media-port`(帧重组 · PS · RTP)→ 媒体节点。

**接入**

- 配置 `thinglinks.video.jt1078.*`(`Jt1078Config`):`signal-port`(5061;开源版代码缺省 7611,模板 5061)、`media-port`(无缺省,模板 5062,不配则下发不了预览 / 回放)、`media-ip`(空回落 `sip.public-host`)、`read-idle-seconds` 180、`media-idle-seconds` 30、`stream-ready-timeout-millis` 15000、`talk-receive-host`(一般不配)。商业版 Nacos 模板没有 `media-ip`、`talk-receive-host`,要用得自己加,只设环境变量 `VIDEO_JT1078_MEDIA_IP` 不生效。
- 「设备信息」新增,协议选 JT1078,设备标识 = 终端手机号(全平台唯一,被其他租户占用则拒绝保存)。`authSecret` 即鉴权码,留空时等于手机号(知道号就能接入,生产按台设置)。`channelCount` 必填 1~255,生成 `手机号_N`,调小不删通道。
- 终端填平台地址 + `signal-port`;808-2013 / 2019 按报文头识别;媒体地址不用配,由 `0x9101` / `0x9201` 带下。**指令里是平台 `media-ip:media-port`**,填成媒体节点端口时不报错也不出画面。
- 注册 `0x0100`:未建档回 `0x04`;成功下发鉴权码,此时不算在线。鉴权 `0x0102` 通过才在线(不匹配断链,`[JT808] 鉴权码不匹配`);`0x0002` 续期;断链 / `0x0003` / 180 秒无报文置离线。
- **位置(商业版)**:`0x0200` / 补传 `0x0704` 续期并写 `video_device_mobile_position`(WGS84);每终端 30 秒存一条、保留 90 天,没有配置项。不认识的消息回「不支持」。开源版不处理也不应答位置汇报。

**代码**

- `jt1078/`:`codec`、`server`(`Jt808SignalServer`,Netty)、`handler`(加消息 = 加 `Jt808MessageHandler`)、`session`、`cmd`(`Jt1078PlayCommander`、`Jt1078ControlCommander`)、`media`(`Jt1078MediaServer` → `Jt1078FrameAssembler` → `PsMuxer` → `RtpPacketizer` → `Jt1078RtpForwarder`)、`sdk`(`EmbeddedJt1078GatewayAdapter`,无真实适配器才回落 `MockJt1078GatewayAdapter`)。对讲 `Jt1078TalkStrategy` / `Jt1078TalkDownlinkService`。
- 租户路由:`Jt1078TenantRouter` 查 Redis 全局 Hash `def_jt1078_tenant_index`(field = 手机号,value 带 `tenantId` / `createdOrgId`);建档写入,`Jt1078TenantIndexReconciler` 对账(启动 30 秒后,每 10 分钟)。Netty IO 线程复用,用完必须 `clear()`。会话在进程内 `Jt808SessionRegistry`,只能单副本。
- **封装陷阱**:1078 包头长度随类型变(视频 30、音频 26、透传 18 字节),按 30 解析时只有音频和透传错位;PSM 起始码 `0x000001BC`(不是 `0xBB`),CRC32 用 MPEG-2 多项式,不能用 JDK 的 `CRC32`。

## 主动拉流设备(ONVIF / RTSP)在线状态

`AccessProtocolEnum.isActiveStream` 的设备不注册不发心跳,`DeviceKeepaliveTimeoutServiceImpl` 整类跳过,建档即在线。**往 `isActiveStream` 加协议必须同时给探测手段**,否则探测 `SKIPPED`,永远不离线。

| 写入路径 | 方向 |
| --- | --- |
| `RtspProxyLivenessListener`(`MediaArrivalEvent`,app=`proxy`,按代理授权反查设备) | 只写在线;流离开不判离线 |
| `RtspPlayService` 拉流失败 | 只写离线;商业版限实时点播且设备只有一个通道,开源版先抛异常、实际不会写 |
| `ActiveStreamLivenessProbe` 周期探测 | 双向;连续失败达阈值才离线 |

- 判据是「对端是不是那台设备在回答」:ONVIF(`GetSystemDateAndTime`)只认 SOAP 1.1/1.2 Envelope(含 Fault)或 HTTP 401;502/504、404 页、200 HTML 都算不可达;`xaddr` 不合法 → `SKIPPED`。
- RTSP(`RtspProbeClient`)对完整流地址(保留查询串)发 `DESCRIBE`:2xx / 401 / 403 在线;404、454、5xx、连不上、3 秒超时、非 RTSP 应答不可达。不用 `OPTIONS`(服务器对任意路径都回 200)。两者都显式 `NO_PROXY`。
- 只在翻转时调 `updateDeviceLiveness`。配置 `video.liveness-probe.interval-ms`(300000)、`failure-threshold`(3)。
- 失败计数:每租户一把 Redis Hash(`LivenessFailureCacheKeyBuilder`),缺租户抛错;TTL = 间隔 ×(阈值 + 1),探通删 field。不要加全局清理,也不要改回进程内 Map。
- 多副本按 `LivenessProbeNodeManager` 分片(`nodeId` 排序,商业版抽成 `DeviceShardResolver`);节点死活看 field 的 `registerTime`(超过「间隔 × 2 + 60 秒」摘除),不能靠 Hash 的 key TTL。

---

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

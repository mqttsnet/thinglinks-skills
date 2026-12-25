# 流媒体(thinglinks-video)总览

> 官网:[流媒体系统架构](https://thinglinks.mqttsnet.com/develop/business/video/overview.md)、[视频监控](https://thinglinks.mqttsnet.com/guide/video.md)、[播放与录像接口](https://thinglinks.mqttsnet.com/develop/business/video/playback.md)、[高可用与容灾](https://thinglinks.mqttsnet.com/develop/architecture/high-availability.md)。本篇只写官网没有的代码细节。

服务 `thinglinks-video-server`,HTTP 18796,网关路由 `video`(`/video`)与 `wsVideo`(`/wsVideo`,`lb:ws://`)。两版结构和协议能力相同,差异按版本标注,没标的两版一致。商业版 HTTP 端口只认网关 / 内部服务签名(`InternalAuthFilter`,`X-Thinglinks-Internal-Auth`),除 `/actuator` 外直连 18796 一律 403。两版都只对外开放网关。

## 模块

| 子模块 | 内容 |
| --- | --- |
| `video-biz-protocol` | 进程绑定的协议栈:`gb28181/`(见 [gb28181.md](gb28181.md))、`jt1078/`、`onvif/`、`protocol/`(多协议 SPI)、`service/stream`(点播 / 回放 / 下载 / 广播对讲 / 截图 / RTSP 拉流 / 存活探测)、`service/device`(控制 / PTZ / 预置位 / 移动位置 / 订阅)、`service/record` |
| `video-biz` | 协议无关:域 device / gateway / group / media / platform / record / sip / ssrc / stream / hook / jt1078 / audio,另有 `notify`、`ws`、`metrics` |
| `video-entity` | 实体 / VO / DTO / 缓存 VO / 枚举(`enumeration/{gb28181,stream,device,media,hook,jt1078}`) |
| `video-controller` | 业务 / 运维 controller、`anytenant` ZLM hook、4 个 `/inner/video*` 服务间接口(录像流、录像设备控制、订阅续订、出站 RTP 恢复) |
| `video-facade` | boot-impl(`VideoJobHandlerFacadeImpl`、`Local*OpenInnerFacadeImpl`、`RemoteBacked*Service`);cloud-impl(`Remote*OpenInnerFacadeImpl`,HTTP Interface 调 video-server) |
| `video-server` | 启动器 + `startup/` 进程内定时任务与启动任务 |

- 要注入 `SIPSender` / `Commander` / `SipLayer` 的类放 biz-protocol,不放 biz。
- iot-executor 引 boot-impl + cloud-impl + api,不引 biz-protocol。biz 里的 `@EventListener` 会被执行器加载,所以不得注入协议 bean。
- 协议之间不许互相 import(`ProtocolIsolationTest`)。
- 业务层按设备 `accessProtocol` 经 `DeviceAccessProtocolFactory` / `DeviceProtocolResolver` 路由到 `Gb28181` / `Rtsp` / `Onvif` / `Jt1078AccessProtocol`;没重写的操作抛 `UnsupportedOperationException`。
- 没有 ISUP,也不接厂商私有 SDK。

## 能力与协议覆盖

| 能力 | GB28181 | RTSP | ONVIF | JT/T 1078 |
| --- | --- | --- | --- | --- |
| 实时点播 / 截图(`GET /play/snapshot`,只截正在推的流) | ✓ | ✓ | ✓ | ✓ |
| 回放暂停 / 恢复 / 倍速 | ✓(0.25–4) | — | — | ✓(只 1 / 2 / 4) |
| 回放拖动 `seek` | ✓ | — | — | — |
| 下载 `/download/*` | ✓ | — | — | — |
| PTZ 方向 / 变倍 | ✓ | — | ✓ | ✓ |
| 绝对 / 相对定位、校时 `/deviceControl/syncTime` | — | — | ✓ | — |
| 预置位同步 `/ptz/preset/sync` | ✓ | — | ✓ | — |
| 重启 / 布防撤防 / 设备端录像 / 强制关键帧 | ✓ | — | 只有重启、关键帧、看守位 | — |
| 语音广播 / 对讲 `/broadcast/*` | ✓ | — | — | ✓ |

- 截图在开源版 1.5.0 不可用,总报「流信息里没有媒体节点」(`StreamInfo.mediaServer` 没有地方写入)。
- 官网国标页列了 `/deviceControl/syncTime`,但只有 `OnvifAccessProtocol` 实现了,国标设备调用报不支持。
- 表只表示 `*AccessProtocol` 是否重写了方法。前端入口看 `GET /videoDevice/capability`;回放与设备录像检索逐台判定(`supportsPlayback` / `supportsDeviceRecordSearch`):ONVIF 要支持 Profile G,RTSP 要配 `playbackUrlTemplate`。
- `/download/start` 是国标倍速回放取流(缺省 4 倍速),只返回播放地址,平台不存文件(官网写「下载到平台」)。要文件用 `/recordFile/downloadUrl/{id}`(云端录像)。

## 官网接口清单之外的 REST

- `/videoDevice`、`/videoChannel`(`capability`、`syncCatalog`、`forceOffline`,含 `batch/*`);`/sipConfig`(`setDefault` / `refreshCache` / `serverInfo`);`/protocolAccess/list`(各协议监听状态)。
- `/videoMediaServer`(`setDefault`、`testConnection`(商业版改为 POST + 请求体,返回逐项结果:`API` / `IDENTITY` / `HOOK` / `CALLBACK` / `RTP`,前一项 `API` 不通就只返回它;没保存过的节点查不了回调)、`realTimeMetrics/{id}`)、`/videoStreamProxy`、`/videoStreamPush`(商业版另有 `resetPushSecret/{id}`)、`/streamMonitor/{list,overview}`、`/admin/video/ssrc`(见 [stream-resources.md](stream-resources.md))。
- **预置位**:登记簿 `video_channel_preset`(`presetToken` 国标 = 编号字符串,ONVIF = 设备 token;`presetSource` 1 设备同步 / 2 平台设置)。`set` / `delete` 同时改设备与登记簿;`list` 只读登记簿;`sync` 向设备查(国标等 5 秒)并全量覆盖:设备没回名字就保留平台名字,设备上没有的位删掉;`rename` 只改平台名称。
- **移动位置**:`/mobilePosition/latest|history` 读 `video_device_mobile_position`,`subscribe|unsubscribe` 发国标订阅;商业版另写入部标终端的位置,见 [media-access.md](media-access.md)。
- **关联物联网设备(商业版)**:`PUT /videoDevice/linkDevice` 写 `video_device.linked_device_identification`,之后摄像机的上下线和告警同步成那台设备的动作,可以触发场景联动。只能关联 **TCP 协议产品**的设备(其他协议的在线状态由自己的连接决定),一台设备只能被一台摄像机关联。状态没送到会隔 30 秒补发两次,告警不补发(`LinkedDeviceReporter`)。
- **网关映射** `video_gateway_mapping`:只是 CRUD 台账,信令链路不读(商业版已隐藏菜单);级联生效的是 `video_platform_channel`。
- **密钥回显(商业版)**:节点密钥、设备凭据、通道和级联密码不返回,只给 `*Configured` 标志;更新时留空 = 不改,改了节点地址或端口必须重填。通知渠道凭据返回遮住的值,原样提交即保留。
- **数据范围(商业版)**:新 controller 标 `@DataScoped("表")`,设备编号入参标 `@RequireScope` 或过 `VideoDeviceAccessGuard`,新表登记到 `DataScopeTables`。

## 流程与数据

- **点播** `PlayService.doPlay`:分布式锁(device,channel)→ 复用检查(会话在且媒体节点上流还在,否则清理重建,日志 `[流复用失效]`)→ 选节点 → 分配 SSRC + RTP 端口 → `openRtpServer` → INVITE(等 200 OK 10s)→ `TCP_ACTIVE` 时让媒体节点主动连设备端点 → 存 `SsrcTransaction`。空闲 `on_stream_none_reader` → stop。
- **媒体节点选择**:注册时绑默认节点(`is_default`,每租户一条),没有就记 `auto`;点播时 `auto` 先挑默认节点、再退到全部,绑定节点离线也自动换(日志 `[选节点]`)。多台可选时,商业版按 `currentStreams / maxStreams` 选负载最低的(全满也会选),开源版选心跳最近的。商业版不能再登记 ABL 节点。
- **建档来源**:GB28181 由 Catalog 同步(`CatalogSyncManager`);RTSP / ONVIF 手工或 `/onvif/import`;JT/T 1078 先建档后接入。
- 表:`video_device` / `video_channel` / `video_channel_preset`、`video_device_alarm`、`video_device_mobile_position`、`video_device_group` / `_relation`、`video_platform` / `_catalog` / `_channel`、`video_record_plan` / `_file`、`video_notify_subscription`、`video_sip_config`(密码加密)、`video_media_server`、`video_stream_proxy` / `_push`。`deviceRole`:`DEVICE` / `PLATFORM`(下级平台)。
- **存量租户报未知列**:租户库没升级。商业版执行 `docs/db/mysql/1.0.9/tenant.sql`,开源版执行 `docs/db/mysql/tenant/migration/` 下的脚本。商业版升级后,级联平台要停用再启用一次并重新绑定通道。

## 定时任务与集群

- 两处:XXL `VideoJob`(跑在 iot-executor,清单见 [job-scheduling.md](../system/job-scheduling.md);要协议栈的步骤经 cloud-impl 调 `/inner/videoRecordStreamOpen/ensure`(商业版另有 `release`)、`/inner/videoRecordDeviceControlOpen/setRecording`、`/inner/videoOutboundRtpRecovery/recover`、`/inner/videoSubscriptionOpen/renew`),以及 video-server 进程内 `@Scheduled`(节点心跳、级联注册与 Keepalive、ONVIF 告警、存活探测、JT1078 索引、广播对讲与级联录像对账)。进程绑定的协议逻辑只能放后者。
- **单信令节点的原因**:业务会话在 Redis,但 SIP Dialog(`SipDialogRegistry`)与设备 TCP 连接属于发 INVITE 的进程;JT808 长连接在进程内 `Jt808SessionRegistry`,在线状态却在 Redis。模块内另有 `doc/集群部署.md`。
- **指标**:商业版 `sip.invite.*` 只计国标实时点播,`sip.alarms.total` 计收到的告警,重启归零;`sip.devices.*`、`sip.alarms.unhandled` 由 `VideoTenantGauges` 每分钟按企业刷新(标签 `tenant`,查不到为 NaN),多副本取最大值,不要相加。开源版 1.5.0 的计数器一直是 0。
- 多租户:`@DS(BASE_TENANT)` 标在服务层(biz 的 ServiceImpl、biz-protocol 的 `PlayService` / `PlaybackService` / `BroadcastService` / `RecordInfoService` 等),Manager 不标,例外是 `ZLMMediaServerStatusManager` / `ABLMediaServerStatusManager`。按租户遍历的任务经 `TenantListLoader` 取列表。缓存键在 `common/cache/video/*`、`common/lock/video`。

---

> 📌 **最后核对**:2026-12-25,商业版 `298746039`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

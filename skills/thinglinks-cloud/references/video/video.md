# 流媒体(thinglinks-video)总览

独立的视频平台:自研 JAIN-SIP 栈做 GB28181 信令,另接 ONVIF / RTSP / JT/T 1078;媒体面交给 **ZLMediaKit / ABLMediaServer** 集群。**与 IoT 设备模型完全独立**(自有 `VideoDevice`/`VideoChannel`,不依赖 thinglinks-link、不走 MQTT 总线)。

服务名 `thinglinks-video-server`,HTTP 18796,网关前缀 `/video`(路由 id `video`),WebSocket `/wsVideo`(路由 id `wsVideo`,`lb:ws://`);SIP 5060(UDP + TCP)**所有租户共用**。商业版的 HTTP 端口只接受网关 / 内部服务签名(`X-Thinglinks-Internal-Auth`,`InternalAuthFilter`),ZLM hook、浏览器、调试工具都必须经网关进来,直连 18796 一律 403;开源版 1.5.0 开发分支还没有这层校验(待合入:`fix/security-sync-from-pro`)。两版 `thinglinks-video` 代码一致(仅一个契约测试引用的 SQL 路径不同)。

## 模块拆分(协议层独立)

| 子模块 | 职责 |
| --- | --- |
| `thinglinks-video-biz-protocol` | **进程绑定**的协议栈与依赖协议 bean 的服务:`gb28181/`(→ [gb28181.md](gb28181.md))、`jt1078/`、`onvif/`、`protocol/`(多协议 SPI)、`service/stream`(点播 / 回放 / 下载 / 广播对讲 / 截图 / RTSP 拉流 / 存活探测)、`service/device`(设备控制 / PTZ / 预置位查询 / 移动位置 / 订阅生命周期)、`service/record`(通道录像控制) |
| `thinglinks-video-biz` | 协议无关业务:manager / service / mapper,域 device / gateway / group / media / platform / record / sip / ssrc / stream / hook / jt1078 / audio,另有 `notify`(告警通知)、`ws`(状态与告警推送)、`metrics` |
| `thinglinks-video-entity` | 实体 / VO / DTO / 缓存 VO / 枚举(`enumeration/{gb28181,stream,device,media,hook,jt1078}`) |
| `thinglinks-video-controller` | 28 个业务 / 运维 controller、`anytenant` ZLM hook 回调、4 个 `/inner/video*` 服务间接口(录像流、录像设备控制、订阅续订、出站 RTP 恢复),共 32 个 |
| `thinglinks-video-facade` | api;boot-impl(`VideoJobHandlerFacadeImpl`、`Local*OpenInnerFacadeImpl` ×3、`RemoteBacked*Service`);cloud-impl(`Remote*OpenInnerFacadeImpl` ×4,HTTP Interface 调 video-server) |
| `thinglinks-video-server` | 启动器 + `startup/` 下的进程内定时任务与启动任务 |

- **放哪个模块的判据**:要注入 `SIPSender` / `Commander` / `SipLayer` 这类协议 bean 的,放 biz-protocol。
- iot-executor 引 boot-impl + cloud-impl + api,**不引 biz-protocol**(`SipLayer` 等启动器会在执行器里跑起来)。反过来,biz 里的 `@EventListener` 会被加载进执行器进程,所以不得注入协议 bean。
- 协议之间不许互相 import,共用的东西上提到协议包之外(`ProtocolIsolationTest` 守着)。

## 多协议接入(SPI)

业务层只看设备的 `accessProtocol`,经 `DeviceAccessProtocolFactory` / `DeviceProtocolResolver` 路由到 `DeviceAccessProtocol` 的实现(`Gb28181` / `Rtsp` / `Onvif` / `Jt1078AccessProtocol`);协议不支持的操作默认抛 `UnsupportedOperationException`。

| 协议 | 模型 | 媒体面 |
| --- | --- | --- |
| GB28181 | 设备 REGISTER → SIP INVITE 协商 | 设备直推媒体节点 |
| RTSP | 平台调 `addStreamProxy` | 媒体节点去拉 |
| ONVIF | WS-Discovery → SOAP `GetStreamUri` → 按 RTSP 拉 | 同 RTSP |
| JT/T 1078 | JT808 TCP 信令 + 平台收流 | **平台转封装成 PS 后推给媒体节点** |

- **能力位**:前端给不给入口看 `GET /videoDevice/capability`(realPlay / playback / deviceRecordSearch / ptz / broadcast)。回放与设备录像检索是**逐台**判定(`supportsPlayback` / `supportsDeviceRecordSearch(deviceIdentification)`):ONVIF 的 Profile G 可选,RTSP 要配了 `playbackUrlTemplate` 才算支持;GB28181 在 SIP 栈监听时支持,同步录像列表 `POST /playback/deviceRecordList` 由协议层先收齐 RecordInfo 分包再返回(见 [gb28181.md](gb28181.md))。
- 各协议细节(Hook 凭据、JT1078、ONVIF、RTSP、主动拉流设备的在线状态)见 [media-access.md](media-access.md)。
- 设备接入步骤见 [device-onboarding.md](device-onboarding.md);在线状态与事件见 [runtime-state.md](runtime-state.md);SSRC / RTP 端口 / 录像等媒体资源见 [stream-resources.md](stream-resources.md);排查见 [troubleshooting.md](troubleshooting.md)。

## 能力与协议覆盖

| 能力 | GB28181 | RTSP | ONVIF | JT/T 1078 |
| --- | --- | --- | --- | --- |
| 实时点播 / 截图(`GET /play/snapshot`,只截**正在推**的流) | ✓ | ✓ | ✓ | ✓ |
| 回放暂停 / 恢复 / 倍速 | ✓(0.25–4 五档) | — | — | ✓(倍速只 1 / 2 / 4) |
| 回放拖动 `seek` | ✓ | — | — | — |
| 下载 `/download/*` | ✓(只走国标 INVITE) | — | — | — |
| PTZ 方向 / 变倍 | ✓ | — | ✓ | ✓ |
| 绝对 / 相对定位、校时 `/deviceControl/syncTime` | — | — | ✓ | — |
| 预置位查询同步 `/ptz/preset/sync` | ✓ | — | ✓ | — |
| 重启 / 布防撤防 / 设备端录像 / 强制关键帧 | ✓ | — | 只有重启、关键帧、看守位 | — |
| 语音广播 / 对讲 `/broadcast/*` | ✓ | — | — | ✓ |

表里是「协议实现覆盖了没有」(按 `*AccessProtocol` 是否重写对应方法),具体某台设备还要看它自己的能力。播放输出 RTMP / RTSP / HLS / FLV / WS-FLV / WebRTC(`MediaNodeService.buildStreamUrls`)。

## REST 面(按前缀)

| 前缀 | 内容 | 细节见 |
| --- | --- | --- |
| `/videoDevice`、`/videoChannel` | 设备 / 通道档案;`capability`、`syncCatalog`、`forceOffline`(含 `batch/*`) | [device-onboarding.md](device-onboarding.md) |
| `/play`、`/playback`、`/download`、`/broadcast` | 点播 / 回放 / 下载 / 广播对讲 | [stream-resources.md](stream-resources.md) |
| `/ptz`、`/deviceControl` | 云台、预置位、远程控制 | 下文「预置位」 |
| `/sipConfig`、`/protocolAccess` | SIP 接入配置(`setDefault` / `refreshCache` / `serverInfo` 即「SIP 节点」页);各协议监听状态 | [device-onboarding.md](device-onboarding.md) |
| `/videoMediaServer`、`/videoStreamProxy`、`/videoStreamPush`、`/streamMonitor` | 媒体节点、拉流代理、推流登记、在线流 | [media-access.md](media-access.md) |
| `/recordPlan`、`/recordFile` | 录像计划(`activate` / `deactivate`)、录像文件(`playUrl` / `downloadUrl` 取对象存储地址) | [stream-resources.md](stream-resources.md) |
| `/platform`、`/platformCatalog`、`/platformChannel` | 国标级联(上级平台、推送目录、通道授权) | [gb28181.md](gb28181.md) |
| `/deviceAlarm`、`/notifySubscription` | 告警台账与处理、告警通知订阅 | [runtime-state.md](runtime-state.md) |
| `/mobilePosition`、`/deviceGroup`、`/deviceGroupRelation`、`/videoGatewayMapping` | 移动位置、分组树、网关协议映射台账 | 下文 |
| `/admin/video/ssrc` | SSRC 池对账 / 重置 / 可用量 | [stream-resources.md](stream-resources.md) |

- **预置位**:平台侧登记簿 `video_channel_preset`(`presetToken` 是协议原生标识:国标 = 编号字符串,ONVIF = 设备 token;`presetSource` 1 设备同步 / 2 平台设置)。`/ptz/preset/set|delete` 同时改设备与登记簿;`list` 只读登记簿,不发命令;`sync` 向设备查(国标 PresetQuery 等 5 秒)并**全量覆盖**:设备没回名字就保留平台上起的名字,设备上已不存在的位直接删掉;`rename` 只改平台侧名称(国标不传名字)。协议不支持查询时直接报错,不返回空列表。
- **移动位置**:`/mobilePosition/latest|history` 读 `video_device_mobile_position`,`subscribe|unsubscribe` 发国标 MobilePosition 订阅。
- **网关协议映射** `video_gateway_mapping`(源协议 / 源设备通道 → 国标编号 + 目标上级平台):目前只是 CRUD 台账,级联推送与信令链路都不读它;级联真正生效的是 `video_platform_channel`。
- **媒体节点选择**:设备注册时绑定默认节点(`is_default = 1` 里心跳最近的一台),没有就记占位 `auto`;点播时 `auto` 先从默认节点里挑、再退到全部节点,绑定的节点离线也会自动换一台(日志 `[选节点]`)。默认节点用 `POST /videoMediaServer/{id}/setDefault` 切换,每租户一条。

## 关键流程(结论)

- **点播** `PlayService.doPlay`:分布式锁(device,channel)→ 复用检查(会话仍在且媒体节点上流还在才复用,否则清理重建,日志 `[流复用失效]`)→ 选节点 → 分配 SSRC+RTP 端口 → `openRtpServer` → SIP INVITE(等 200 OK,10s)→ `TCP_ACTIVE` 时先让媒体节点主动连上设备给的媒体端点 → 存 `SsrcTransaction` → 出多协议 URL;空闲 `on_stream_none_reader` → stop(BYE+释放)。
- **设备 / 通道从哪来**:GB28181 由 **Catalog** 应答同步入库(`CatalogSyncManager`);RTSP / ONVIF 手工建档或 `POST /onvif/import` 导入(带默认通道);JT/T 1078 **先建档后接入**,未建档终端注册按标准回 `0x04`,不自动建档。
- **在线状态**统一走 `updateDeviceLiveness`(HLC 事件时钟定序),协议包里不自己写库;保活超时置离线由 XXL `deviceKeepaliveTimeoutCheckJobHandler` 负责,接入链路不做超时判断。

## 数据 / 部署 / 多租户(结论)

| 维度 | 结论 |
| --- | --- |
| 表基线 | `video_device` / `video_channel` / `video_channel_preset`、`video_device_alarm`、`video_device_mobile_position`、分组双表(`video_device_group` / `_relation`)、`video_gateway_mapping`、级联三表(`video_platform` / `_catalog` / `_channel`)、`video_record_plan` / `video_record_file`、`video_notify_subscription`、`video_sip_config`(SIP 密码 AES)、`video_media_server`、`video_stream_proxy` / `video_stream_push`。存量租户升级走 `docs/db/mysql/1.0.9/tenant-schema.sql` |
| 新租户建表(商业版) | 开发分支的 `thinglinks-tenant-datasource-init` 建表脚本 `schema/mysql/thinglinks_base.sql` 落后于 1.0.9:缺 `video_sip_config.ip_whitelist`、`video_media_server.is_default`、`video_record_plan.device_identification` / `channel_identification`(及 `idx_record_plan_channel`),还留着已删的 `storage_path` 与 `video_gateway_mapping.register_status` / `last_register_time`。实体里有这些列,新开通的租户查 SIP 配置、媒体节点、录像计划会报未知列。待合入:`hotfix/2026.12-gateway-tenant-init`(`42e2c0826`)起同步;在此之前开的租户按 1.0.9 `tenant-schema.sql` 对应段补列。开源版 1.5.0 的建表脚本已是新结构 |
| 设备档案 | `deviceRole`:`DEVICE`(设备)/ `PLATFORM`(下级平台) |
| 定时任务 | 两处:**XXL-Job**(iot-executor 的 `VideoJob`,10 个 handler,清单见 `../system/job-scheduling.md`。任务入口经 boot-impl 在执行器本地跑;需要协议栈的那一步经 cloud-impl 调 video-server:录像计划拉流 / 设备端录像控制 `/inner/videoRecordStreamOpen/ensure`、`/inner/videoRecordDeviceControlOpen/setRecording`,SSRC 对账前的出站 RTP 恢复 `/inner/videoOutboundRtpRecovery/recover`,订阅续订 `/inner/videoSubscriptionOpen/renew`)与 video-server 进程内的 `@Scheduled`(SIP 节点心跳续期、上级平台注册续期与 Keepalive、ONVIF 告警轮询、主动拉流设备存活探测、JT1078 租户索引、ONVIF 告警订阅对账、广播对讲恢复对账、级联录像查询投递恢复等)。进程绑定的协议逻辑只能放后者 |
| 多副本 | 每个副本要有**设备能直连的独立地址**(`SIP_PUBLIC_HOST` / `SIP_PUBLIC_PORT`),不能藏在负载均衡后面:GB28181 的 BYE 按注册地址原路回,JT1078 按指令里的地址推流,配错**不报错,只是没画面**。**JT/T 1078 目前只能单副本**:终端长连接在进程内的 `Jt808SessionRegistry`,在线状态却在 Redis,多副本会「显示在线、点播失败」。**GB28181 现在也应只用一个信令执行节点**:业务会话在 Redis,但 SIP Dialog(`SipDialogRegistry`)与设备 TCP 连接属于发出 INVITE 的进程,点播 / 回放 / INFO / BYE 必须由该节点发;设备在 NAT 后时换节点发信令还会改变源地址。设备归属路由与跨副本代发完成前别给 GB 信令扩副本。详见模块内 `doc/集群部署.md` |
| 上行来源 | 设备 SIP/RTP、JT808/1078 TCP、ONVIF SOAP、ZLM hook,**不走 MQTT/Kafka 总线** |
| 推前端 | Spring WebSocket(`TextWebSocketHandler`:`DeviceStatusWebSocketHandler` / `AlarmPushWebSocketHandler` / `MediaServerMetricsWebSocketHandler`,由 `@ServerEndpoint` 迁来),租户隔离 `WebSocketAuthGuard.requireSameTenant`;设备状态与媒体指标连接的定时推送另用握手时冻结的身份快照(见 [runtime-state.md](runtime-state.md)) |
| 多租户 | `@DS(BASE_TENANT)` 标在服务层:biz 的 ServiceImpl,以及 biz-protocol 里直接对外的服务类(`PlayService`、`PlaybackService`、`BroadcastService`、`RecordInfoService`…)和少数 listener;Manager 不标,例外是执行器调用链入口的 `ZLMMediaServerStatusManager` / `ABLMediaServerStatusManager`。GB28181 按 sipId 查 Redis 路由租户(见 [gb28181.md](gb28181.md));JT1078 按手机号查 Redis 全局 Hash `def_jt1078_tenant_index`(`Jt1078TenantRouter`,Netty IO 线程复用,用完必须 `clear()`);hook 租户按 `@<tenant>` 后缀解析、组织取库里的媒体节点行;video-server 按租户遍历的任务经 `TenantListLoader` 取租户列表(依赖未就绪时短退避,判据见 `../system/service-rpc.md`);SSRC/RTP 端口池 + 分布式锁保证集群安全 |
| 缓存键域 | `common/cache/video/{audio,device,hook,jt1078,media,platform,record,sip,ssrc,stream,subscribe}` + `common/lock/video` |

## ⚠️ 反幻觉

- video 不是 IoT 设备的一部分,别与 link 物模型/MQTT 上行混谈。
- 信令类(`SIPSender` / `SIPProcessorObserver` / transmit 一族)在 **biz-protocol**,不在 biz。
- 旧 `VideoDeviceInfo*` / `VideoDeviceChannel*` 全家已删,按新 `device` 域类名找。
- **没有 ISUP**,也不接大华 NetSDK 等厂商私有 SDK;海康、大华设备按 GB28181 接入。
- 媒体能力来自 ZLM/ABL,本模块是控制面 —— **JT/T 1078 例外**,平台自己收流、转封装、转推。
- ONVIF / RTSP 设备不注册、不发心跳,被心跳超时扫描整类豁免;它们的在线状态另有来源(代理流到达 + 周期探测),见 [media-access.md](media-access.md)。
- 别把「下载」说成文件下载:`/download/start` 是国标倍速回放取流,返回的是播放地址;要文件找 `/recordFile/downloadUrl/{id}`(云端录像)。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`,视频生产代码到 `b182161a3`;待合入分支 `hotfix/2026.12-gateway-tenant-init`)与开源版 `thinglinks`(`feature/202612_v1.5`)`thinglinks-video` 代码一致。

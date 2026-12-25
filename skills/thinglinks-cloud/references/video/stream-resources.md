# 视频媒体资源(SSRC / RTP 端口 / 会话缓存 / 录像)

> 官网:[播放与录像接口](https://thinglinks.mqttsnet.com/develop/business/video/playback.md)、[视频监控](https://thinglinks.mqttsnet.com/guide/video.md)、[定时任务](https://thinglinks.mqttsnet.com/develop/backend/scheduled-job.md)。本篇只写官网没有的代码细节。

## Redis 资源

| 资源 | 管理类 | 结构 |
| --- | --- | --- |
| 入站 SSRC 池 | `SsrcPoolService` → `SsrcPoolManager` | 每节点一个 Hash:SSRC → `free` 或 `设备:通道` |
| SSRC 事务 | `SsrcTransactionManager` | 设备 Hash:Call-ID → `SsrcTransaction` |
| RTP 接收端口 | `RtpPortService` → `RtpPortManager` | 节点 Hash:端口 → `free` 或占用者 |
| 流信息 | `StreamInfoService` → `StreamInfoManager` | 设备 Hash:`通道_流类型` → `StreamInfo` |
| 出站 RTP(级联) | `SendRtpInfoManager`、`SendRtpPortManager`、`CachePlusOutboundSsrcStore`、`OutboundRtpResourceLeaseCoordinator` | 每租户会话 Hash |
| 断流计数 | `StreamRecoveryCounterManager` | 副本间共享 |
| Hook 订阅 | `HookSubscribe` | Redis 元数据(TTL 5 分钟)+ 本地回调 |

- 这些 Manager 只做 Redis 读写,放在 biz,执行器可用。部分不带 `@DS`(如 `SipInviteSessionManager`),调用前先 `ContextUtil.setTenantId`。
- SSRC 10 位:第 1 位 0 实时 / 1 历史,2–5 位 SIP 域后 4 位,6–10 位序号。耗尽发 `SsrcPoolExhaustedEvent` 并抛异常。
- 接收端口取 `rtpPortRange`,只用偶数;出站端口只取 `sendRtpPortRange`,不回退,操作在「租户 + 节点」锁下(商业版的接收端口也加锁)。
- 对账 XXL `ssrcPoolReconcileJobHandler`:先经 video-server 恢复出站会话(WAIT_ACK / STARTING / SENDING / 终态),再对账入站 SSRC、出站 SSRC 与发送端口,两步独立。出站有 165 秒保护窗,名义回收约 225 秒。
- 手动:`POST /admin/video/ssrc/{reconcile|reset}/{mediaIdentification}`、`GET .../available/{mediaIdentification}`。

## 点播 / 回放 / 下载

- 回放、下载、录像查询先过 `PlaybackRequestGuard`(只读设备 / 通道),必须在分配资源和发信令之前调用。倍速校验 `requireSupportedPlaybackSpeed`。
- 下载 `DownloadService`(`requireGbStart`,不经 SPI):INVITE `s=Download`,等 200 OK 15 秒;设备发 MediaStatus `NotifyType=121` 时 `MediaStatusNotifyMessageHandler` 自动停。没有进度查询接口。
- **暂停 / 恢复要连带媒体节点**(`PlaybackService`):PAUSE 前 `pauseRtpCheck`,RESUME 前 `resumeRtpCheck`,否则 ZLM 按收流超时关接收器、恢复后黑屏。失败报「回放媒体接收器不可用」;INFO 失败反向补偿。
- 停流 BYE 只能由发 INVITE 的进程发,见 [gb28181.md](gb28181.md)。
- JT1078 下发是异步的,`StreamReadyAwaiter` 等流就绪(`stream-ready-timeout-millis` 15 秒)。
- **断流自动恢复**(`StreamAutoRecoveryListener`,只看 `userInitiated`):商业版只在国标实时点播被设备 BYE 时执行,间隔 5 / 10 / 20 秒,5 分钟内最多 3 次(成功也不清零),用完发 `STREAM_CLOSE` 通知;用户停止会取消等待中的重试。回放、下载不恢复。开源版 1.5.0 的发布点都写死 `true`,不会触发。
- **设备应答了却不发画面**(`on_rtp_server_timeout`):商业版释放会话、SSRC 和端口,只通知不重试(日志 `[rtp-timeout]`);开源版没有监听器,占用到下次点播同一通道。

## 录像

- `planType` `1` 云端录像:`on_record_mp4` → `MediaRecordMp4EventListener` 从节点下载 → base 文件服务上传 → `video_record_file`(`fileId`)。其他值为设备端录像:要绑定设备通道且 `supportsDeviceRecordControl()`,建计划过设备数据范围闸门。
- **云端录像的流**:商业版各协议都自动拉流,画面到了再录(一轮最多等 10 秒),录在画面所在的节点;正在录的流没人看也不关,窗口结束、停用或删除计划后停录并收流。开源版只录计划填的节点(`mediaIdentification` 必填),自动拉流只支持国标,没人看时流会被关掉。
- 调度 `executeRecordPlanScheduleJobHandler`,同一计划跨执行器加锁。结果 `RecordScheduleResult`:`skipped` = 抢锁失败、已在目标状态、缺绑定 / 节点 / 执行通道、流没拉起,不算失败也不代表在录;`failed > 0` 任务返回失败(「录像计划调度部分失败」)。日志 `录像计划调度完成 … succeeded=…, skipped=…, failed=…`。
- 设备端录像只在窗口边界下发一次;没有「是否在录」查询,状态由平台记(商业版 `RecordPlanStateManager`,开源版 `DeviceRecordStateManager`),确认收到才翻转,读状态失败按未开录重发。
- `scheduleRule` 解析在 `RecordScheduleRule`:空按全天;保存 / 启用时校验,调度遇无效规则一律不录(「调度规则无效，本计划不录制」)。
- 单个文件超过 `spring.servlet.multipart.max-file-size`(模板:商业版 512MB,开源版 64MB)就传不上去,要缩短分段时长。录像目录不在节点 HTTP 根目录下时,商业版自动给节点加虚拟目录,开源版下载 404。
- 补传与 MP4 事件抢同一把锁。`tryLockAndRun`:`isLocked()=false` 只表示没抢到,商业版的业务异常直接抛出;开源版异常也返回未加锁,补传失败被当成跳过、不累计次数。
- 上传失败 `fileId` 为空,`retryRecordFileUploadJobHandler` 补传后删节点副本(`[录像本地回收]`);`cleanExpiredRecordFilesJobHandler` 按 `retentionDays` 清理。

---

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

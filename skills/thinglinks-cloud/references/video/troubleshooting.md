# 视频问题排查(按现象)

> 官网:[视频监控](https://thinglinks.mqttsnet.com/guide/video.md)、[国标接入与级联](https://thinglinks.mqttsnet.com/develop/business/video/gb28181.md)、[流媒体服务](https://thinglinks.mqttsnet.com/guide/video-media.md)、[部署流媒体服务](https://thinglinks.mqttsnet.com/deploy/zlmediakit.md)。本篇只写官网没有的代码细节。

官网表里已有的现象(注册 403、无通道、点播超时、浏览器黑屏、auth failed)先按官网查,下面是补充。链路分四段,多数「没画面」是某段不通且不报错:① 设备 → 媒体节点 RTP(1078 是终端 → 平台 → 节点)② 节点 → 网关 hook ③ 平台 → 设备 / 节点(SIP、JT808、openAPI)④ 浏览器 → 节点。

## 平台与接入

| 现象 | 判据 / 处理 |
| --- | --- |
| 协议不可用 / 「SIP 节点」无节点 | `GET /protocolAccess/list` 给原因,启动日志 `[SIP]` / `[JT808]` / `[JT1078]`;节点列表查 Redis 与节点心跳 |
| 媒体节点一直离线但 hook 能到 | 离线只由心跳任务判,查平台到节点 openAPI(「测试连接」,`[ZLM-心跳失败]`) |
| 国标注册失败 / 设备回 200 OK 后立刻 BYE | 判定顺序与 `sip_id` 冲突见 [gb28181.md](gb28181.md);设备收到 401 后仍不带认证重发,多半没填密码 |
| JT1078 回 `0x04` / 注册成功但不在线 | 未建档或标识与手机号不一致;`[JT808] 鉴权码不匹配`(`authSecret` 空时 = 手机号)。见 [media-access.md](media-access.md) |
| 上线后很快离线 / 状态来回跳 | 设备心跳周期超过平台「间隔 × 次数」;`[设备存活] CAS 拒绝` 是正常丢弃 |
| 通道名乱码 / 大 NVR 不同步 | 设备档案 `charset`;调高自动建档通道上限 |
| JT1078 无通道 | 存量设备「通道数」为空,编辑填上保存即补出 |

## 点播

| 现象 | 判据 / 处理 |
| --- | --- |
| 「设备未应答 INVITE(超时 10000ms)」 | 抓 5060 看有无 200 OK |
| INVITE 成功一直转圈 | 节点收流端口抓包,看平台是否收到 `on_stream_changed` |
| `TCP_ACTIVE` 失败 | 媒体节点必须能主动连到设备 200 OK 给的端点;否则换 `UDP` / `TCP_PASSIVE` |
| 播放 / 推流被节点拒绝 | 规则见 [media-access.md](media-access.md)。商业版:设备播放地址 10 分钟过期,每次播放前重取;推流要登记、启用并带 `pushKey`,换过密钥要更新设备上的地址。开源版:外部推流未登记、拉流代理页建的流都会被拒 |
| 拉流代理保存失败或没画面(商业版) | 看 `last_error` 与 `[stream-proxy]`;拉流的是媒体节点,来源要它能访问 |
| hook 全部 401 / 503 | 节点关了自动配置(`[ZLM-心跳] 节点未开启自动配置`),编辑打开;503 是 Redis / 数据库不可用 |
| hook 回不来 | `hookHost` 不合法会回落全局前缀(「DB hookHost 不满足安全 Hook URL 约束」);换网后旧地址失效;在节点机器上直接请求网关 |
| hook 全部 403「请通过网关访问」 | 商业版回调指向了 18796,改网关前缀(`[internal-auth]`) |
| RTSP / ONVIF 点播失败 | 拉流的是媒体节点,从它的网络 ffplay;`[RTSP拉流]`;商业版直接返回节点给的原因(8 秒超时) |
| RTSP / ONVIF 在线状态不对 | 判据见 [media-access.md](media-access.md);`[存活探测]` / `[RTSP 存活探测]`,连续 3 次(每 5 分钟)才离线;用 ffprobe 试档案里的完整地址 |
| ONVIF 扫不到 / 认证失败 | 不同二层网段或容器 bridge 收不到组播;设备时间偏差大,先对时 |
| 截图报「流信息里没有媒体节点」 | 开源版 1.5.0 的缺陷,见 [video.md](video.md) |
| JT1078 预览下发成功没画面 | `media-port` 未配,或 `media-ip` 与 `sip.public-host` 都空;终端到不了 media 端口;多副本 |
| 有画面没声音 | `on_publish` 的 `enable_audio=false`;设备是否开音频编码 |

## 回放 / 录像 / 控制 / 推送

| 现象 | 判据 / 处理 |
| --- | --- |
| 无回放入口、控制按钮缺失或报不支持 | 能力按协议与台判定,见 [video.md](video.md) |
| 「录像片段查询超时」 | 15 秒内要收齐分包;缩短时段;多副本时应答到了别的副本 |
| 回放暂停恢复黑屏 / 「回放媒体接收器不可用」 | 节点 openAPI(`pauseRtpCheck` / `resumeRtpCheck`)不通 |
| 计划不录 / 云端录像无文件 | 看调度日志的 skipped / failed 与 `fileId`,见 [stream-resources.md](stream-resources.md);没选通道不录;`fileId` 为空先看文件大小上限 |
| 断流后不自动恢复 | 开源版 1.5.0 不触发;商业版 1.0.9 只恢复国标实时点播,见 [stream-resources.md](stream-resources.md) |
| 告警不弹窗、订阅无通知;ONVIF / RTSP / JT1078 上下线不实时刷新 | 开源版 1.5.0 的缺口,见 [runtime-state.md](runtime-state.md)。商业版查 `[视频通知]`:没有接收人、短信没填手机号都会跳过 |
| ONVIF 告警收不到 | 对账任务重建订阅(启动 60 秒后,每 5 分钟);开源版订阅过期后不续,重启 video-server |
| 上级平台点播 503 | 已知缺陷,见 [gb28181.md](gb28181.md) |
| 前端收不到推送 | `/anyone/videoSocket/{deviceStatus,alarm}/{tenantId}` 按租户校验 |
| 告警点「解决」没反应 | 必须先「确认」(商业版会报错提示) |
| 视频页报未知列 | 租户库没升级,见 [video.md](video.md) |
| 多副本下挂断丢失、流停不下 | 各副本独立 `SIP_PUBLIC_HOST`,国标只用一个信令节点;`[BYE] 未找到 dialog` |
| 删设备后分组还在 | 有其他设备 / 子分组的分组保留,手工整理 |
| SIP 回 413 | `Content-Length` 缺失 / 不一致 / 超 512 KiB |

## 配置(`thinglinks-video-server.yml`,缺省值)

- `sip.port` 5060;`sip.public-host` / `public-port`(`SIP_PUBLIC_HOST` / `PORT`,不在本机网卡上属正常)。
- `sip.register-time-interval` 60(级联 Expires);`sip.timeout` 5000 ms;报文上限见 [gb28181.md](gb28181.md)。
- `media.hook-domain-prefix`(`VIDEO_HOOK_DOMAIN_PREFIX`);`media.media-rest.*` 连接 5s、读 10s、重试 3 次(1s 起 ×2;商业版只在没收到应答时重试)。
- `notify.domain` 空;JT1078 与存活探测项见 [media-access.md](media-access.md)。
- 进程内任务周期见代码 `@Value`:`video.jt1078.tenant-index-reconcile-*`(600000ms)、`video.onvif.alarm-reconcile-*`(300000ms)、`video.gb28181.audio-broadcast-reconcile-interval-ms` / `record-info-reconcile-interval-ms`(5000ms)、`video.tenant-lookup.*`(重试 4 次,2500ms 起 ×2)。

## 日志前缀

`[JT1078]` / `[JT808]`、`[国标级联]` / `[平台注册]` / `[平台级联]`、`[ONVIF]` / `[ONVIF 导入]`、`[Catalog全量]` / `[CatalogNotify]`、`[ZLM]` / `[ABL]` / `[媒体服务节点]` / `[媒体API重试]`、`[SIP]` / `[SIP白名单]` / `[Keepalive]` / `[心跳监控]`、`[设备存活]`、`[存活探测]`、`[RTSP拉流]` / `[拉流代理]`(商业版 `[stream-proxy]` / `[stream-push]`)、`[SSRC对账]`、`[流恢复]` / `[流复用失效]`、`[设备对讲]` / `[对讲]`、`[HookSubscribe]`、`[WS-设备状态]` / `[WS-媒体指标]`、`[录像本地回收]` / `[录像计划]`、`[回放控制]`、`[视频通知]`、`[rtp-timeout]`、`[BYE]` / `[SIP Dialog]`、`[设备删除]`、`[internal-auth]`。

## 测试

- Redis 门禁用例带 `@EnabledIfSystemProperty(named = "thinglinks.redis.integration", matches = "true")`,不开就静默跳过,要看 surefire 的 skipped 数。开启时给 `-Dthinglinks.redis.host` / `port`(集群另要 `thinglinks.redis.cluster.nodes` / `username` / `password`)。
- zsh 里别把多个 `-D` 塞进一个变量展开(不分词,开关失效)。

---

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

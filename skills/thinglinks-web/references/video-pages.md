# 视频模块前端(`src/views/video`)

> 官网:[视频监控](https://thinglinks.mqttsnet.com/guide/video.md)、[流媒体服务](https://thinglinks.mqttsnet.com/guide/video-media.md)、[录像与回放](https://thinglinks.mqttsnet.com/develop/business/video/playback.md)。本篇只写官网没有的代码细节。

以商业版为准,标「商业版」的开源版 1.5.0 没有。接口 `src/api/video/`(`/video`),单测 `tests/unit/video/**` 与 `tests/unit/components/video/player/**`。后端链路见 [video.md](../../thinglinks-cloud/references/video/video.md)、[troubleshooting.md](../../thinglinks-cloud/references/video/troubleshooting.md)。

## 页面 → 源码

| 页面 | `views/video/` | 接口(`api/video/`) / 要点 |
| --- | --- | --- |
| 首页 / 地图 / 统计 | `home`、`dashboard/{map,stats}` | 首页快捷入口按菜单 path 硬编码 |
| 设备 / 通道 | `device/{info,channel}` | `info/info.data.tsx` + `gb28181Form.ts` 组装 `protocolConfig`;ONVIF 导入 `onvif` |
| 实时监控与对讲 | `device/live` | `stream/{play,broadcast}.ts`;商业版另有预置位(`PresetList.vue`)和轮巡(`hooks/useTour.ts`,只占选中的窗格) |
| 告警 / 订阅 / 分组 / 位置 | `device/{alarm,group,position}` | `alarm.ts` 的 `list` / `handleAlarm` 别用,商业版后端已删 |
| 设备侧 SIP 参数(只读) | `device/sipConfig` | `getSipConfigInfo`,和下一行的配置管理不是一个接口 |
| SIP 接入配置 / 节点 / 协议 | `sip/{config,nodes,protocols}` | `sip/sipConfig.ts`(`{id}/setDefault`、`refreshCache`)、`sip/protocol.ts`(`/video/protocolAccess/list`);权限 `video:sip:config:*` |
| 媒体服务器 / 代理 / 推流 | `media/{server,proxy,push}` | 起播 `getPlayUrl` |
| 录像计划 / 回放 | `record/{plan,playback}` | `record/{plan,file}.ts`、`stream/{playback,download}.ts`;权限 `video:record:plan:*` |
| 级联平台 | `platform/info` | `platform/{info,catalog,channel}.ts`;启停 `{id}/enable?enable=`;绑定传 `deviceChannelIds`,`unbind` 拼 URL,都是设备通道 ID、不是关联记录 ID(开源版页面传 `channelIds`,后端不认,绑定无效);权限 `video:platform:{info,catalog}:*`、`video:platform:channel:bind/unbind` |
| 网关映射(商业版已隐藏菜单) | `gateway/mapping` | `gateway/mapping.ts`(`/video/videoGatewayMapping`);权限 `video:gateway:mapping:*` |

卡片列表在 `components/video/**/Video*CardList.vue`,跳详情用 `useGoById`。

## 播放器 `components/video/player`

`VideoPlayer.vue` 按 `playerType` 切子播放器:`jessibuca`(默认)/ `flv` / `hls` / `webrtc` / `native`。切换时旧子组件在 `onBeforeUnmount` 自行销毁,外层不要重复 destroy。

- `flv.js` / `hls.js` 是 npm 依赖,由 `playerLoaders.ts` 按需加载。Jessibuca v3.2.0 原样放在 `public/jessibuca/`(SHA-256 见 `player/README.md`,GPL-3.0,见 `public/licenses/NOTICE.txt`);`public/resource/jessibuca-pro/` 只是兼容适配层,不是 Pro 发行包。
- 选地址用 `resolvePlayUrl({ playerType, pageProtocol, urls })`:https 页面取 `rtcs / wssFlv / httpsFlv / httpsHls`,http 页面取 `rtc / wsFlv / flv / hls`。**只用后端给的地址,不回退、不改写,不要拿当前域名拼**;缺失或非法抛 `PlayUrlResolutionError`(`MISSING_URL / INVALID_URL / INVALID_SCHEME / UNSUPPORTED_PLAYER_TYPE / UNSUPPORTED_PAGE_PROTOCOL`)。
- **设备播放地址 10 分钟过期(商业版)**:切换播放器、查看或复制地址前先用 `streamInfo` 重取(`live/index.vue#refreshPlayAddress`),不要缓存。
- HLS(商业版)优先用 hls.js,分片请求要带播放地址的参数(`HlsPlayer.vue#withPlaylistQuery`),去掉后跨域播放失败。
- WebRTC(`webrtcExchange.ts`):本地 SDP 原文 POST 到后端地址,响应必须是 `code: 0`、`type: "answer"`、`sdp` 非空;音频只协商 PCMA/8000,否则直接失败。
- 释放 HLS:先 `removeAttribute('src')` 再 `video.load()`。**不要写 `video.src = ''`**,浏览器会拿当前页面地址再发一次请求。

## 对讲与回放

- 对讲接口用 `isTransformResponse: false` + `errorMessageMode: 'none'`,透传 `AbortSignal`。页面卸载时 `broadcastUnload.ts` 发 keepalive DELETE 补停。
- 按钮是否可点看 `live/types.ts#getTalkDisabledReason`:GB28181 要通道 `talkCapability` 且该路画面正在播放;其它协议(如 JT1078)看 `GET /video/videoDevice/capability` 的 `broadcast`(按设备缓存,查询失败当不支持,不需先起预览)。
- 能力位 `{ realPlay, playback, deviceRecordSearch, ptz, broadcast }` 只控制入口显隐。`deviceRecordSearch` 为真只代表能列出录像,不代表能起播(ONVIF Profile G)。
- 回放播放器候选由 `playbackPlayer.ts#getPlaybackPlayerTypes` 决定(设备侧多试 WebRTC,剔除没给地址的类型);会话切换并发在 `playbackSessionCoordinator.ts`。下载只对 `cloud` 且选中文件时可用。

## 表单与接口陷阱

- 云台 `device/ptz.ts` 的 `/ptz/control` 收 **JSON 体**(`data`),direction / stop / 预置位收 query;传错只看到 400。
- ZLM 媒体节点**必须开 `autoConfig`**(Hook 凭据靠自动下发激活),表单用 `dynamicRules` 拦截。
- **密钥不回显(商业版)**:详情只有 `*Configured`,编辑时留空 = 不改。`testConnection` 用 POST,编辑时传 `id`、密钥可空,返回逐项结果,由 `media/server/CheckResult.vue` 显示;改了地址或端口必须重填。
- 启用状态下拉框的值是字符串,`Boolean('false')` 是 true,要用 `String(v) === 'true'`。
- JT1078 设备标识是终端手机号,要填通道数。RTSP 填了回放模板(`streamSourcePlaybackTemplate` → `protocolConfig.streamSource.playbackUrlTemplate`)才算支持设备侧回放;**清空模板要发空串**,省略字段后端当不修改。
- 录像排程组件 `VideoRecordScheduleRule`(`components/Form/src/components/Video/RecordScheduleRuleEditor.vue`)。
- 告警推送(`device/alarm/index.vue`):`useWebSocket` 连 `/api/wsVideo/anyone/videoSocket/alarm/<tenantId>?Token=…&TenantId=…`。它的重试计数只增不减,每轮断线后要**新建实例**。残留另一个令牌的 `Token` Cookie 时网关回 400。

> 📌 **最后核对**:2026-12-25,商业版 web `7ad7a5a6`(1.0.9),开源版 `fa656ad7`(1.5.0)只核对了与商业版的差异;官网比对 2026-12-22。

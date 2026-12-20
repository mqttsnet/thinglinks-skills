# 视频模块前端(`src/views/video`)

接口在 `src/api/video/`(前缀 `ServicePrefixEnum.VIDEO` = `/video`),文案在 `locales/lang/*/video/`,单测在 `tests/unit/video/**` 与 `tests/unit/components/video/player/**`。后端链路、能力位和排障见 `thinglinks-cloud` 的 [video.md](../../thinglinks-cloud/references/video/video.md) 与 [troubleshooting.md](../../thinglinks-cloud/references/video/troubleshooting.md)。

## 页面地图

```
views/video/
├── home/                    视频首页(sections/QuickActionsSection 快捷入口按菜单 path 硬编码跳转)
├── dashboard/               map(通道地图)/ stats(统计看板)
├── device/
│   ├── info/                设备:index / Edit / detail / OnvifDiscoverModal(ONVIF 发现与导入)/ gb28181Form.ts
│   ├── channel/             通道
│   ├── live/                实时预览 + 语音对讲(components/ControlPanel·SourceTree·TourConfig·VideoCell,hooks/useTalk·talkPushExchange)
│   ├── alarm/               告警(WebSocket 实时推送)+ subscription/(告警订阅)
│   ├── group/ position/     分组(SelectDeviceModal 每次打开重新拉取)/ 移动位置
│   └── sipConfig/           只读的 SIP 信息页(getSipConfigInfo)
├── sip/                     config(SIP 接入配置 CRUD、设默认、刷新缓存、自动建档开关)/ nodes(集群节点,只读)/ protocols(接入协议说明,只读)
├── media/                   server(媒体节点)/ proxy(拉流代理,含 Player.vue)/ push(推流)
├── record/                  plan(录像计划,排程规则编辑器、启停)/ playback(录像回放 + 下载;components/ 下 ChannelSelector·PlaybackControls·RecordFileList·RecordTimeline)
├── platform/info/           级联平台(上级 GB28181 平台;详情页管理目录与通道绑定)
└── gateway/mapping/         网关映射(非 GB 设备通道 → 国标编码;已去掉注册状态展示)
```

卡片列表组件在 `components/video/**/Video*CardList.vue`,跳详情用 `useGoById(路由名, id)`(见 `routing-permission.md`)。

## 播放器 `components/video/player`

`VideoPlayer.vue` 是统一入口,按 `playerType` 切换子播放器:`jessibuca`(默认)/ `flv` / `hls` / `webrtc` / `native`。props:`url`、`playerType`、`autoplay`(默认 true)、`muted`、`width`(默认 `100%`)、`height`(默认 400)、`hasAudio`(默认 true)、`autoAspect`、`fillMode`(`contain` 默认 / `cover` / `fill`);事件:`ready` / `play` / `playing` / `pause` / `mediaReady` / `mediaUnavailable` / `error` / `close` / `playerChange`;暴露 `play` / `pause` / `destroy` / `setVolume` / `fullscreen` / `screenshot` / `switchPlayer` / `getCurrentPlayer`。

- 旧的 `src/components/VideoPlayer` 和 `public/resource/flv.min.js`、`hls.min.js` 已删除。`flv.js` / `hls.js` 是 npm 依赖,由 `playerLoaders.ts` 按需动态加载并缓存;Jessibuca v3.2.0 原样放在 `public/jessibuca/`(`jessibuca.js` / `decoder.js` / `decoder.wasm`),三个文件的 SHA-256 和上游 commit 记录在 `src/components/video/player/README.md`,许可与源码获取方式在 `public/licenses/NOTICE.txt`(GPL-3.0);`public/resource/jessibuca-pro/` 只是本仓的兼容适配层,不是 Jessibuca Pro 发行包。
- **选地址用 `resolvePlayUrl({ playerType, pageProtocol, urls })`**:https 页面取 `rtcs` / `wssFlv` / `httpsFlv` / `httpsHls`,http 页面取 `rtc` / `wsFlv` / `flv` / `hls`。只用后端给的地址,**不回退、不改写**;缺失或非法时抛 `PlayUrlResolutionError`(`MISSING_URL` / `INVALID_URL` / `INVALID_SCHEME` / `UNSUPPORTED_PLAYER_TYPE` / `UNSUPPORTED_PAGE_PROTOCOL`),由页面翻译成提示。不要用当前域名去拼流地址。
- WebRTC:把本地 SDP 原文 POST 到后端给的地址,响应必须是 `code: 0`、`type: "answer"`、`sdp` 非空;浏览器音频只协商 PCMA/8000,否则直接失败(`webrtcExchange.ts`)。
- 释放 HLS:先 `removeAttribute('src')`,再 `video.load()`。**不要写 `video.src = ''`**,它会让浏览器拿当前页面地址再发一次请求(`HlsPlayer.vue`,生命周期用例 `playerLifecycle.spec.ts`)。
- 切换 `playerType` 时由 Vue 卸载旧子组件,子组件在 `onBeforeUnmount` 里自行 destroy,外层不要重复销毁。

## 实时预览与对讲(`device/live`)

- 播放源 `StreamSource.sourceType`:`channel`(设备通道)/ 拉流代理 / 推流(`api/video/media/proxy|push#getPlayUrl`);通道起播 `api/video/stream/play.ts`。
- 对讲接口 `api/video/stream/broadcast.ts`(start / status / stop)用 `isTransformResponse: false` + `errorMessageMode: 'none'`,并透传 `AbortSignal` 做超时和取消。页面卸载时由 `broadcastUnload.ts` 发 keepalive 的 DELETE 补停;正常流程仍以 `useTalk` 里的停止请求为准。
- **对讲按钮是否可点**由 `live/types.ts#getTalkDisabledReason` 判定:
  - GB28181:要求目录同步上报的通道 `talkCapability`,且该路画面正在播放(对讲复用这路媒体会话);
  - 其它协议(如 JT1078):看设备能力位 `GET /video/videoDevice/capability` 的 `broadcast`,按设备缓存一次;查询失败当作不支持。不需要先起预览。
- 能力位 `DeviceCapabilityResultVO{ realPlay, playback, deviceRecordSearch, ptz, broadcast }` 也决定回放、云台入口。前端只用它控制入口显隐,具体判定在后端。

## 录像回放与下载(`record/playback`)

- 两种来源:`cloud`(平台录像文件,`RecordFileList`)与 `device`(设备侧回放,`deviceRecordList` 检索)。`deviceRecordSearch` 为真只代表能列出录像,不代表能起播(ONVIF Profile G 就是只能列出)。
- 播放器候选由 `playbackPlayer.ts#getPlaybackPlayerTypes` 决定:设备侧会额外尝试 WebRTC,并剔除后端没给地址的类型;会话切换的并发由 `playbackSessionCoordinator.ts` 处理。
- 控制接口 `api/video/stream/playback.ts`(start / stop / pause / resume / speed / seek);下载(倍速回看)在 `api/video/stream/download.ts`,只对 `cloud` 且选中文件时可用。

## 表单与接口要点

- 云台:`api/video/device/ptz.ts` 的 `/ptz/control` 收 **JSON 请求体**(`data`),同模块的 direction / stop / 预置位收 query。传错时前端只看到 400,指令到不了 SIP 层。
- 媒体节点:ZLM 类型**必须开启 `autoConfig`**(Hook 凭据靠自动下发激活),表单用 `dynamicRules` 拦截;支持标记默认节点(`api/video/media/server.ts`)。
- 设备建档(`device/info/info.data.tsx` + `gb28181Form.ts` 组装 `protocolConfig`):JT1078 的设备标识是终端手机号,要填通道数;RTSP 填了回放模板(表单 `streamSourcePlaybackTemplate` → `protocolConfig.streamSource.playbackUrlTemplate`)才算支持设备侧回放。**清空模板时要发空串**,省略字段后端会当作不修改,回放入口就再也关不掉;ONVIF 走发现 → 导入(`api/video/onvif`)。
- 录像计划:排程规则用自定义表单组件 `VideoRecordScheduleRule`(`components/Form/src/components/Video/RecordScheduleRuleEditor.vue`,已在 `componentMap` 注册)。
- 告警推送:`views/video/device/alarm/index.vue` 用 `@vueuse/core` 的 `useWebSocket` 连 `wss?://<host>/api/wsVideo/anyone/videoSocket/alarm/<tenantId>?Token=…&TenantId=…`(浏览器 WebSocket 不能带自定义请求头,令牌走查询参数)。`useWebSocket` 的重试计数只增不减,所以每一轮断线后都要**新建实例**,不能指望同一个实例重连。若浏览器里同时残留了另一个令牌的 `Token` Cookie,网关会以 400「请求中包含不一致的登录凭据」拒绝(见 `routing-permission.md`)。

## SIP、级联平台、网关映射与录像计划

| 页面 | 接口文件(模块路径) | 要点 | 权限码前缀 |
| --- | --- | --- | --- |
| `sip/config` | `api/video/sip/sipConfig.ts`(`/video/sipConfig`) | CRUD + `{id}/setDefault` + `refreshCache`;表单含 `allowDeviceAutoRegister`(自动建档)、`autoRegisterChannelLimit`、`ipWhitelist`、`registerInterval` | `video:sip:config:*`(add / edit / delete / setDefault / refreshCache) |
| `sip/nodes` | 同上 `serverInfo` | 只读展示 SIP 集群节点 | — |
| `sip/protocols` | `api/video/sip/protocol.ts`(`/video/protocolAccess/list`) | 只读的接入协议与端点说明 | — |
| `device/sipConfig` | `api/video/device/sipConfig.ts#getSipConfigInfo` | 给设备侧看的只读 SIP 参数页,和上面的配置管理不是一个接口 | — |
| `platform/info` | `api/video/platform/info.ts`(`/video/platform`)+ `catalog.ts`(`platformCatalog`)+ `channel.ts`(`platformChannel` bind / unbind) | 上级平台的国标编码、SIP 服务器、传输方式、级联类型、GB 版本;启停走 `{id}/enable?enable=`;详情页维护目录树并把设备通道绑定到目录(`unbind` 参数拼在 URL 上) | `video:platform:info:*`、`video:platform:catalog:*`、`video:platform:channel:bind/unbind` |
| `gateway/mapping` | `api/video/gateway/mapping.ts`(`/video/videoGatewayMapping`) | 把源协议设备 / 通道(`srcProtocol`、`srcDeviceIdentification`、`srcChannelIdentification`)映射为国标编码(`gbDeviceId` / `gbChannelId` / `gbPlatformId`),`autoPush` 控制自动推送 | `video:gateway:mapping:*` |
| `record/plan` | `api/video/record/plan.ts`(`/video/recordPlan`) | CRUD + `{id}/activate` / `{id}/deactivate`;排程用 `VideoRecordScheduleRule` | `video:record:plan:*`(add / edit / delete / activate) |
| `record/playback` | `api/video/record/file.ts`(`recordFile` listByDevice / listByPlan / listByDate / getRecordDates / playUrl / downloadUrl)+ `api/video/stream/playback.ts` / `download.ts` | 见上一节 | — |

> 新增视频页面同样要在资源里登记接口,否则网关 403(见 `routing-permission.md`)。

---

> 📌 核对基线：2026-12-19，商业版 `thinglinks-web-pro`(`feature/2026.12-feature-syncCode`，1.0.9)；开源版 `thinglinks/thinglinks-web`(`feature/202612_v1.5`)抽查。

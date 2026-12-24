# 定时任务(XXL-Job)

> 官网:[定时任务](https://thinglinks.mqttsnet.com/develop/backend/scheduled-job.md)、[部署常见问题](https://thinglinks.mqttsnet.com/deploy/faq.md)、[验证部署](https://thinglinks.mqttsnet.com/deploy/verify.md)。本篇只写官网没有的代码细节。

调度中心是独立工程(商业版 `thinglinks-job-pro`,开源版 monorepo `thinglinks-job/`),执行器在 cloud 的 `thinglinks-support`。
商业版调度中心独立编版本,升级 cloud 不会带着它。

## 官网任务表之外要知道的

- 两个执行器都带着 XXL 示例 `SampleXxlJob`,生产不要建示例任务。调度中心账号只给运维人员,端口只在内网开放。
- 视频任务在 iot-executor 走 `thinglinks-video-boot-impl` 的 `VideoJobHandlerFacadeImpl`,但**发 SIP、动媒体流的步骤转给 video-server**
  (出站 RTP 恢复、录像计划拉流、设备端录像控制、订阅续订,经 `/inner/video*Open` 等)。video-server 不可达时任务照跑,这几步失败。
- `deviceKeepaliveTimeoutCheckJobHandler` 按协议整类跳过 RTSP / ONVIF(在线来源见 `../video/media-access.md`)。
- `ssrcPoolReconcileJobHandler`:先远程恢复出站会话,再做本地 SSRC 对账;任一步失败任务记失败,远程失败时本地对账照做。
- video-server 进程内还有不归调度中心管的 `@Scheduled`(拉流存活探测、JT1078 租户索引、ONVIF 告警订阅等)。
- 物联卡模块没有任何定时任务(见 `../iot/card.md`)。
- `flushAnyTenant*CacheJobHandler` 只做预热;版本发布失败重跑是独立的 `flushProductVersionPublishRetryJobHandler`(见 `../iot/product-version-publish.md`)。

## 排查补充(任务没跑)

1. 执行器注册:`xxl.job.admin.addresses` **漏掉 `/thinglinks-job-admin` 就注册不上**,执行器日志只表现为注册重试。
2. 令牌:执行器为空直接拒绝启动(`XxlJobConfig`);调度中心为空则拒绝注册与调度(「The access token is wrong.」);不一致表现为注册被拒,不是任务报错。
3. 商业版 1.0.9 的 `docker/docker-compose.yml` 要求提供 `XXL_JOB_ACCESS_TOKEN` 和 `JOBS_IP`,缺了 compose 直接报错。
4. 任务启停:开源版基线任务全部停止,商业版 1.0.9 基线全部启动。
5. 执行器日志在 `${logging.file.path}/{appname}/jobhandler`。

XXL-RPC 端口(18901 / 18911)不经过服务间签名;执行器 HTTP 端口(18900 / 18910)商业版只收签名请求。
新写的 JobHandler 经 `*-cloud-impl` 调平台服务才会自动带签名。

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19/20(两版任务清单一致,调度中心基线启停 2026-12-20 复核);官网比对 2026-12-22。

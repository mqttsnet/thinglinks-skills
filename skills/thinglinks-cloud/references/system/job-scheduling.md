# 定时任务(XXL-Job)

> 官网:[定时任务](https://thinglinks.mqttsnet.com/develop/backend/scheduled-job.md)、[部署常见问题](https://thinglinks.mqttsnet.com/deploy/faq.md)、[验证部署](https://thinglinks.mqttsnet.com/deploy/verify.md)。本篇只写官网没有的代码细节。

调度中心是独立工程(商业版 `thinglinks-job-pro`,开源版 monorepo `thinglinks-job/`),执行器在 cloud 的 `thinglinks-support`。
商业版调度中心独立编版本,**新任务和执行周期在它自己的升级脚本里**,只升 cloud 不会出现。

## 两版的任务差异

- 商业版 1.0.9 新增:`deviceActionCleanupJobHandler`(留 90 天)、`connectionDiagnosticCleanupJobHandler`(留 30 天)、`commandReceiptTimeoutJobHandler`(每分钟)、`bridgeHealthCheckJobHandler`、`syncSimCardJobHandler`(每 10 分钟)。
- 开源版 1.5.0 有代码但基线没建、要自己加的:`retryRecordFileUploadJobHandler`、`refreshDeviceSubscriptionJobHandler`、`sceneExecutionLogCleanupJobHandler`、`bridgeTraceCleanupJobHandler`。不建时失败的录像不补传、国标订阅到期不续、日志不清理。
- OTA 任务商业版每分钟一次,改慢会降低升级速率(见 `../iot/ota.md`);开源版 5 分钟一次。
- 启停:开源版基线全部停止;商业版 1.0.9 除示例任务外全部启动,多数用「故障转移」路由。

## 官网任务表之外要知道的

- 两个执行器都带着 XXL 示例 `SampleXxlJob`,生产不要启用示例任务。调度中心账号只给运维人员,端口只在内网开放。
- iot-executor 在自己进程里跑 link、rule、video 的业务代码(boot-impl),改了要一起部署。视频任务里**发 SIP、动媒体流的步骤转给 video-server**(`/inner/video*Open` 等),它不可达时任务照跑,这几步失败。
- `sceneLinkageRuleJobHandler` 不在基线里,由 `RuleTimingJobSynchronizer` 按定时规则自动增删。
- `deviceKeepaliveTimeoutCheckJobHandler` 按协议整类跳过 RTSP / ONVIF(在线来源见 `../video/media-access.md`)。
- `ssrcPoolReconcileJobHandler`:先远程恢复出站会话,再做本地 SSRC 对账;任一步失败任务记失败,远程失败时本地对账照做。
- 不归调度中心管的 `@Scheduled`:video-server 的拉流存活探测、ONVIF 告警订阅等;商业版 link-server 的 MQTT 指标与提醒(见 `../iot/mqtt-monitor.md`)。
- `flushAnyTenant*CacheJobHandler` 只做预热;版本发布失败重跑是 `flushProductVersionPublishRetryJobHandler`(见 `../iot/product-version-publish.md`)。物联卡没有定时任务。

## 排查补充(任务没跑)

1. 执行器注册:`xxl.job.admin.addresses` **漏掉 `/thinglinks-job-admin` 就注册不上**,执行器日志只表现为注册重试。
2. 令牌:执行器为空直接拒绝启动(`XxlJobConfig`);调度中心为空则拒绝注册与调度(「The access token is wrong.」);不一致表现为注册被拒,不是任务报错。
3. 商业版 1.0.9 的 compose 缺 `XXL_JOB_ACCESS_TOKEN` 或 `JOBS_IP` 直接报错。
4. 执行器日志在 `${logging.file.path}/{appname}/jobhandler`。

XXL-RPC 端口(18901 / 18911)不经过服务间签名;执行器 HTTP 端口(18900 / 18910)商业版只收签名请求。
新写的 JobHandler 经 `*-cloud-impl` 调平台服务才会自动带签名。

> 📌 **最后核对**:2026-12-25,商业版 `298746039`(1.0.9,调度中心 `dc69490`)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

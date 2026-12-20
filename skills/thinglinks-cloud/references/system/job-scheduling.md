# 定时任务(XXL-Job:调度中心在另一个工程)

定时任务是 cloud 的一部分,但**调度中心被拆成了独立工程**,执行器留在 cloud 仓里。
排查「某个任务没跑」时两边都要看。

| 角色 | 在哪 | 服务名 / 端口 |
| --- | --- | --- |
| **调度中心** | 独立工程:商业版 `thinglinks-job-pro`,开源版 monorepo 内 `thinglinks-job/` | `thinglinks-job-admin`,18767,context-path `/thinglinks-job-admin` |
| **平台执行器** | cloud 仓 `thinglinks-support/thinglinks-base-executor` | 18900,XXL-RPC 18901 |
| **IoT 执行器** | cloud 仓 `thinglinks-support/thinglinks-iot-executor` | 18910,XXL-RPC 18911 |

调度中心有自己的 `.thinglinks-product.env`(`THINGLINKS_SERVICE_NAME=thinglinks-job-admin`,JDK 25,
XXL-JOB 对齐官方 3.4.2):商业版当前 1.0.9,独立仓,升级 cloud 不会带着它一起升;
开源版 1.5.0 由 monorepo 根的 `scripts/bump-version.sh` 统一编排(六组件之一,版本与 cloud 一致)。

## 任务清单(按执行器)

**`thinglinks-iot-executor`** —— IoT 与视频的全部周期任务:

| JobHandler | 干什么 |
| --- | --- |
| `flushAnyTenantDeviceCacheJobHandler` | 刷设备缓存 |
| `flushAnyTenantProductCacheJobHandler` | 刷产品缓存 |
| `flushAnyTenantProductModelCacheJobHandler` | 刷物模型缓存 |
| `flushProductVersionPublishRetryJobHandler` | **版本发布失败的兜底重跑**(整条记录幂等 rerun,见 `../iot/product-version-publish.md`) |
| `syncAnyTenantDeviceConnectionStatusJobHandler` | 同步设备连接状态 |
| `processOtaUpgradeTasksJobHandler` | 推进 OTA 升级任务 |
| `sceneLinkageRuleJobHandler` | 场景联动规则 |
| `flushAnyTenantGroovyScriptCacheJobHandler` | 刷 Groovy 脚本缓存 |
| `sceneExecutionLogCleanupJobHandler` / `bridgeTraceCleanupJobHandler` | 清理执行日志 / 桥接追踪 |
| `zlmMediaServerHeartbeatJobHandler` / `ablMediaServerHeartbeatJobHandler` | 流媒体节点心跳 |
| `executeRecordPlanScheduleJobHandler` / `cleanExpiredRecordFilesJobHandler` | 录像计划 / 清理过期录像 |
| `refreshMediaServerCacheJobHandler` / `refreshSipTenantConfigCacheJobHandler` | 刷流媒体、SIP 租户配置缓存 |
| `deviceKeepaliveTimeoutCheckJobHandler` | 视频设备保活超时置离线(RTSP / ONVIF 按协议整类跳过,它们的在线来源见 `../video/media-access.md`) |
| `ssrcPoolReconcileJobHandler` | 先经 video-server `/inner/videoOutboundRtpRecovery/recover` 恢复本租户的出站 RTP 会话,再做本地 SSRC 池孤儿对账;任一步失败任务都记失败(远程恢复失败时本地对账照做) |
| `retryRecordFileUploadJobHandler` | 录像文件补传 |
| `refreshDeviceSubscriptionJobHandler` | 视频设备订阅续订:执行器本地扫到期 Dialog,经 cloud-impl 调 video-server `/inner/videoSubscriptionOpen/renew`(SUBSCRIBE 只能由 video-server 发) |

> 视频任务在 iot-executor 里走 `thinglinks-video-boot-impl` 的 `VideoJobHandlerFacadeImpl`,大多直接调本地 video-biz;**凡是要发 SIP 或动媒体流的步骤都转给 video-server**:
> 出站 RTP 恢复(上表)、录像计划拉流(`RemoteBackedChannelStreamLifecycleService` → `/inner/videoRecordStreamOpen`)、设备端录像控制
> (`RemoteBackedChannelRecordControlService` → `/inner/videoRecordDeviceControlOpen`)、订阅续订。这些是 video-cloud-impl 的 HTTP Interface,
> video-server 不可达时任务照跑但这几步失败,商业版还要求签名(执行器已自动带)。
>
> 物联卡 `thinglinks-card` 没有任何定时任务(无 `@XxlJob` / `@Scheduled`),见 `../iot/card.md`。

**`thinglinks-base-executor`** —— 平台侧:`smsSendJobHandler`(短信)、`publishMsgJobHandler`(站内信/通知)。

> 两个执行器都还带着 XXL 官方示例 `SampleXxlJob`:`demoJobHandler`、`shardingJobHandler`,以及
> **`commandJobHandler`(按任务参数执行系统命令)**、**`httpJobHandler`(按参数发任意 HTTP)**。
> 谁能在调度中心建任务,谁就能在执行器主机上执行命令 —— 调度中心账号与访问令牌是唯一防线,生产不要建这类任务。

> 视频还有一批**不在调度中心里**的周期任务:video-server 进程内的 `@Scheduled`(主动拉流设备存活探测、JT1078 租户索引、ONVIF 告警订阅等)。
> 视频任务「没跑」时别只查调度中心,见 `../video/video.md`。

> **缓存刷新类任务名里的 `AnyTenant` 是字面意思**:它们跨租户遍历,不是当前租户。
> 排查「改了配置没生效」时,先确认对应的 flush 任务在调度中心是启用状态。

## 排查顺序

任务没跑,按这个顺序看,**先看两端有没有连上,再看任务本身**:

1. **执行器有没有注册上调度中心** —— 调度中心「执行器管理」里看 appname 有没有在线机器。
   执行器配的是 `xxl.job.admin.addresses = http://{JOBS_IP}:{JOBS_PORT}/thinglinks-job-admin`,
   **少了 context-path 就注册不上**,且执行器侧日志只表现为注册失败重试
2. **访问令牌 `XXL_JOB_ACCESS_TOKEN`** —— 现在**必须两端都配、且非空相同**(`xxl.job.accessToken`):
   执行器令牌为空时 `XxlJobConfig` 直接拒绝启动(「xxl.job.accessToken 未配置」);
   调度中心令牌为空时拒绝执行器注册与调度 OpenAPI(「The access token is wrong.」)。
   两端不一致的表现是注册被拒,不是任务报错。开源版 compose 已强制提供该变量;商业版 cloud 开发分支的
   `docker/docker-compose.yml` 没有注入它(执行器的 `JOBS_IP` 也没给,默认 `127.0.0.1`),需自行在环境里给;
   待合入:`hotfix/2026.12-deploy-templates`(`c98e23a50`)起两者都由 compose 强制、`EXECUTOR_IP` 默认取 `NACOS_DISCOVERY_IP`
3. **`EXECUTOR_IP` / `EXECUTOR_PORT`** —— 调度中心是**反向**用 XXL-RPC 调执行器的。
   容器化部署里 `ip` 填错(填成 127.0.0.1)会注册成功但调不动,现象是任务一直「调度失败」。
   XXL-RPC 端口(18901/18911)不经过服务间签名;执行器的 HTTP 端口(18900/18910)在商业版里和其他平台服务一样只收签名请求
4. 任务本身在调度中心是否启用、cron 是否到点、路由策略与阻塞策略。**初始化后的启停两版不同**:开源版 1.5.0 基线
   `thinglinks-job/docs/db/mysql/baseline/thinglinks_job.sql` 的 15 个任务全部 `trigger_status=0`(停止),新装环境的
   OTA 任务一直「待发布」、缓存不预热、连接状态不同步,要在「任务管理」逐个启动;商业版 1.0.9 基线
   `thinglinks-job-pro` `docs/db/mysql/baseline/thinglinks_job_1_0_9.sql` 的 16 个任务全部为 1(已启动)
5. 最后才看业务日志:执行器日志在 `${logging.file.path}/{appname}/jobhandler`,保留 30 天

## 加一个定时任务

1. 在对应执行器模块写 `@XxlJob("xxxJobHandler")` 方法(IoT/视频进 iot-executor,平台侧进 base-executor)
2. 在**调度中心**新建任务,JobHandler 名与注解字符串**一字不差**
3. 跨租户的任务要自己处理租户遍历与上下文 —— 执行器线程上没有请求带来的租户身份
4. 执行器经 `*-cloud-impl` 调平台服务时走 HTTP Interface,商业版自动带签名;手写 HTTP 客户端调平台服务要自己处理(见 `service-rpc.md`)

---

> 核对基线 2026-12-19:任务清单两条线一致(商业版 `thinglinks-cloud-pro-datasource-column` 与开源版 monorepo `feature/202612_v1.5`);
> 调度中心对照 `thinglinks-job-pro`(`feature/2026.12-feature-syncCode`,令牌校验见 `2fc8a82`)与 monorepo `thinglinks-job/`(1.5.0);
> 执行器令牌校验见 cloud 提交 `6e1b1acb9`;compose 待合入项对照 `hotfix/2026.12-deploy-templates`。
> 基线任务启停状态 2026-12-20 复核:`thinglinks-job-pro` `220f1bf`、monorepo `824e1c78`。

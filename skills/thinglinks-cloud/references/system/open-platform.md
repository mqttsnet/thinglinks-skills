# 开放平台(SOP):代码链路与陷阱

> 官网:[技术架构](https://thinglinks.mqttsnet.com/develop/open-admin/architecture.md)、[新增开放接口](https://thinglinks.mqttsnet.com/develop/open-admin/publish.md)、[应用审核与授权](https://thinglinks.mqttsnet.com/develop/open-admin/management.md)、[错误码与排查](https://thinglinks.mqttsnet.com/develop/open-platform/error-code.md)。本篇只写官网没有的代码细节。

## 链路与位置

```
ParamExecutorImpl → ApiValidator.validate → RouteInterceptor → RouteServiceImpl.doRoute(OpenContext 进 Dubbo attachment)
→ GenericServiceInvoker(按 sop_api_info 泛化调用)→ openapi SopDubboProviderFilter → 实现类 → *OpenInnerFacade → link /inner/...ByNorthbound
```

- 网关包名 `com.gitee.sop.*`;注解、签名、注册在 util `thinglinks-sop-support`。`validate` 的顺序、缓存刷新方式以代码为准(模块 README 没更新)。
- 商业版 1.0.9:上报数据改走 mqs `/inner/deviceReport/report`;参数用 `RouteServiceImpl.toPlain` 换成 JDK 集合再调用;响应里的大整数(雪花 ID、纳秒时间)输出成字符串(`SerdeImpl`)。
- sop-gateway 用 fastmybatis 直连默认库,库与 Redis 在 `thinglinks-sop-gateway-server.yml` 单独配。三个服务用同一 Nacos 命名空间做 Dubbo 注册中心。
- 网关不做限流:pom 里没有 Sentinel,`spring.cloud.sentinel.*` 不生效,要在前置 nginx 做(和官网写的不同)。
- REST 模式(`/rest/**`)没有使用,不要启用:没有 `@OpenGroup` 接口,`buildOpenContext` 会空指针。
- 网关响应不带签名;SDK 只在响应有 `sign` 且配了平台公钥时才验。

## 写接口时

- `@DubboService` **不要设 group / version**(泛化调用不带);签名固定 `(XxxRequest, OpenContext)`。模块 README 示例里的 `bizCode` 属性并不存在。
- openapi 依赖的 `ByNorthbound` 端点出参被外部集成钉住;同后缀还有 MCP 专用端点,区分方法见 `ai-mcp-service.md`。
- 注册:`SopAutoConfiguration` 扫描 → Dubbo `ApiRegisterService.register`;`ApiRegisterServiceImpl.doReg` 每次覆盖 `is_permission`、`is_need_token`(开源版还覆盖 `status`)。
- 现有北向接口(商业版 23 个,开源版 18 个)都没写 `permission = true`,启用的 ISV 默认可调,数据按 ISV 绑定的租户隔离;要按 ISV 授权就写上它。ISV 没有租户时 openapi 直接报错。
- 商业版的设备接口:`dataReport` 逐台返回结果,只收已激活的设备(开源版 1.5.0 只返回成功,不写数据);`queryShadow` 同时给 `startTime`、`endTime`(19 位纳秒)才返回明细 `services[].records`,`recordsTruncated` 为 true 要缩短时间段;`create` 用证书认证时 `authMode=1` 加 `certSerialNumber`。
- 商业版另有 `device.page`(每页最多 100,按创建时间倒序,同步期间新增设备会让后面的页重复)、`device.queryHistory`(最长 31 天,默认按窗口聚合,`raw=true` 返回每次上报)、`device.addSubDevice`(同一 `nodeId` 重复添加返回已有设备)、`alarm.page`、`ota.listPendingConfirmations`;名称前缀都是 `iot.northbound.`。`page` 超出总页数时返回空,不会回到第一页。
- SDK 商业版支持 Java 8 及以上,改它时不要用新语法;`thinglinks-simple-sdk` 的根包 `PayTradeWapPay*`、`DemoFile*`、`GetBaseEmployee*` 是样例;`method` 拼错到运行期才报。`src/test` 的用法示例读 `THINGLINKS_SDK_TEST_URL` / `_APP_ID` / `_PRIVATE_KEY` / `_PLATFORM_PUBLIC_KEY`。

企业自助申请的接口顺序是 `open/applyFor` → `open/submit` → 平台 `examine`(`/sopadmin/sopIsvInfo`)。商业版只有未提交、被退回的能提交,审核中的能审核;已有密钥的沿用原密钥。

## 缓存刷新的坑

sop-admin 事务提交后 `ChangeApiListener` → `@DubboReference RefreshService`。

- 商业版:广播给每个网关实例,停用、删除应用和收回授权后立即拒绝;通知失败(日志 `[sop-refresh]`)时最迟 5 分钟生效(`GatewayConfig.CACHE_TTL`)。
- 开源版:只通知一个实例,缓存不过期;多实例要把 `gateway.manager.cache-type` 改成 `redis`。首次查不到的 ISV / 接口也会缓存,靠刷新事件或重启纠正。

## 密钥与 ISV 接口

- `createKeys` 只生成,`updateKeys` 才保存(商业版平台私钥留空表示沿用,此时平台公钥不能改)。ISV 私钥用来签请求,平台私钥用来签回调,只在服务端使用,不得由接口或页面返回。
- ISV 信息在默认库里跨企业共用一张表,按 id 操作的接口都要校验「本人或持有运营权限码」。
- 企业用户在「应用申请」页看密钥报 403:先查租户侧是否登记了 `basic:open:accessKey` → `GET /sopadmin/sopIsvInfo/getKeys`(商业版 1.0.9 的 `default.sql` 已登记);没登记时由平台侧下发。

## 回调(官网写当前版本不可用,以下是代码结构,未实测)

- `AbstractBaseApiImpl.sendNotifyTask` → `NotifyFacade` → sop-admin `POST /notify/exec`(不是 `/inner`)。现有 IoT 接口都不发回调,只有样例 `TenantImpl`。
- `NotifyServiceImpl`:`notify_url` 先取请求,再取 ISV;平台私钥 RSA2 签名;只认 HTTP 200;记 `sop_notify_info`。
- `NotifySchedule` 每分钟重试,退避 `thinglinks.notify.time-level`。商业版取全部到点的失败记录(每轮最多 1000 条),发送前抢占,多实例不重复;开源版只取 `next_send_time` **恰好等于当前分钟**的,停机错过不补发,多实例重复发,最后一档用不到。

## 部署要求

- sop-gateway 不引 `thinglinks-common-config`,不参与服务间签名,调用方由 ISV 签名认证。
- Nacos、Dubbo 端口和管理端点(`/actuator/**`)只在内网开放;18750 对公网时在 nginx 屏蔽 `/actuator/**`。
- 最外层 nginx 用 `$remote_addr` 覆盖 `X-Forwarded-For`,商业版按它判断 IP 黑名单(`RequestUtil`)。

## 排查补充

| 现象 | 先看 |
| --- | --- |
| `isp.service-unknown-error` | openapi `[sop_trace][dubbo_server]` 日志、sop-gateway「接口请求报错」日志;ISV 没租户也是这个 |
| 刚授权仍 `isv.route-no-permissions`,刚启用 / 续期仍报禁用或过期 | 上面的缓存刷新 |
| 写类接口重复执行 | 泛化调用没设 `retries`,超时可能按 Dubbo 默认重试(未核对默认值),接口自己做幂等 |

> 📌 **最后核对**:2026-12-25,商业版 `298746039`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

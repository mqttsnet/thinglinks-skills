# 开放平台(SOP):代码链路与陷阱

> 官网:[技术架构](https://thinglinks.mqttsnet.com/develop/open-admin/architecture.md)、[新增开放接口](https://thinglinks.mqttsnet.com/develop/open-admin/publish.md)、[应用审核与授权](https://thinglinks.mqttsnet.com/develop/open-admin/management.md)、[错误码与排查](https://thinglinks.mqttsnet.com/develop/open-platform/error-code.md)。本篇只写官网没有的代码细节。

## 链路与位置

```
ParamExecutorImpl → ApiValidator.validate → RouteInterceptor → RouteServiceImpl.doRoute(OpenContext 进 Dubbo attachment)
→ GenericServiceInvoker(按 sop_api_info 泛化调用)→ openapi SopDubboProviderFilter → 实现类 → *OpenInnerFacade → link /inner/...ByNorthbound
```

- 网关包名 `com.gitee.sop.*`;注解、签名、注册在 util `thinglinks-sop-support`。`validate` 实际顺序以代码为准(模块 README 写的不对)。
- sop-gateway 用 fastmybatis 直连默认库,库与 Redis 在 `thinglinks-sop-gateway-server.yml` 单独配。三个服务用同一 Nacos 命名空间做 Dubbo 注册中心。
- pom 里没有 Sentinel,`application.yml` 的 `spring.cloud.sentinel.*` 不生效:限流要在前置 nginx 做(官网总体架构写有限流,以代码为准)。
- REST 模式(`/rest/**`)平台没有使用,不要启用:当前 openapi 没有 `@OpenGroup` 接口,该路径 ISV 为空,`buildOpenContext` 会空指针。
- 网关响应不带签名;SDK 只在响应有 `sign` 且配了平台公钥时才验。

## 写接口时

- `@DubboService` **不要设 group / version**(泛化调用不带);签名固定 `(XxxRequest, OpenContext)`。模块 README 示例里的 `bizCode` 属性并不存在。
- openapi 依赖的 `ByNorthbound` 端点出参被外部集成钉住;同后缀还有 MCP 专用端点,区分方法见 `ai-mcp-service.md`。
- 注册:`SopAutoConfiguration` 扫描 → Dubbo `ApiRegisterService.register`;`ApiRegisterServiceImpl.doReg` 每次覆盖 `status`、`is_permission`、`is_need_token`。
- 现有 18 个北向接口都没写 `permission = true`,启用的 ISV 默认可调,数据按 ISV 绑定的租户隔离;要按 ISV 授权就写上它。ISV 没有租户时 openapi 直接报错。
- SDK:`thinglinks-simple-sdk` 的根包 `PayTradeWapPay*`、`DemoFile*`、`GetBaseEmployee*` 是样例;`method` 拼错到运行期才报。
  `src/test` 下的用法示例被 surefire 排除;开源版读 `THINGLINKS_SDK_TEST_URL` / `_APP_ID` / `_PRIVATE_KEY` / `_PLATFORM_PUBLIC_KEY`。

企业自助申请的接口顺序是 `open/applyFor` → `open/submit` → 平台 `examine`(`/sopadmin/sopIsvInfo`)。

## 缓存刷新的坑

sop-admin 事务提交后 `ChangeApiListener` → `@DubboReference RefreshService`。

- 默认只调一个提供方;`gateway.manager.cache-type=local` 多实例只刷新一台,改 `redis`。
- **改权限组里的接口不发刷新事件**(`SopPermGroupPermissionServiceImpl`):要给相关 ISV 重新保存分组(`updateIsvGroup`)或重启网关。
- 本地缓存会缓存「查不到」:首次查不到的 ISV / 接口靠刷新事件或重启纠正。

## 密钥与 ISV 接口

- `createKeys` 只生成,`updateKeys` 才保存。ISV 私钥用来签请求,平台私钥用来签回调,只在服务端使用,不得由接口或页面返回。
- ISV 信息在默认库里跨企业共用一张表,按 id 操作的接口都要校验「本人或持有运营权限码」。
- 企业用户在「应用申请」页看密钥报 403:先查租户侧是否登记了 `basic:open:accessKey` → `GET /sopadmin/sopIsvInfo/getKeys`(商业版 1.0.9 的 `default-data.sql` 已登记);没登记时由平台侧下发。
- 部署顺序:先升级 sop-admin,再执行数据脚本。

## 回调(官网写当前版本不可用,以下是代码结构,未实测)

- `AbstractBaseApiImpl.sendNotifyTask` → `NotifyFacade` → sop-admin `POST /notify/exec`(不是 `/inner`)。现有 IoT 接口都不发回调,只有样例 `TenantImpl`。
- `NotifyServiceImpl`:`notify_url` 先取请求,再取 ISV;平台私钥 RSA2 签名;只认 HTTP 200;记 `sop_notify_info`。
- `NotifySchedule` 每分钟只取 `next_send_time` **恰好等于当前分钟**的失败记录:停机错过不补发,多实例重复发。退避 `thinglinks.notify.time-level`,最后一档实际用不到。

## 部署要求

- sop-gateway 不引 `thinglinks-common-config`,不参与服务间签名,调用方由 ISV 签名认证。
- Dubbo 通道(泛化调用、接口注册、缓存刷新)只供内网服务之间使用,Nacos 与 Dubbo 端口只在内网开放。
- 管理端点(`/actuator/**`)只在内网开放;18750 对公网时在 nginx 屏蔽。

## 排查补充

| 现象 | 先看 |
| --- | --- |
| `isp.service-unknown-error` | openapi `[sop_trace][dubbo_server]` 日志、sop-gateway「接口请求报错」日志;ISV 没租户也是这个 |
| 组里刚加接口仍 `isv.route-no-permissions` | 上面的刷新坑 |
| 刚启用 / 续期仍报禁用或过期 | 多实例 `local` 缓存 |
| 写类接口重复执行 | 泛化调用没设 `retries`,超时可能按 Dubbo 默认重试(未核对默认值),接口自己做幂等 |

> 📌 **最后核对**:2026-12-24(密钥接口登记),其余代码核对 2026-12-19;官网比对 2026-12-22。

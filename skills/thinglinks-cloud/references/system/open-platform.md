# 开放平台(SOP):第三方 ISV 接入

开放平台给**第三方系统**(ISV)调北向接口用,和控制台走的平台网关是两套:不走 Sa-Token、不走 `/inner` 规则,
认证只有 ISV 签名。代码基于开源 SOP 框架定制(网关包名 `com.gitee.sop.*`;注解、签名工具、注册逻辑在 util 的
`thinglinks-sop-support`,即 `sop-service-support` / `sop-spring-boot-starter`)。

## 组成

| 组件 | 服务名 / 端口 | 入口 | 职责 |
| --- | --- | --- | --- |
| `thinglinks-gateway/thinglinks-sop-gateway-server` | `thinglinks-sop-gateway-server`,18750 | HTTP `/api`(`gateway.path`)、`/rest/**`(`gateway.rest`) | 验 ISV 与签名,Dubbo 泛化调用 openapi;同时是 Dubbo 提供方(`ApiRegisterService` 接口注册、`RefreshService` 缓存刷新) |
| `thinglinks-sop-admin` | `thinglinks-sop-admin-server`,18765 | 平台网关 `/sopadmin/**` | ISV、密钥、权限组、接口清单、回调记录、文档、系统配置 |
| `thinglinks-openapi` | `thinglinks-openapi-server`,18766 | Dubbo(`@DubboService` + `@Open`) | 北向业务实现,转调 link 的 `/inner/*Open/*ByNorthbound` |
| `thinglinks-sdk` | jar | — | ISV 用的 Java 客户端(`thinglinks-sdk-core` + `thinglinks-simple-sdk`) |

- `spring.application.path: /sopgateway` 只是接口扫描前缀;**平台网关(18760)没有到 sop-gateway 和 openapi 的显式路由**
  (服务发现路由 `/thinglinks-sop-gateway-server/**` 会先过平台登录与接口登记校验,ISV 没有登录态,走不通),
  ISV 直接请求 `http://<host>:18750/api`(或经 nginx 转发)。
- sop-gateway 用 fastmybatis 直连默认库 `thinglinks_ds_c_defaults`(Nacos `thinglinks-sop-gateway-server.yml` 里单独的
  `mysql.*` / `spring.data.redis`),不走动态数据源,改库地址要两处一起改。`sop_*` 表(`sop_isv_info`、`sop_isv_keys`、
  `sop_api_info`、`sop_perm_group`、`sop_perm_group_permission`、`sop_perm_isv_group`、`sop_notify_info`、`sop_doc_*`、
  `sop_sys_config`)都在默认库。
- 三个服务都注册到同一个 Nacos 命名空间做 Dubbo 注册中心(`dubbo.registry.address: nacos://…?namespace=…`,端口 `-1` 随机),Dubbo 3.3.6。

## 一次调用怎么走

```
ISV  POST :18750/api  app_id / method / version / sign_type / sign / timestamp / charset / biz_content …
 → ParamExecutorImpl 解析(JSON / form / multipart)→ ApiValidator.validate → RouteInterceptor
 → RouteServiceImpl.doRoute:构造 OpenContext(appId、tenantId = ISV 绑定的租户、apiName、version、notifyUrl、clientIp、traceId)放进 Dubbo attachment
 → GenericServiceInvoker 泛化调用 sop_api_info 里登记的 interfaceClassName.methodName(generic.timeout 默认 5000 ms)
 → openapi:SopDubboProviderFilter 取出 OpenContext → 实现类 ContextUtil.setTenantId → *OpenInnerFacade → link /inner/...ByNorthbound
 → ResultWrapper 包成 code / msg / sub_code / sub_msg / data
```

`ApiValidator.validate` 的**实际顺序**(以代码为准,模块 README 写的顺序不对):

1. 接口:按 `method + version` 查 `ApiManager`,不存在 `isv.invalid-method`;`status` 未启用 `isp.service-not-available`
2. 必填:`app_id`、`method`、`version`、`sign_type`、`charset`、`sign`、`timestamp`
3. ISV:存在、`status` 启用、在 `start/end_expiration_time` 有效期内(**不看审核状态**,审核通过时会顺带启用)
4. 授权:只有 `is_permission = 1` 的接口才查「ISV → 权限组 → 接口」
5. 签名(见下节)
6. 时间戳:格式 `api.timestamp-pattern`(`yyyy-MM-dd HH:mm:ss`,`Asia/Shanghai`),只拒绝**早于**当前 `api.timeout-seconds`(300)秒的请求,超前的时间不拦;设为 0 关闭
7. `format`、IP 黑名单、上传大小(单文件 10MB / 总 50MB)、`needToken` 接口要求 `app_auth_token` 非空

几处「看着有、其实是空实现」:`IpBlacklistManagerImpl.contains` 恒为 false;`TokenValidateInterceptor.checkToken` 恒为 true
(只校验 token 非空);sop-gateway 的 pom 没有 Sentinel,`application.yml` 里的 `spring.cloud.sentinel.*` 不生效 —— **没有限流**,要限流放在 nginx。

`/rest/**`(`validateRest`)只接受 `@OpenGroup` 标注的 RESTFUL 接口,且**不校验 ISV 与签名**。当前 openapi 没有 `@OpenGroup`,
走 `/rest` 一律 `isv.invalid-method`;另外这条路径 ISV 为空,`buildOpenContext` 取 `isv.getTenantId()` 会空指针 —— 启用 REST 模式前先核对。

## ISV 签名

- 原文:除 `sign` 外的公共参数(含 `sign_type`、`biz_content`、`notify_url`、`app_auth_token`),去掉值为 null 的,按参数名升序拼成
  `k=v&k=v`,值不做 URL 编码(`SignUtil.getSignCheckContentV2`)。参数名可经 `api.*` 改,改了要同步告诉 ISV。
- 算法:`sign_type=RSA2` → SHA256WithRSA,`RSA` → SHA1WithRSA,Base64 输出。ISV 用**自己的私钥**签,网关用 `sop_isv_keys.public_key_isv` 验(`PlatformSigner` → `SignUtil.rsaCheckV2`)。
- `biz_content` 以字符串参与签名,建议按字符串传,保证网关取到的值与签名原文逐字一致。
- 网关响应**不带签名**;SDK 只在响应里有 `sign` 且配置了平台公钥时才验,所以当前不会验响应。

## 第三方怎么接

1. **开 ISV**。平台侧在开发运营「开放平台 / ISV」(web `views/devOperation/sop/sopIsvInfo`,`POST /sopadmin/sopIsvInfo`)直接创建:
   自动生成 `app_id`(`yyyyMMdd` + uid)、启用、审核通过。**必须填租户**:网关把 ISV 的 `tenant_id` 当调用租户,openapi 每个实现都先
   `ArgumentAssert.notNull(context.getTenantId(), "请传递租户ID")`。企业用户也可在「访问密钥」(`views/basic/open/accessKey`)自助
   `open/applyFor`(禁用、待审,租户取当前会话)→ `open/submit` → 平台 `examine`;审核通过时启用,并**自动生成两对 RSA2048 PKCS8 密钥**(ISV 一对、平台一对)。
2. **密钥**。`createKeys` 只生成不保存,`updateKeys` 保存。交给 ISV 的只有 `app_id`、ISV 私钥、平台公钥。
   `getKeys` 返回含**平台私钥**在内的四把密钥且不校验归属:两版的升级脚本都把租户侧 `basic:open:accessKey` 上的这条接口登记删了
   (`route-review.tsv` 标「拒绝并清理」),企业用户在「访问密钥」页看密钥会 403,由平台侧下发。
   待合入的商业版 `hotfix/2026.12-cloud-security-batch`、开源版 `fix/cloud-security-batch` 起:只有 ISV 创建人(同企业)或持有 `tenant:sop:isv:settingKeys`
   的运营能看,其余按「ISV不存在」处理;返回体不再有平台私钥字段;`updateKeys` 平台私钥留空时保留原值,平台公钥变了却留空则拒绝。
   `open/update`、`open/submit`、运营端 `PUT` / `DELETE /sopIsvInfo` 开发分支上也只按 id 操作(基线把后两个同时登记在租户侧 `basic:open:accessKey:edit` / `:delete` 下,企业管理员可改任意 ISV 的 `notify_url` 或删除它);
   待合入的 `cloud-ownership-audit` 分支起,自助接口只认 ISV 本人或 `tenant:sop:isv:edit`,`PUT /sopIsvInfo` 只认 `tenant:sop:isv:edit`,删除别人的 ISV 需 `tenant:sop:isv:delete`,不满足时按「不存在」处理。
   同一分支的数据脚本(1.0.9 `default-data.sql` / 开源版 `V1.5.0__seed_data.sql` 与全新安装基线)把 `GET getKeys` 重新登记到 `basic:open:accessKey`、`PUT open/update` 登记到
   `basic:open:accessKey:edit`,并移除租户侧 `PUT /sopIsvInfo` 的登记;要先升级 sop-admin 再执行数据脚本,否则旧版会把平台私钥返回给租户。
3. **授权**。只对 `is_permission = 1` 的接口有意义:建权限组 → 组内加接口(`/sopPermGroupPermission`)→ ISV 挂组(`/sopPermGroup/updateIsvGroup`)。
   **当前 18 个 IoT 北向接口(`iot.northbound.device.*` / `product.*` / `ota.*`)的 `@Open` 都没写 `permission = true`**:任何启用的 ISV 都能调,
   数据边界只靠 ISV 绑定的租户。
4. **调用**。用 SDK 或按上节自签。

## SDK

```java
OpenClient client = new OpenClient("http://<host>:18750/api", appId, privateKeyIsv, publicKeyPlatform); // 一个实例复用
IotNorthboundProductManagerGetDetailParam param = new IotNorthboundProductManagerGetDetailParam();
param.setBizModel(request);                       // request 序列化进 biz_content
Result<IotNorthboundProductGetDetailResponse> r = client.execute(param);   // r.isSuccess() / getData() / getSubCode()
```

- `thinglinks-sdk-core`:`OpenClient`、`BaseParam`、`OpenConfig`(默认 RSA2 / UTF-8 / json)、签名与 okhttp 封装。
- `thinglinks-simple-sdk`:按域分包的 `param/`(只重写 `method()` / `version()`)、`request/`、`response/`,与 18 个 `@Open` 一一对应;
  根包下 `PayTradeWapPay*`、`DemoFile*`、`GetBaseEmployee*` 是 SOP 样例。`method` 拼错不会编译报错,运行期才是 `isv.invalid-method`。
- 用法以 `thinglinks-simple-sdk/src/test` 为准,这些类已被 surefire `excludes` 排除。开源版经 `SdkIntegrationSupport` 读
  `THINGLINKS_SDK_TEST_URL` / `_APP_ID` / `_PRIVATE_KEY` / `_PLATFORM_PUBLIC_KEY`,缺省跳过;商业版测试类里直接写着示例密钥。
- 这是**北向(ISV)客户端**,不是设备端 SDK。

## 把一个接口开放给 ISV(服务端)

1. 在 `thinglinks-openapi-biz` 的接口方法上加 `@Open(value = "iot.northbound.<域>.<动作>", version = "1.0", permission, needToken, hasCommonResponse)`,
   签名固定为 `(XxxRequest request, OpenContext context)`(整个 `biz_content` 反序列化成 Request);实现类 `@DubboService`,
   **不要设 group / version**,泛化调用不带。模块 README 示例里的 `bizCode` 属性在 `@Open` 上不存在。
2. 实现里先 `ContextUtil.setTenantId(context.getTenantId())`,再调 `DeviceOpenInnerFacade` / `ProductOpenInnerFacade` / `OtaOpenInnerFacade`
   → link `/inner/deviceOpen|productOpen|otaOpen/*ByNorthbound`。openapi 依赖的 `ByNorthbound` 端点出参被外部集成钉住,改字段要顾及 ISV;注意同名后缀也有 MCP 专用的存量端点,区分方法见 `ai-mcp-service.md`。
   业务错误抛 `OpenException(subCode, subMsg, solution)`(码表 `ErrorStoryMessageEnum`)。
3. 注册:openapi 启动时 `SopAutoConfiguration` 扫所有 `@DubboService` bean 的 `@Open` 方法,经 Dubbo `ApiRegisterService.register`
   写 `sop_api_info` 与网关缓存;网关不在线时每 5 秒重试。`(apiName, version)` 全局唯一,已被别的应用注册会拒绝。
4. **注册会覆盖管理端的改动**:`ApiRegisterServiceImpl.doReg` 每次都把 `status` 置为启用,并按 `@Open` 覆盖 `is_permission` / `is_need_token`。
   在管理端下线或改成需授权,openapi 一重启就复原;要长期生效改注解。
5. SDK 补 param / request / response;文档由 `smart-doc.json`(`framework: sop`)推 Torna,sop-admin 再按 `sop_sys_config` 的
   `admin.torna-server-addr` 与 `sop_doc_app` 的 token 同步(`/sopDocApp/changeToken` 会清空该应用已有文档后重新同步)。

## 管理端改了数据,网关何时生效

- sop-admin 发事务事件 → `ChangeApiListener`(`@TransactionalEventListener`,事务提交后)→ `@DubboReference RefreshService`
  → 网关 `refreshApi` / `refreshIsv` / `refreshSecret` / `refreshIsvPerm`。
- `@DubboReference` 默认只调一个提供方:`gateway.manager.cache-type`(模板为 `local`)+ 多实例时只有一台刷新,多实例改 `redis`。
- **改权限组里的接口不触发刷新**:`SopPermGroupPermissionServiceImpl` 的增删不发事件,只有 ISV 换组(`updateIsvGroup`)才 `refreshIsvPerm`。
  网关按 isvId 缓存可调接口列表,组内新增接口后要重新保存相关 ISV 的分组,或重启网关。
- 本地缓存懒加载且会缓存「查不到」:ISV 或接口首次查不到也会缓存空结果,靠刷新事件或重启纠正。

## 回调通知

- openapi 实现继承 `AbstractBaseApiImpl` 调 `sendNotifyTask(openContext, result, remark)` → `NotifyFacade` → HTTP Interface `POST /notify/exec`
  (sop-admin,不是 `/inner`;商业版按 group 名带服务间签名)。当前 IoT 北向接口都没有发回调,只有样例 `TenantImpl`。
- `NotifyServiceImpl`:地址先取请求里的 `notify_url`,为空取 ISV 的 `notify_url`;POST JSON(公共参数 + `biz_content`),用**平台私钥** RSA2 签名,
  ISV 用平台公钥验(样例 `NotifyCallbackController`,`SignUtil.rsaCheckV2`)。只认 HTTP 200。
- 每条落 `sop_notify_info`。失败按 `thinglinks.notify.time-level`(默认 `1m,5m,10m,30m,1h,2h,5h`)退避,发送次数达到档数即 `RETRY_OVER`
  (最后一档实际用不到);`NotifySchedule` 每分钟 `@Scheduled` 一次,只取 `next_send_time` **恰好等于当前分钟**的失败记录 ——
  进程停掉错过的那一分钟不会补发,多实例会重复发。控制台 `/sopNotifyInfo/push` 立即重发(可换地址)、`/end` 结束重试。

## 安全边界与两版差异

- sop-gateway 不依赖 `thinglinks-common-config`,所以**没有**商业版的 `InternalAuthFilter`,ISV 签名是它唯一的认证。
- **Dubbo 通道没有调用方认证**(商业版服务间签名只管 HTTP,见 `../security/internal-api-governance.md`):sop-gateway → openapi 的泛化调用、
  openapi → sop-gateway 的接口注册、sop-admin → sop-gateway 的刷新都是。能连上 Nacos 与 Dubbo 端口的人可以伪造 `OpenContext.tenantId`
  直接调 openapi,或注册接口 —— Nacos 与两者的 Dubbo 端口不得对外。
- openapi → link 走 HTTP Interface,商业版自动带签名;sop-admin、openapi 依赖 `thinglinks-common-config`,商业版 HTTP 端口同样只收签名请求,actuator 有 Basic 认证。
- **actuator**:sop-gateway 现状没有 actuator 认证,按 `common.yml` 暴露全部端点且 `shutdown` 为 `access: unrestricted`,18750 对公网时
  `/actuator/**` 匿名可达,合入下述修复前要在 nginx 屏蔽。待合入:`hotfix/2026.12-gateway-actuator-auth` 起,sop-gateway 加
  `ActuatorAuthFilter`(Basic,账号取 `actuator.security.username/password` 即 `ACTUATOR_USERNAME/PASSWORD`,未配置则拒绝全部 actuator 请求),
  `common.yml` 的 `shutdown` 改为 `access: none`(该分支为商业版;开源版移植在待合入的 `fix/gateway-hotfix-from-pro`)。
- 两版这四个模块的源码一致;差异只有上面的服务间签名(商业版)与 SDK 联调测试取凭据的方式。

## 排查

| 现象(`code` / `sub_code`) | 先看 |
| --- | --- |
| 40002 `isv.invalid-method` | `method + version` 不在 `sop_api_info`;openapi 启动日志有没有「开放接口注册成功」;是不是走了 `/rest` |
| 99999 `isp.service-not-available` | 接口在管理端被下线(`status`) |
| 40002 `isv.invalid-app-id` / 40006 `isv.access-forbidden` / 40002 `isv.invalid-expiration-time` | ISV 不存在 / 禁用(含待审)/ 过期;刚改完仍报,查网关缓存是否刷新(多实例 `local`) |
| 40006 `isv.route-no-permissions` | 接口 `is_permission=1`,ISV 所在组没有它;组里刚加的接口见上节刷新坑 |
| 40002 `isv.missing-signature-config` | `sop_isv_keys.public_key_isv` 为空 |
| 40002 `isv.invalid-signature` | 原文不一致(漏参/多参、`biz_content` 不是原串、`sign_type` 与算法不符、charset);私钥与公钥是否配反(ISV 私钥签,平台公钥只用于验回调) |
| 40002 `isv.invalid-timestamp` | 格式不是 `yyyy-MM-dd HH:mm:ss`,或比服务端(`Asia/Shanghai`)早 300 秒以上 |
| 40001 `isv.missing-*` / 20001 `aop.invalid-auth-token` | 缺公共参数 / `needToken` 接口没带 `app_auth_token` |
| 40002 `isv.error-parameter` | Request 字段校验失败(提供方 `validation: jvalidationNew`) |
| 50003 `isp.biz-error` | openapi 抛 `OpenException`,看 `sub_code` / `sub_msg` |
| 99999 `isp.service-unknown-error` | Dubbo 无提供者 / 超时(5 s)/ openapi 抛了非 `OpenException` 的异常(如 ISV 没租户);查 openapi `[sop_trace][dubbo_server]` 与 sop-gateway「接口请求报错」日志 |
| ISV 收不到回调 | `sop_notify_info` 的状态、`error_msg`、`notify_url`;回调方是否返回 200;是否已 `RETRY_OVER` |

> 泛化调用没设 `retries`,按 Dubbo 默认 failover 超时可能重试(核对 Dubbo 3.3 默认值),写类接口要自己保证幂等。

---

> 核对基线 2026-12-19:商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)与 `thinglinks-util-pro` 的
> `thinglinks-sop-support`;开源版 monorepo `thinglinks`(`feature/202612_v1.5`)`thinglinks-cloud/` 下四个模块逐文件比对;
> actuator 修复对照商业版 `hotfix/2026.12-gateway-actuator-auth`(`96e3b6e17`、`6f78ec161`)。

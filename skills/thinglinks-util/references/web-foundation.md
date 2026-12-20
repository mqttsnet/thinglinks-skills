# 服务端 Web 底座(boot / mvc / echo / log / scan)

cloud 每个 `*-server` 的 Controller → Service → Manager → Mapper、统一返回、异常处理、字典回显、操作日志与接口登记,
底座都在 util 的这五个模块。两条线代码逐字相同(商业版 `thinglinks-util-pro` 1.0.9 / 开源版 `thinglinks-util/` 1.5.0)。

先记住一个前提:**`thinglinks-boot` 和 `thinglinks-mvc` 都没有自动配置**(`thinglinks-boot` 的 `AutoConfiguration.imports` 是空文件,
mvc 根本没有),它们提供的是要被继承的抽象类;echo / log / scan 有 `AutoConfiguration.imports` 登记。cloud 各服务还额外
`@ComponentScan({"com.mqttsnet.basic", "com.mqttsnet.thinglinks"})`(`BizConstant.UTIL_PACKAGE` / `BUSINESS_PACKAGE`),
所以 util 里带 `@Configuration` / `@Component` 的类即使没登记也会被扫到。

## 统一返回 `R`(thinglinks-core)

`com.mqttsnet.basic.base.R<T>`:`code`、`data`、`msg`(默认 `ok`)、`path`、`extra`、`timestamp`、`errorMsg`、`trace`。

| 常量 | 值 |
| --- | --- |
| `SUCCESS_CODE` | 0(`getIsSuccess()` 对 0 和 200 都返回 true) |
| `FAIL_CODE` / `TIMEOUT_CODE` | -1 / -2 |
| `VALID_EX_CODE` / `OPERATION_EX_CODE` | -9 / -10 |

工厂:`R.success(data)`、`R.success()`(data = true)、`R.fail(msg)` / `fail(code, msg)` / `fail(BaseExceptionCode)` / `fail(BizException)`、
`R.validFail(...)`、`R.timeout()`。msg 为空时用 `DEF_ERROR_MESSAGE`「系统繁忙，请稍候再试」。

**cloud 的 Controller 要自己返回 `R`**:`thinglinks-boot` 里的 `AbstractGlobalResponseBodyAdvice`(非 `R` 返回值自动包成 `R.success`)
在两条线的 cloud 里都**没有子类**,所以没有生效;`@IgnoreResponseBodyAdvice`(thinglinks-annotation)目前只是标记,
验证码、回显等几个 Controller 上加了它也没有实际作用。返回裸对象就是裸 JSON,前端按 `R` 解析会失败。

## 全局异常 `AbstractGlobalExceptionHandler`(thinglinks-boot)

cloud 用 `thinglinks-common-config` 的 `ExceptionConfiguration extends AbstractGlobalExceptionHandler`(`@RestControllerAdvice`,
只在 Servlet Web 应用生效);网关另有一份 `gateway-server` 的 `ExceptionConfiguration`。

| 异常 | HTTP 状态 | `R.code` / msg |
| --- | --- | --- |
| `BizException` / `ArgumentException` | 400 | 异常自己的 code 和 message |
| `ForbiddenException` / `UnauthorizedException` | 403 / 401 | 异常自己的 code 和 message |
| `SaTokenException` / `NotLoginException` | **200**(方法上没有 `@ResponseStatus`) | 异常 code;未登录按类型给提示 |
| 参数绑定、类型不匹配、缺参、JSON 不可读、`ConstraintViolationException`、`MethodArgumentNotValidException` | 400 | `PARAM_EX` / `BASE_VALID_PARAM` 等,带字段提示 |
| `NullPointerException`、`IllegalArgumentException`、`IllegalStateException` | 400 | 固定文案,不回显原异常信息 |
| SQL 相关(`PersistenceException` / `MyBatisSystemException` / `SQLException` / `DataIntegrityViolationException`) | 400 | `SQL_EX`;`PersistenceException` 包着 `BizException` 时取内层 |
| 其余 `Exception` | 400 | `SYSTEM_BUSY` |

- 业务失败统一抛 `BizException`(`BizException.wrap(...)`),**HTTP 状态是 400**,前端靠 `R.code` 区分。
- `errorMsg` 放异常原文,`spring.profiles.active=prod` 时置空(`StrPool.PROD`);排查生产问题看日志,别指望响应体。
- 这些处理器所在包 `com.mqttsnet.basic.boot.handler` 在 log-starter 的 logback 里单独路由到异常日志文件。

## 序列化与参数绑定 `BaseConfig`(thinglinks-boot)

抽象类,cloud 由 `WebConfiguration extends BaseConfig`(thinglinks-common-config)和两个执行器的 `XxlJobConfig` 继承。它提供:

- `thinglinksJsonMapperBuilderCustomizer`(Jackson 3 `JsonMapperBuilderCustomizer`,按 **bean 名**去重,因为同一应用里可能有多个子类):
  默认 `Locale.CHINA`、系统时区、`yyyy-MM-dd HH:mm:ss` 日期格式;关闭时间戳输出、`FAIL_ON_EMPTY_BEANS`、`FAIL_ON_UNKNOWN_PROPERTIES`;
  允许单引号、未转义控制字符;`findAndAddModules()` 之后再 `addModule(new LampJacksonModule())`,保证 Long / BigInteger / BigDecimal → 字符串
  与日期格式优先(见 [core-utils](core-utils.md))。
- `@RequestParam` 的 `String → Date / LocalDate / LocalTime / LocalDateTime` 四个 `Converter`。
- `SpringUtils` 的容器注入。

同模块的 `DefaultAsyncTaskConfig`(`@EnableAsync` 线程池,`thinglinks.async.*`)见 [thread-pool](thread-pool.md)。

## 分层基类(thinglinks-mvc)

包 `com.mqttsnet.basic.base`,约定 controller → biz(可选,跨数据源编排,不加本地事务)→ service(事务)→ manager(单表)→ mapper。

| 层 | 基类 | 说明 |
| --- | --- | --- |
| Controller | `SuperController<S, Id, Entity, SaveVO, UpdateVO, PageQuery, ResultVO>` | = `SuperSimpleController` + Save / Update / Delete / Query 四个接口的 default 方法 |
| | `SuperReadController` / `SuperWriteController` / `SuperSimpleController` | 只读 / 只写 / 只拿 service |
| | `SuperCacheController` | 加 `refreshCache` / `clearCache`,`get` 走缓存 |
| | `SuperExcelController` / `SuperPoiController` | 加 `/export`、`/import` |
| Service | `SuperService` / `SuperCacheService`(+ `*Impl`) | |
| Manager | `SuperManager<T> extends IService<T>` / `SuperCacheManager` | `saveBatchSomeColumn` 等 |
| Mapper | `SuperMapper<T> extends BaseMapper<T>` | |

基类自带的端点(相对 Controller 的 `@RequestMapping`):`POST`(新增)、`POST /copy`、`PUT`(改非空字段,`@Validated(SuperEntity.Update.class)`)、
`DELETE`(body 为 id 列表)、`GET /{id:[0-9]+}`、`GET /detail?id=`、`POST /page`(`PageParams<PageQuery>`)、`POST /query`、
`POST /queryIds` 与 `/findByIds`。扩展点是 `handlerSave` / `handlerUpdate` / `handlerDelete` 等 default 方法;
**不要改基类方法上的 `@RequestMapping`**,网关接口权限是按这些路径登记的。基类方法都带 `@WebLog`,会进操作日志。

## 字典 / 关联字段回显(thinglinks-echo-starter)

用法:VO 字段上标 `@Echo(api = ..., ref = ..., dictType = ..., beanClass = ...)`(thinglinks-annotation),Controller 方法上标 `@EchoResult`
(由 `EchoResultAspect` 处理),或手动 `echoService.action(obj)`。cloud 的 `api` 取 `EchoApi` 常量,都是实现了 `LoadService`
(`Map<Serializable, Object> findByIds(Set<Serializable>)`)的 bean 名:`dictFacadeImpl`(字典,`dictType` 对应字典的 parent key,键形如
`LINK_DEVICE_STATUS###1`)、`orgFacadeImpl`、`positionFacadeImpl`、`defUserFacadeImpl`、`defTenantManagerImpl`、`defApplicationManagerImpl`;
`Echo.ENUM_API` 直接取 `BaseEnum.getDesc()`。

写回规则:对象实现 `EchoVO` 时放进 `getEchoMap()`(键是字段名);**否则直接覆盖原字段**(类型允许时),原始值就没了。
填了 `ref` 时另写到 `ref` 指定的字段。递归深度 `max-depth`(默认 3),防循环引用。

配置前缀 `thinglinks.echo`(`EchoProperties`):

| 属性 | 默认 | Nacos `common.yml` |
| --- | --- | --- |
| `enabled` / `aop-enabled` | true / true | true / true(网关 `thinglinks-gateway-server.yml` 两个都关) |
| `base-packages` | 空 | `com.mqttsnet.basic`、`com.mqttsnet.thinglinks`(启动时预扫带 `@Echo` 的类) |
| `dict-separator` / `dict-item-separator` | `###` / `,` | 同 |
| `guava-cache.enabled` | **true** | true |
| `guava-cache.maximum-size` / `refresh-write-time`(分钟)/ `refresh-thread-pool-size` | 1000 / 2 / 10 | 5000 / 2 / 10 |

本地缓存(`5f675b3`,两条线都有):

- **按租户隔离**:缓存键 `CacheLoadKeys` 的 `equals` / `hashCode` 包含 `tenantId`(取自 `ContextUtil.getTenantId()`)。
  字典是「平台默认 `def_dict` + 租户覆盖 `base_dict`」两层,而字典键跨租户相同;不带租户判等就会把 A 租户改过的文案给 B 租户。
  `CacheLoadKeysTenantTest` 固定了这一点。**改缓存键时 tenantId 不能去掉。**
- **刷新走后台线程**:Guava `refreshAfterWrite(2 分钟)`,到期后先返回旧值,`DefCacheLoader.reload` 在固定线程池里重载。
  重载前用 `ContextUtil.setTenantId(key.getTenantId())`(不能只设库池名:下游按 `TenantId` 请求头判断租户),结束后 `ContextUtil.remove()`。
- 后果:改了字典 / 机构 / 用户名,其他节点最多晚约 2 分钟看到;键还包含**这一批 id 的集合**,同一批 id 才命中。
  需要强一致的地方调 `echoService.action(obj, false)` 绕过缓存,或者在 `LoadService` 自己加 Redis 缓存。
- 回显是逐个 `api` 串行调用(跨服务时走 HTTP Interface),没缓存时单次请求会多出几次远程调用的耗时 —— 这是默认开缓存的原因。

排查「回显为空」:日志里找「没有找到@Echo注解中api属性的实例」(该 `api` 的 bean 不在当前服务)、「递归回显层级过深」;
跨服务回显值丢类型时给 `@Echo` 填 `beanClass`。

## 操作日志(thinglinks-log-starter)

- 切面 `SysLogAspect`:切点是 `com.mqttsnet.basic.base.controller` 包下的 public 方法 **或** 标了 `@WebLog` 的方法,
  但只有找到 `@WebLog` 且 `enabled=true` 时才记录(类上 `@WebLog(enabled = false)` 可整类关闭)。
- `@WebLog` 属性:`value`(支持 SpEL,如 `"'查询:' + #id"`)、`modular`、`request`(记入参,默认 true)、`requestByError`(`request=false` 时出错仍记入参)、
  `response`(记返回值)、`controllerApiValue`。参数、返回值、异常栈都截到 65535 字符;`multipart/form-data` 不记参数体。
- 记录内容 `OptLogDTO`:耗时、IP(`Ip2RegionAutoConfiguration` 在配置了 `thinglinks.log.ipv4/ipv6.xdb-path` 时解析归属地)、
  trace、token、租户 id、库池名、用户与机构。方法结束后发布 `SysLogEvent`,由 `SysLogListener`(`@Async`)消费,
  消费前把租户、token、库池名恢复到 `ContextUtil`。
- 落库:`thinglinks.log.type`(`OptLogType`:`DB` / `LOGGER`;`OptLogProperties` 默认 `DB`)。
  - `LOGGER`(或未配置)时 starter 自己注册监听器,写到日志点 `OPT_LOG`。
  - `DB` 时由 cloud `WebConfiguration` 注册 `new SysLogListener(logApi::save)`:`LogFacade` → oauth 的 HTTP Interface
    `LogApi`(`POST /optLog`)→ oauth `WebLogController` 用 `BaseOperationLogService` 写 `base_operation_log`;**当前没有租户 id 时直接丢弃**。
    Nacos `common.yml` 为 `enabled: true`、`type: DB`;网关 `thinglinks.log.enabled=false`。
- starter 还带全局 `logback-spring.xml`:`dev` profile 同步输出,其余 profile 全异步;文件在 `logging.file.path`(默认 `/data/projects/logs`)
  下按服务名分 `root.log` / `project.log` 等,单文件 128MB、保留 60 天、总量 20GB。格式由 `logging.common-pattern` 覆盖,不用改 xml。

要审计一个新接口:Controller 方法上加 `@WebLog("…")`。切面要从 `RequestContextHolder` 取 Servlet 请求,在 MQ 消费、定时任务等
非 Web 线程里执行到带 `@WebLog` 的方法时会抛「只能在Spring Web环境使用@WebLog记录日志」,被 `tryCatch` 吞成一条 warn,不记日志。

## 接口扫描与接口登记(thinglinks-scan-starter)

- `ScanAutoConfigure`(`thinglinks.scan.enabled`,默认 true;`base-package` 默认 `com.mqttsnet`,逗号分隔多个)在启动时用
  `RequestMappingScanUtils` 扫一遍 `RequestMappingHandlerMapping`,按 Controller 简单类名分组生成 `SystemApiVO`
  (`name` = `@Tag.name` + `@Operation.summary`、`requestMethod`、`uri` = `spring.application.path` + 映射路径、`springApplicationName`、`controller`)。
  标了 `@Hidden` 的方法跳过。
- `SystemApiScanController` 暴露 `GET /anyone/systemApiScan`。前端资源维护页(`views/devOperation/application/defResource` 的
  `ResourceApiSelect.vue`)按服务前缀调 `/{服务前缀}/anyone/systemApiScan`,选中的接口存到资源的接口登记里;网关的
  `ResourceApiLocalCache` 按这些登记做 URI 权限判定(详见 cloud [gateway](../../thinglinks-cloud/references/system/gateway.md))。
  所以「新接口 403」时先确认扫描结果里有它、登记的路径带了服务前缀。
- 扫描结果只在启动时生成一次,改了接口要重启服务才会出现在选择框里。
- 扫描读 `RequestMappingInfo.getPatternsCondition()`,依赖 Nacos `common.yml` 的
  `spring.mvc.pathmatch.matching-strategy: ANT_PATH_MATCHER`。改成默认的 PathPattern 匹配后这里拿到的是 null,扫描会失败。
- `/anyone/**` 在网关属于 `thinglinks.ignore.anyone`(需登录、不校验 URI 权限),任何登录用户都能列出服务的全部接口。

---

> 📌 **最后核对**:2026-12-19,对照商业版 `thinglinks-util-pro`(`feature/2026.12-feature-syncCode`)的 thinglinks-core / boot / mvc / echo / log / scan
> (与开源版 `thinglinks/thinglinks-util` 逐字相同)、商业版 cloud `thinglinks-common-config`、Nacos `common.yml` 与 web `ResourceApiSelect.vue`。

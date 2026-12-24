# 服务端 Web 底座(boot / mvc / echo / log / scan)

> 官网:[分层与编码规范](https://thinglinks.mqttsnet.com/develop/backend/conventions.md)、[数据库与 ORM](https://thinglinks.mqttsnet.com/develop/backend/database.md)、[请求链路](https://thinglinks.mqttsnet.com/develop/architecture/request-flow.md)。本篇只写官网没有的代码细节。

两条线代码相同。`thinglinks-boot`、`thinglinks-mvc` **没有自动配置**,提供的是给人继承的抽象类;cloud 另靠
`@ComponentScan({"com.mqttsnet.basic", "com.mqttsnet.thinglinks"})` 扫到未登记的组件。

## 返回与异常

- `core` 的 `base.R`:`getIsSuccess()` 对 `code` 0 和 200 都为 true。
- **Controller 必须自己返回 `R`**:`AbstractGlobalResponseBodyAdvice` 在 cloud 没有子类,`@IgnoreResponseBodyAdvice` 目前只是标记。
- cloud 用 `ExceptionConfiguration extends AbstractGlobalExceptionHandler`(网关另有一份)。业务异常是 HTTP 400,但
  **`SaTokenException` / `NotLoginException` 返回 200**;`ForbiddenException` / `UnauthorizedException` 是 403 / 401。
- `NullPointerException`、`IllegalArgumentException`、`IllegalStateException` 回固定文案。`errorMsg` 带异常原文,
  `spring.profiles.active=prod` 时置空,生产排查看日志(`com.mqttsnet.basic.boot.handler` 单独路由到异常日志)。

## BaseConfig 与 mvc 基类

- `BaseConfig`(cloud 的 `WebConfiguration`、执行器的 `XxlJobConfig` 继承):按 **bean 名**注册
  `thinglinksJsonMapperBuilderCustomizer`(`yyyy-MM-dd HH:mm:ss`、忽略未知属性、最后加 `LampJacksonModule`)、`@RequestParam` 日期转换器。
- 另有 `SuperCacheController`、`SuperExcelController` / `SuperPoiController`。**不要改基类方法上的 `@RequestMapping`**,网关权限按这些路径登记。

## 回显(thinglinks-echo-starter)

- `@Echo(api=...)` 的 `api` 是 `LoadService` 实现的 bean 名;`Echo.ENUM_API` 取 `BaseEnum.getDesc()`。`@EchoResult` 或 `echoService.action(obj)`。
- ⚠️ 对象实现 `EchoVO` 时写进 `echoMap`;**否则直接覆盖原字段**。填了 `ref` 另写到指定字段。`max-depth` 默认 3。
- 本地缓存默认开(`thinglinks.echo.guava-cache.*`,2 分钟 `refreshAfterWrite`,先返回旧值后台刷新)。强一致用 `echoService.action(obj, false)`。
- **缓存键 `CacheLoadKeys` 的 equals 含 `tenantId`,改键时不能去掉**(字典键跨租户相同,否则串租户)。重载线程用 `ContextUtil.setTenantId`,
  只设库池名不够。键还包含整批 id 的集合。
- 网关把 `thinglinks.echo` 的 `enabled` / `aop-enabled` 都关了。
- 回显为空:搜日志「没有找到@Echo注解中api属性的实例」(该 bean 不在当前服务)、「递归回显层级过深」;跨服务丢类型给 `@Echo` 填 `beanClass`。

## 操作日志(thinglinks-log-starter)

- 切面 `SysLogAspect`,只有找到 `@WebLog` 且 `enabled=true` 才记。mvc 基类方法都带 `@WebLog`。内容截断到 65535 字符,`multipart` 不记参数体。
- `type=DB` 链路:`SysLogEvent` → `SysLogListener`(`@Async`)→ `LogFacade` → oauth `POST /optLog` → `base_operation_log`;
  **没有租户 id 时直接丢弃**。`LOGGER` 写日志点 `OPT_LOG`。
- MQ 消费、定时任务等非 Web 线程执行到 `@WebLog` 方法只打一条 warn「只能在Spring Web环境使用@WebLog记录日志」,不记录。
- 全局 `logback-spring.xml`:非 `dev` 全异步,默认目录 `/data/projects/logs`,格式由 `logging.common-pattern` 覆盖。

## 接口扫描(thinglinks-scan-starter)

- `GET /anyone/systemApiScan`(`thinglinks.scan.enabled` / `base-package`)。web 的 `ResourceApiSelect.vue` 按服务前缀调它,登记结果供网关
  `ResourceApiLocalCache` 做 URI 权限判定。`@Hidden` 的方法跳过。
- **只在启动时扫一次**,新接口要重启才选得到;403 时确认扫描结果里有它且登记路径带服务前缀。
- 依赖 `spring.mvc.pathmatch.matching-strategy: ANT_PATH_MATCHER`,改成 PathPattern 扫描会失败。
- `/anyone/**` 只要求登录,任何登录用户都能列出服务的全部接口。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(商业版 util / cloud / web,util 部分与开源版相同),官网比对 2026-12-22。

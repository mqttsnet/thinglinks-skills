# 模块装配与注意点

> 官网:[工具包参考](https://thinglinks.mqttsnet.com/develop/backend/toolkit.md)、[数据桥接与连接器扩展](https://thinglinks.mqttsnet.com/develop/business/iot/data-bridge.md)、[数据导入与导出](https://thinglinks.mqttsnet.com/develop/backend/excel.md)。本篇只写官网没有的代码细节。

模块用途看官网工具包页;清单以根 `pom.xml` 的 `<modules>` 为准:商业版 36 个,比开源版(35 个)多 `thinglinks-social-starter`。

## 装配方式(排查「bean 没装配 / 配置不生效」)

- cloud 不 import `thinglinks-bom`,由 `thinglinks-dependencies-parent` 逐个声明版本。BOM 里**没有** tds、dynamic-tp、captcha、
  xxl-job-core、elasticsearch,外部项目引用要自己写版本。
- 登记了 `AutoConfiguration.imports`:protocol、swagger2、scan、xss、cloud、echo、sop-spring-boot-starter、cache、log、groovy-engine、databridge;
  商业版另有 social、dynamic-tp(只登记告警过滤)。
- 其余(boot、databases、condition、easyexcel、chatgpt、plugins、dynamic-tp、dinger 等)靠
  `@ComponentScan({"com.mqttsnet.basic", "com.mqttsnet.thinglinks"})`。**不扫这两个包的应用不会装配。**

## 与官网不一致或官网没写的坑

| 模块 | 事实 |
| --- | --- |
| condition | 官网写的开关 `thinglinks.condition.enabled` **不起作用**(条件注解被注释掉)。求值出错按不成立,不抛异常。商业版数值按大小比较,开源版整数和小数相比就不成立 |
| social | 仅商业版,第三方登录。平台 SDK 是 optional,使用方自己引入。cloud 从运维平台「接口管理」取应用(oauth `InterfaceSocialAppRepository`),`thinglinks.social.apps` 不生效 |
| easyexcel | 商业版入库写在 `ExcelCheckManager.saveImportExcel`(整个文件没有错误才调一次);`maxImportRows` 不设时每 5000 行分批检查,查不出跨批重复 |
| statemachine | 官网写预留、平台没用;link-biz 的 OTA 状态机(`ota/service/statemachine`)依赖它带来的 COLA |
| plugins | ⚠️ `PluginConfigImpl.getProperty` 是占位实现,返回 `pluginId + " --->>> " + key`,插件读不到真实配置 |
| chatgpt | 自带的 `OkHttpClient` 会打印请求头,直接用它要先换掉 `HttpLoggingInterceptor` bean。mqs 没用它,自建客户端 |
| rabbitmq | 开关是 `spring.rabbitmq.enabled`;桥接的 RabbitMQ 走 databridge 直连,不受它影响 |

## databases 要点

- ⚠️ `thinglinks.database.id-type` 属性类默认 `HU_TOOL`,但 bean 条件里 `DEFAULT` 带 `matchIfMissing=true`:**不配时实际是 `DEFAULT`**
  (UidGenerator + `worker_node` 表)。
- `LampMetaObjectHandler` 的 `createdBy` 取 `ContextUtil`,异步线程里为空。`@TenantLine` 控制单个 Mapper 是否加租户条件。
- 商业版新增时自动填 `created_org_id`(`ContextUtil.getCurrentOrgId()`:部门,没有部门取单位),字段要标 `@TableField(fill = FieldFill.INSERT)`。
  定时任务和消息消费里没有登录信息,要业务自己填。

## databridge SPI

`com.mqttsnet.basic.databridge`,官网只讲 `Sink`。另有入方向 `Source`(内置 http、kafka、mqtt)和 `Serializer`(`name()` 匹配
`ConnectorConfig.getSerialization()`;json / string / binary / avro),同样由 `ConnectorRegistry` 自动收集。cloud 侧用法和地址限制见
[data-bridge](../../thinglinks-cloud/references/iot/data-bridge.md)。

- 开源版 1.5.0 的关系数据库类 Sink 建连接池就空指针(`new HikariDataSourceCreator()` 没传配置),写不进去。
- 商业版 `Sink`:连接检查实现 `probe`(抛异常,文字给用户看),保存前的检查放 `validate`;目标和超时用 `config.target()`、`config.sendTimeout()` 取;
  `SendResult.canRetry()` 默认按异常判断(参数、数据、语法错误不重试)。冲突策略 `WriteMode`,PostgreSQL、人大金仓选更新时必须填 `conflictKeys`。
- 商业版 `Source`:回调抛 `SourceRejectedException` 跳过这条,其他异常保留消息重试;每个实例都会收到全部消息的协议 `exclusive()` 返回 true。

---

> 📌 **最后核对**:2026-12-25,商业版 util `0fd2965`、cloud `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

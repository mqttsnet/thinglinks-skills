# 模块目录(35 个模块逐个过一遍)

根 `pom.xml` 的 `<modules>` 声明 35 个模块(另有 `thinglinks-all`、`thinglinks-sop-support` 下各 2 个子模块),两条线清单相同、
代码几乎逐字相同(差异见 [build-release](build-release.md))。本篇回答「某个模块是干什么的、在哪配、cloud 用没用」;
已有专篇的只给链接。「cloud 使用」一列按商业版 cloud(`thinglinks-cloud-pro-datasource-column`)的 POM 依赖与 import 统计,
开源版 cloud 1.5.0 同结构。

## 先弄清模块是怎么装配进来的

1. **cloud 怎么依赖 util**:`thinglinks-dependencies-parent` 以 `com.mqttsnet.basic:thinglinks-parent` 为 parent,再用
   `thinglinks-util.version` 逐个声明 util 模块的版本(**不 import `thinglinks-bom`**)。各 `*-server` 依赖 `thinglinks-all-cloud`
   (= `thinglinks-all-boot` + `thinglinks-cloud-starter`),所以 all-boot 里的 23 个模块在每个服务的 classpath 上都有。
2. **三种装配方式**:
   - 登记在 `META-INF/spring/…AutoConfiguration.imports`:protocol、swagger2、scan、xss、cloud、echo、sop-spring-boot-starter、cache、
     log、groovy-engine、databridge。
   - `AutoConfiguration.imports` **是空文件**或没有:boot、databases、condition、easyexcel、chatgpt、plugins、dynamic-tp、dinger 等。
     它们的 `@Configuration` / `@Component` 能生效,是因为 cloud 每个服务都 `@ComponentScan({"com.mqttsnet.basic", "com.mqttsnet.thinglinks"})`
     (`BizConstant.UTIL_PACKAGE` / `BUSINESS_PACKAGE`)。不按这个包扫描的应用(例如外部项目单独引 util)这些配置**不会装配**。
   - 注解 opt-in:`@EnableKafkaStarter`、`@EnableRocketmqStarter`、`@EnableRabbitmqStarter`、`@EnableFormValidator`、`@EnableDynamicTp`(dynamic-tp 自带)。
3. 配置前缀统一是 `thinglinks.*`(`Constants.PROJECT_PREFIX`),第三方组件沿用各自的前缀(`spring.kafka`、`rocketmq`、`knife4j`、`dynamictp`…)。

## 基础与聚合

| 模块 | 做什么 | 核心类 / 配置 | cloud 使用 | 注意 |
| --- | --- | --- | --- | --- |
| `thinglinks-parent` | 第三方依赖版本与插件管理(Spring Boot 4.1.0 parent、JDK 25、Groovy 5.0.6、release profile) | `pom.xml` | cloud 的 parent | 见 [build-release](build-release.md) |
| `thinglinks-bom` | util 自身 30 个工件的版本清单(**不含** tds-starter、dynamic-tp-starter、captcha-starter、xxl-job-core、elasticsearch-starter) | `pom.xml` | **未被 cloud 引用**(cloud 用 parent + 显式版本) | 外部项目引 util 时 import 它 |
| `thinglinks-annotation` | 跨模块注解,无逻辑 | `@Echo` / `@EchoResult`、`@WebLog`、`@IgnoreResponseBodyAdvice`、`@TenantLine`、`@LoginUser`、`@NotEmptyPattern`、`@PlainTextRequired` | 全部服务(经 all-boot),base-biz / link-biz 直接依赖 | `@LoginUser` 的解析器在 cloud `thinglinks-login-user-resolver`(`ContextArgumentResolver`) |
| `thinglinks-core` | ID、Jackson、`R`、异常、`ContextUtil`、加解密、topic 匹配、HLC 等 | 见 [core-utils](core-utils.md)、[sensitive-field-encryption](sensitive-field-encryption.md) | 全部 | — |
| `thinglinks-boot` | Web 应用基础:Jackson 定制与参数转换、全局异常、`@Async` 线程池 | `BaseConfig`、`AbstractGlobalExceptionHandler`、`AbstractGlobalResponseBodyAdvice`、`DefaultAsyncTaskConfig`(`thinglinks.async.*`)、`WebUtils` | `thinglinks-common` / common-config、oauth-biz、两个执行器 | 抽象类要被继承才生效;见 [web-foundation](web-foundation.md)、[thread-pool](thread-pool.md) |
| `thinglinks-mvc` | Controller / Service / Manager / Mapper 基类 | `SuperController`、`SuperService`、`SuperManager`、`SuperMapper`、`PageParams` | 各 `*-biz` 与 file-sdk、data-scope-sdk | 见 [web-foundation](web-foundation.md) |
| `thinglinks-databases` | MyBatis-Plus 公共配置、多租户、ID 生成、Druid 方言补丁、时序扩展库驱动 | `BaseMybatisConfiguration`、`LampMetaObjectHandler`、`LampTenantLineInnerInterceptor`、`DatabaseProperties`(`thinglinks.database.*`) | 全部 `*-biz`;cloud `MybatisAutoConfiguration extends BaseMybatisConfiguration` | 见下文「databases 要点」与 [tds-extend-db](tds-extend-db.md) |
| `thinglinks-uid` | 百度 UidGenerator 改造版(`com.baidu.fsg.uid`) | `DefaultUidGenerator` / `CachedUidGenerator` / `HuToolUidGenerator`、`WorkerNodeDao`(表 `worker_node`) | 经 databases 传递;generator / system 直接注入 `UidGenerator` | 由 `thinglinks.database.id-type` 选实现 |
| `thinglinks-all` | 聚合:`thinglinks-all-boot`(23 个模块)、`thinglinks-all-cloud`(all-boot + cloud-starter) | `ThingLinksBootUtil` / `ThingLinksCloudUtil`(空壳类) | all-cloud:各 `*-server`;all-boot:gateway、common-config | 新增常用 starter 时记得加进 all-boot |

### databases 要点

- `thinglinks.database.multi-tenant-type`(`NONE` / `COLUMN` / `SCHEMA` / `DATASOURCE` / `DATASOURCE_COLUMN` / `SCHEMA_COLUMN`),
  商业版 cloud 模板是 `DATASOURCE_COLUMN`、`tenant-id-column: created_org_id`;`@TenantLine` 控制单个 Mapper / 方法是否加租户条件。
- `is-block-attack`(模板 true,拦全表 update/delete)、`is-illegal-sql`、`max-limit`、`p6spy`、`is-data-scope`、`init-database-prefix`。
- **ID 生成**:`id-type` = `DEFAULT` / `CACHE` 时用 UidGenerator,需要 `worker_node` 表分配 workerId(`DisposableWorkerIdAssigner`);
  `HU_TOOL` 用 hutool 雪花(`hutool-id.worker-id` / `data-center-id`)。⚠️ `DatabaseProperties.idType` 字段默认是 `HU_TOOL`,
  但三个 `UidGenerator` bean 的条件里 `DEFAULT` 带 `matchIfMissing = true` —— **不配 `id-type` 时实际装配的是 `DEFAULT`**,
  读属性对象会得到相反的结论。cloud 模板显式配了 `id-type: CACHE`。
- `LampMetaObjectHandler`(bean `myMetaObjectHandler`)插入时填 id(为空才生成)、`createdBy` / `updatedBy`(`ContextUtil.getUserId()`)、
  时间字段 —— 异步线程里没有上下文时这些字段会是空的(见 [thread-pool](thread-pool.md))。
- `WriteInterceptor`(演示环境禁写)整个文件已注释掉,cloud 里只剩相关注释。

## Web 横切

| 模块 | 做什么 | 核心类 / 配置 | cloud 使用 | 注意 |
| --- | --- | --- | --- | --- |
| `thinglinks-echo-starter` | 字典 / 机构 / 用户等关联字段回显 | `EchoService`、`@Echo`、`@EchoResult`、`thinglinks.echo.*` | 经 all-boot 到各服务,15 个 `*-biz` 直接依赖 | 本地缓存按租户隔离且默认开启;见 [web-foundation](web-foundation.md) |
| `thinglinks-log-starter` | 操作日志切面 + 全局 logback 配置 + IP 归属地 | `SysLogAspect`、`@WebLog`、`SysLogListener`、`thinglinks.log.*` | 全部服务;system / generator / gateway / 执行器直接依赖 | 见 [web-foundation](web-foundation.md) |
| `thinglinks-scan-starter` | 启动时扫描本服务接口,暴露 `GET /anyone/systemApiScan` | `RequestMappingScanUtils`、`thinglinks.scan.*` | 全部服务(经 all-boot);web 资源维护页调用 | 依赖 `ANT_PATH_MATCHER`;见 [web-foundation](web-foundation.md) |
| `thinglinks-swagger2-starter` | Knife4j / springdoc OpenAPI 3 文档 | `SwaggerAutoConfiguration`(`knife4j.enable`,缺省开)、`SwaggerProperties`(`thinglinks.swagger.*`:标题、版本、license、全局 header 参数) | 全部服务;gateway 直接依赖 | 名字里的 swagger2 是历史遗留,实际是 `knife4j-openapi3-jakarta`;`common.yml` 的 `thinglinks.swagger.license` 按发行版写各自许可 |
| `thinglinks-xss-starter` | query / 表单 / header 的 XSS 清洗 | `XssFilter`、`thinglinks.xss.*` | 全部 Servlet 服务 | JSON body 默认不洗;见 [input-protection](input-protection.md) |
| `thinglinks-validator-starter` | Hibernate Validator fail-fast + 自定义约束 + 表单规则接口 | `@EnableFormValidator`、`ValidatorUtils`、`/form/validator` | 两条线 18 个服务入口都标了 | 见 [input-protection](input-protection.md) |
| `thinglinks-captcha-starter` | EasyCaptcha 源码(`com.wf.captcha`:算术、中英文、GIF) | `ArithmeticCaptcha` / `SpecCaptcha` / `GifCaptcha` … | 只有 oauth-biz(`CaptchaServiceImpl`;配置类 `CaptchaProperties` 在 cloud,前缀 `thinglinks.captcha`) | 字体两条线不同:开源版用 JRE 逻辑字体,商业版内置 10 个 ttf |

## 消息、集成与外部服务

| 模块 | 做什么 | 核心类 / 配置 | cloud 使用 | 注意 |
| --- | --- | --- | --- | --- |
| `thinglinks-cloud-starter` | 服务间调用底座 | 见 [cloud-starter](cloud-starter.md) | 全部 `*-server` | — |
| `thinglinks-kafka-starter` | Kafka 生产消费装配 | 见 [kafka-starter](kafka-starter.md) | mqs-biz / mqs-biz-bus、broker-biz、rule-biz-bridge 依赖;mqs / rule / broker 服务标了 `@EnableKafkaStarter` | — |
| `thinglinks-rocketmq-starter` | RocketMQ opt-in 装配与上下文透传 | 见 [rocketmq-starter](rocketmq-starter.md) | **未被 cloud 启用**(无 `@EnableRocketmqStarter`) | — |
| `thinglinks-rabbitmq-starter` | RabbitMQ opt-in 装配,结构同 rocketmq-starter | `@EnableRabbitmqStarter`、`RabbitAutoConfigurationExcludeFilter`(`spring.factories` 里默认排除 Boot 的 `RabbitAutoConfiguration`)、`spring.rabbitmq.enabled`、`RabbitmqAddressValidator` + FailureAnalyzer | 经 all-boot 在 classpath 上,但**未被 cloud 启用** | 开关是 `spring.rabbitmq.enabled`(不是 `thinglinks.*`);桥接的 RabbitMQ 目标是 databridge `RabbitmqSink` 直连,不受此开关影响 |
| `thinglinks-databridge-starter` | 北向桥接 Sink / Source SPI | 见 [databridge-starter](databridge-starter.md) | rule-biz(桥接规则在 rule-biz-bridge) | — |
| `thinglinks-elasticsearch-starter` | 只有一个 POM,依赖 `spring-boot-starter-data-elasticsearch`,没有代码 | — | **未被 cloud 引用** | 要用 ES 时直接按 Spring Data 写 |
| `thinglinks-sop-support` | 开放平台 SOP 支持(gitee SOP 改造):`sop-service-support`(`@Open` / `@OpenGroup`、`OpenContext`、接口注册、smart-doc 文档模板、Dubbo 过滤器)与 `sop-spring-boot-starter`(`SopAutoConfiguration`) | `com.gitee.sop.support.*` | openapi-server / openapi-biz、sop-admin-biz、sop-gateway-server | 走 Dubbo;见 cloud [open-platform](../../thinglinks-cloud/references/system/open-platform.md) |
| `thinglinks-xxl-job-core` | XXL-JOB 3.4.2 执行器核心(源码原样同步) | `com.xxl.job.core.*` | iot-executor、base-executor(`XxlJobConfig extends BaseConfig`) | **GPL v3**,jar 内打的是模块自带的 LICENSE / NOTICE;见 cloud [job-scheduling](../../thinglinks-cloud/references/system/job-scheduling.md) |
| `thinglinks-dinger-starter` | 钉钉 / 企业微信 / 飞书机器人消息 | `INoticeProcessor` 的 `DingTalkNoticeProcessor` / `WeChatNoticeProcessor` / `FeiShuNoticeProcessor`;`DingTalkProperties` 等是普通 POJO(无配置前缀,由调用方按消息模板填) | base-biz 的 `DingtalkSmsMsgStrategyImpl` / `WxSmsMsgStrategyImpl` / `FeiShuSmsMsgStrategyImpl`;rule-biz 也依赖 | `AutoConfiguration.imports` 为空,靠扫描 |
| `thinglinks-chatgpt-starter` | OpenAI 客户端(`chatgpt-java`) | `OpenAiAutoConfiguration` 注册 `OpenAiClient` / `OkHttpClient`;`OpenAiProperties`(`thinglinks.openai.api-key` 列表、`api-host`) | 经 all-boot 在每个服务;mqs `ChatgptRequestHandler` 只用到 `OpenAiGptModelEnum`,客户端按设备请求参数**自己新建** | `AutoConfiguration.imports` 为空,靠扫描;⚠️ 自带的 `HttpLoggingInterceptor` 级别是 `HEADERS`,`OpenAILogger` 以 INFO 输出,会把 `Authorization: Bearer <key>` 打进日志 |

## 业务能力

| 模块 | 做什么 | 核心类 / 配置 | cloud 使用 | 注意 |
| --- | --- | --- | --- | --- |
| `thinglinks-protocol-starter` | 协议信封编解码与签名 | 见 [protocol-codec](protocol-codec.md) | link-biz、mqs-biz | — |
| `thinglinks-groovy-engine-starter` | 脚本引擎与编译期安全检查 | 见 [groovy-engine](groovy-engine.md) | rule-biz(`RedisScriptLoader`) | 两条线安全实现不同(开源版待合入) |
| `thinglinks-tds-starter` | 时序库 SQL 构造与类型映射 | 见 [tds-extend-db](tds-extend-db.md) | tds-biz / tds-api、link-biz、mqs-biz、rule-biz | — |
| `thinglinks-cache-starter` | Redis / Caffeine、cache-aside、锁 | 见 [cache-starter](cache-starter.md) | 全部 | — |
| `thinglinks-condition-starter` | 规则条件模型与求值 | `ConditionService`(`check` / `transfer` / `selectSingleCondition` …)、`ConditionEvaluatorService.compare`、`OperatorEnum`(22 个运算符:比较、like、in / includeAll / includeAny、between、isNull、为零 …)、`ConditionCronUtil`、`AppointEffectiveTimeDTO` | rule-biz(场景联动条件、生效时间窗、冷却、定时同步)与 rule-controller | `ConditionProperties`(`thinglinks.condition.enable`)目前没有被启用(`@EnableConfigurationProperties` 已注释) |
| `thinglinks-statemachine-starter` | 只有 POM,依赖 COLA `cola-component-statemachine` | — | link-biz 的 OTA 升级状态机(`OtaUpgradeStateMachine`、`OtaUpgradeStateMachineConfig`) | — |
| `thinglinks-plugins-starter` | 插件框架接入(`exp-plugin-manager-springboot-starter`) | `PluginConfigImpl` 经 `META-INF/services` 实现 `PluginConfig` | rule-biz `PluginInfoServiceImpl` | ⚠️ `PluginConfigImpl.getProperty` 是占位实现,返回 `pluginId + " --->>> " + key`,插件读不到真实配置 |
| `thinglinks-dynamic-tp-starter` | dynamic-tp 依赖聚合 + `ContextAwareExecutor` | 见 [thread-pool](thread-pool.md) | link / mqs / rule / video / broker / iot-executor | 依赖 `systemDefaultExecutor` |
| `thinglinks-easyexcel-starter` | Excel 导入导出(底层 `cn.idev.excel:fastexcel`) | `EasyExcelUtils.webWriteExcel` / `webImportExcel` / `exportErrorExcel`、`ExcelCheckManager`、`EasyExcelListener`、`@OptionalPattern` | link-biz 设备导入导出(`DeviceEasyExcelService`)、base-biz | `AutoConfiguration.imports` 为空 |

---

> 📌 **最后核对**:2026-12-19,对照商业版 `thinglinks-util-pro`(`feature/2026.12-feature-syncCode`,1.0.9)与开源版 `thinglinks/thinglinks-util`
> (`feature/202612_v1.5`,1.5.0)的根 `pom.xml`、各模块 POM 与 `AutoConfiguration.imports`;cloud 使用情况按商业版 cloud 各模块 POM 与 import 统计。

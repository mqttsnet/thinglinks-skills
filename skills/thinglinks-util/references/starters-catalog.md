# 模块装配与注意点

> 官网:[工具包参考](https://thinglinks.mqttsnet.com/develop/backend/toolkit.md)、[数据桥接与连接器扩展](https://thinglinks.mqttsnet.com/develop/business/iot/data-bridge.md)、[数据导入与导出](https://thinglinks.mqttsnet.com/develop/backend/excel.md)。本篇只写官网没有的代码细节。

模块清单和用途看官网工具包页;根 `pom.xml` 的 `<modules>` 为准。

## 装配方式(排查「bean 没装配 / 配置不生效」)

- cloud 不 import `thinglinks-bom`,由 `thinglinks-dependencies-parent` 逐个声明版本。BOM 里**没有** tds、dynamic-tp、captcha、
  xxl-job-core、elasticsearch,外部项目引用要自己写版本。
- 登记了 `AutoConfiguration.imports`:protocol、swagger2、scan、xss、cloud、echo、sop-spring-boot-starter、cache、log、groovy-engine、databridge。
- imports 为空或没有(boot、databases、condition、easyexcel、chatgpt、plugins、dynamic-tp、dinger 等):靠
  `@ComponentScan({"com.mqttsnet.basic", "com.mqttsnet.thinglinks"})`。**不扫这两个包的应用不会装配。**

## 与官网不一致或官网没写的坑

| 模块 | 事实 |
| --- | --- |
| condition | 官网写开关 `thinglinks.condition.enabled`;代码里 `@EnableConfigurationProperties` 和条件注解都被注释掉,**开关不起作用** |
| statemachine | 官网写预留、平台没用;link-biz 的 OTA 状态机(`OtaUpgradeStateMachine`)依赖它带来的 COLA |
| plugins | ⚠️ `PluginConfigImpl.getProperty` 是占位实现,返回 `pluginId + " --->>> " + key`,插件读不到真实配置 |
| chatgpt | ⚠️ `HttpLoggingInterceptor` 为 `HEADERS` 级且以 INFO 输出,**`Authorization: Bearer <key>` 会进日志**。mqs 只用枚举,客户端按请求参数自建 |
| rabbitmq | 开关是 `spring.rabbitmq.enabled`;桥接的 RabbitMQ 走 databridge 直连,不受它影响 |
| captcha | 字体两条线不同:开源版 JRE 逻辑字体,商业版内置 10 个 ttf |
| elasticsearch | 只有 POM |

## databases 要点

- ⚠️ `thinglinks.database.id-type` 属性类默认 `HU_TOOL`,但 bean 条件里 `DEFAULT` 带 `matchIfMissing=true`:**不配时实际是 `DEFAULT`**
  (UidGenerator + `worker_node` 表)。
- `LampMetaObjectHandler` 的 `createdBy` 取 `ContextUtil`,异步线程里为空。`@TenantLine` 控制单个 Mapper 是否加租户条件。
- `WriteInterceptor`(演示环境禁写)整个文件已注释掉。

## databridge SPI

`com.mqttsnet.basic.databridge`,官网只讲 `Sink`。另有入方向 `Source`(`start` 回调投递 / `stop`;内置 http、kafka、mqtt)和
`Serializer`(`name()` 匹配 `ConnectorConfig.getSerialization()`;json / string / binary / avro),同样由 `ConnectorRegistry` 自动收集。
`spi.SinkErrors.causeChain` 输出根因链(最多 8 层)。执行轨迹表按 `(trace_id, bridge_rule_id)` 唯一,防 MQ 重投。

---

> 📌 **最后核对**:2026-12-22,condition、statemachine 对照商业版开发分支;其余代码核对 2026-12-19。

# Groovy 引擎(groovy-engine-starter)

> 官网:[规则脚本开发](https://thinglinks.mqttsnet.com/develop/rule-script.md)。本篇只写官网没有的代码细节。

包 `com.mqttsnet.basic.groovy`。开关 `thinglinks.groovy.engine.enable=true`(默认 `false`);`polling-cycle`(默认 300 秒)/
`initial-delay`(默认 0)控制 `AutoRefreshScriptExecutor` 定时刷新脚本。

⚠️ **两条线的脚本检查不同**:商业版 util 1.0.9 是类型白名单,绑定里没有 Spring 容器;开源版 util 1.5.0 的规则以源码 `GroovyCompiler` 为准。
脚本只做数据转换,不要依赖 `applicationContext`。回答「能不能用某个类」前,先看那份代码里有没有 `ScriptSecurityCustomizer.java`。

## 执行与绑定

- 入口 `executor.EngineExecutor#execute(ScriptQuery|ScriptEntry, ExecuteParams)`,默认实现 `DefaultEngineExecutor`。带 `groovyMethodName` 的重载走
  `script.invokeMethod(name, executeParams)`。所有异常(含超时)收成 `EngineExecutorResult.failed(ex)`,不向外抛。
- 超时默认 5000ms(`DEFAULT_TIMEOUT_MILLIS`),只能改构造参数,**没有配置项**。
- `ExecuteParams extends HashMap`,键值逐条 `Binding.setProperty`,脚本直接用变量名。cloud 侧由 `ScriptBindingAssembler` 装配,新增变量就是加 key。
  商业版没有 `applicationContext`,脚本要的服务数据由调用方先算好放进去。
- 绑定值是 Map(含 fastjson2 `JSONObject`)时,名为 `properties` 的键用 `x.get("properties")` 取(Groovy 5.0.6 的 `x.properties` 是对象属性表)。
- 编译:每次 `new GroovyClassLoader`;缓存是 Caffeine Bean `thinglinksGroovyScriptEngineCache`(`cacheExpireAfterWrite` 默认 600 分钟、
  `cacheMaximumSize` 默认 500),按 `ScriptEntry.uniqueKey` 存,`fingerprint` 判断变更。
- `ScriptLoader` 由使用方提供(cloud 是 rule-biz 的 `RedisScriptLoader`)。装配类 `ThinglinksGroovyEngineCoreAutoConfiguration` → `CoreAutoConfiguration`。
- 结果状态:`SUCCESS(200)` / `FAILED(500)` / `PARAM_ERROR(3003)` / `NO_SCRIPT(4004)`。

## 安全检查

拒绝都在**编译期**,抛 `SecurityException`,消息以 `脚本安全校验未通过` 开头;经懒加载执行时表现为 `FAILED`。

两条线共有:源码预扫描(`GroovyCompiler.FORBIDDEN_SOURCE`)拒绝 `@ASTTest`、`@Grab*`、`groovy.grape`;超时靠
`guard.TimeoutCustomizer` 在循环体和脚本类方法体开头插入 `ScriptTimeoutGuard.check()`(不是 `@TimedInterrupt`),
阻塞 I/O、GDK 迭代方法内部不保证打得断。

### 商业版:`ScriptSecurityCustomizer`

- **类型**:导入、类字面量、静态调用、构造、强转与 `as`、各种声明类型、父类与接口、注解成员,清单外一律拒绝。基本类型和脚本自己的类放行。
- **方法名** `BLOCKED_METHODS`(进程、类加载、反射、元编程、网络、反序列化、Spring 容器);**不看接收者**,业务对象上叫
  `execute()`、`invoke()`、`load()`、`lookup()`、`getProperty()`、`getClass()` 的方法同样被拒。动态方法名和危险方法指针一律拒绝。
- **属性** `BLOCKED_PROPERTIES`:`.class`、`.classLoader`、`.metaClass` 等,含 `obj['prop']` 写法。
- `System` 只放行 `currentTimeMillis`、`nanoTime`、`arraycopy`、`identityHashCode`、`lineSeparator`、`out`、`err`。
- **可用类型**以源码 `ALLOWED_TYPES` / `ALLOWED_PACKAGES` 为准(包匹配不含子包),常用项见官网表。官网表没提的:
  `java.net` 只放 `URI` / `URLEncoder` / `URLDecoder`,`java.io` 只放内存流,Hutool 是逐个类放行(`ObjectUtil`、`JSONUtil` 等不在内)。
- **补充配置** `thinglinks.groovy.engine.security.allowed-types`:类写全限定名(嵌套类用 `$`),整包写 `包名.*`。判定顺序是
  内置白名单 → 禁用清单(`BLOCKED_PACKAGES` / `BLOCKED_CLASSES` / `BLOCKED_SIMPLE_NAMES`)→ 配置补充,所以**禁用类型配了也放不开**
  (`java.lang.Runtime`、`java.net.URL`、`org.springframework.*` 整包、`SpringUtils` 等)。自定义 `DynamicCodeCompiler` bean 时这项配置不自动生效。
- 拒绝消息区分两种:带「确需使用请在 …allowed-types 中补充」的是清单外类型;**不带配置提示的是禁用项**,不要尝试用配置放开。
- 旧脚本常见失败:cloud DTO 等平台类不要 `import` 或声明,用 `def` / `Map` 接;`org.springframework.util.StringUtils` 等已不可用,
  换 `cn.hutool.core.util.StrUtil`、`org.apache.commons.lang3.StringUtils`、`java.util.Base64`。

### 开源版 1.5.0

没有类型白名单(官网也这样写),检查规则以源码为准,**脚本入口只对受信任的运维开放**。

两条线的检查都在同一个 JVM 内,不是强隔离沙箱;不可信脚本要放到受限进程或容器里。

脚本写法见 cloud [rule-script](../../thinglinks-cloud/references/iot/rule-script.md)。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19/20(商业版 `thinglinks-util-pro` `feature/2026.12-feature-syncCode`、开源版 `feature/202612_v1.5`、`08143070`),官网比对与合入状态 2026-12-22。

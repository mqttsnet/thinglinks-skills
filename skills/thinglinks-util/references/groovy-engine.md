# Groovy 引擎(groovy-engine-starter)

包 `com.mqttsnet.basic.groovy`。cloud 的规则脚本/转换就是用它跑。开关 `thinglinks.groovy.engine.enable=true`
(`GroovyEngineProperties`,前缀 `thinglinks.groovy.engine`,默认 `false`)。其余配置:`polling-cycle`(默认 300 秒)/
`initial-delay`(默认 0)是 `AutoRefreshScriptExecutor` 定时刷新脚本的周期,`cache-*` 见下文缓存,`security.allowed-types` 见安全边界。

> ⚠️ **两条线的安全实现目前不一样**:商业版 util 1.0.9(`thinglinks-util-pro`,2026-12-17 `a56504a` / `f398ee3` 起)是
> 「类型白名单 + 绑定不注入 Spring 容器」;开源版 util 1.5.0(monorepo `thinglinks-util/`,`feature/202612_v1.5`)还是旧的黑名单实现,
> 且仍注入 `applicationContext`。
>
> **待合入**:开源版 `fix/security-sync-from-pro` 分支的 `08143070 fix(groovy): 脚本编译期安全检查改为全限定名白名单` 已把商业版实现移植过去 ——
> `ScriptSecurityCustomizer`、`GroovyCompiler`、`CoreAutoConfiguration`、`GroovyEngineProperties`、`GroovyEngineConstants`、
> `DefaultEngineExecutor`、groovy-engine 的 `pom.xml` 和 `GroovyCompilerSecurityTest` 与商业版**逐字相同**(同时在 `changelogs/v1.5.0.md`
> 记为不兼容变更)。合入 `feature/202612_v1.5` 后两条线的脚本安全实现一致,下文「商业版 1.0.9」一节即适用于开源版 1.5.0。
> 回答「脚本为什么被拒 / 能不能用某个类」前先确认是哪条线、开源版是否已合入该分支(看 `ScriptSecurityCustomizer.java` 是否存在)。

## 执行入口 EngineExecutor(`executor`)

```java
EngineExecutorResult execute(ScriptQuery scriptQuery, ExecuteParams executeParams);
EngineExecutorResult execute(ScriptEntry scriptEntry, ExecuteParams executeParams);
EngineExecutorResult execute(String groovyMethodName, ScriptQuery scriptQuery, ExecuteParams executeParams);
EngineExecutorResult execute(String groovyMethodName, ScriptEntry scriptEntry, ExecuteParams executeParams);
```
默认实现 `DefaultEngineExecutor`。每次执行前后成对调用 `ScriptTimeoutGuard.start/clear` 设定本线程截止时间,
默认 5000ms(`DEFAULT_TIMEOUT_MILLIS`,构造参数可改,没有配置项;`CoreAutoConfiguration` 用的是单参构造)。
带 `groovyMethodName` 的重载走 `script.invokeMethod(name, executeParams)`,`ExecuteParams` 整体作为**方法参数**传入,同时也在 Binding 里。
所有异常(含超时)都被收成 `EngineExecutorResult.failed(ex)`,不会向调用方抛出。

## 变量绑定(关键)

`ExecuteParams extends HashMap<String,Object>`(+ `getValue(key)` 强转)。`DefaultEngineExecutor.buildBinding`
把 `ExecuteParams` 的**所有键值对**逐条 `Binding.setProperty` 注入 → **脚本里直接用变量名访问,无需前缀**。

- 商业版:**不再注入 `applicationContext`**。`GroovyEngineConstants.ContextConstants.APPLICATION_CONTEXT` 只为兼容引用方保留,
  脚本里 `binding.hasVariable('applicationContext')` 为 false。
- 开源版 1.5.0:仍额外注入 `applicationContext`(`ApplicationContextHelper.getContext()`);待合入 `fix/security-sync-from-pro` 后同商业版。

> 规则脚本的 `originBody`/`device`/`config`/`log` 等,都是 cloud 端 `ScriptBindingAssembler` 塞进 `ExecuteParams` 的条目;
> 新增绑定变量 = 往 ExecuteParams 加 key。脚本需要的服务数据由调用方算好放进去,不要指望在脚本里取 bean。
> 绑定值是 Map(含 fastjson2 `JSONObject`)时,名为 `properties` 的键要用 `x.get("properties")` 取:Groovy 5.0.6(两版当前版本)的 `x.properties` / `x['properties']` 返回的是对象自身的属性表。

## 编译 + 缓存

- `DynamicCodeCompiler` / `GroovyCompiler`:`GroovyClassLoader.parseClass()` 动态编译;**每次编译 new 一个 ClassLoader**(让旧 Class 可被 GC)。
- 脚本缓存 `ScriptRegistry` / `DefaultScriptRegistry`:Caffeine(Bean `thinglinksGroovyScriptEngineCache`,`cacheExpireAfterWrite` 默认 600 分钟、`cacheMaximumSize` 默认 500),按 `ScriptEntry.uniqueKey` 存;DCL 线程安全,未命中经 `ScriptLoader` 懒加载。
- `ScriptEntry{ scriptContext, fingerprint(内容指纹,变更检测), uniqueKey, lastModifiedTime, clazz }`;`ScriptQuery{ uniqueKey }`。

## 安全边界

拒绝都发生在**编译期**(`DynamicCodeCompiler.compile` → `parseClass`),命中即抛 `SecurityException`,
消息以 `脚本安全校验未通过` 开头;运行期不再二次检查。经 `execute(ScriptQuery…)` 懒加载时,
异常被 `DefaultEngineExecutor` 收成 `EngineExecutorResult.failed(ex)`(`FAILED`)。

两条线共有两层:

1. **源码预扫描**(`GroovyCompiler.FORBIDDEN_SOURCE`):拒绝 `@ASTTest`、`@Grab*`、`groovy.grape` —— 它们在 `parseClass()` 阶段就会执行,早于 AST 检查。
2. **超时检查点**(`guard.TimeoutCustomizer` + `ScriptTimeoutGuard`):在 `while` / `do-while` / `for` 循环体和脚本类方法体开头注入
   `ScriptTimeoutGuard.check()`,超时抛 `ScriptTimeoutException`。不是 `@TimedInterrupt`(Groovy 5 下 `ASTTransformationCustomizer`
   那套写法不可用)。检查点之外的耗时(阻塞 I/O、GDK 迭代方法内部)不保证能打断。

### 商业版 1.0.9:`ScriptSecurityCustomizer`(类型白名单)

`CANONICALIZATION` 阶段(类型已解析为全限定名)遍历全部 AST,三类入口:

| 入口 | 规则 |
| --- | --- |
| 类型 | 导入/静态导入、类字面量、静态调用、构造、强转与 `as`、变量/字段/参数/返回/catch 类型、数组元素、脚本内类的父类与接口、注解成员 —— 必须在可用清单内,**清单外一律拒绝**。基本类型和脚本自己声明的类放行 |
| 方法名 | `BLOCKED_METHODS`:进程与 JVM(`execute`/`exec`/`exit`/`getenv`/`getProperty`…)、类加载、反射、元编程(`invokeMethod`/`evaluate`…)、资源与网络(`toURL`/`openConnection`…)、反序列化与 fastjson2 autoType、Spring 容器(`getBean`/`getEnvironment`/`publishEvent`…);动态方法名 `obj."$x"()` 和危险方法指针一律拒绝 |
| 属性 | `BLOCKED_PROPERTIES`:`.class`、`.classLoader`、`.metaClass`、`.theClass`、`.protectionDomain` 等,含 `obj['prop']` 下标写法和同名变量 |

`System` 另按成员白名单:只允许 `currentTimeMillis`、`nanoTime`、`arraycopy`、`identityHashCode`、`lineSeparator`、`out`、`err`。

**可用类型**(`ALLOWED_TYPES` 精确类 + `ALLOWED_PACKAGES` 整包;包匹配**不含子包**),完整清单以源码为准:

- 整包:`java.util`、`java.util.function` / `stream` / `regex`、`java.util.concurrent.atomic`、`java.math`、`java.text`、`java.time` 及其 `format` / `temporal` / `chrono`、`java.security.spec`、`javax.crypto.spec`、`groovy.json`、`org.apache.commons.codec.binary` / `digest`
- 个别类:`java.lang` 基础类型、包装类、常见异常与注解;`java.util.concurrent` 的并发集合与 `TimeUnit`;`java.util.zip` 的校验和与压缩流;`java.nio` 缓冲区与字符集;`java.io` 只放内存流(`ByteArray*`、`String*`、`Data*`、`Buffered*` 等);`java.net` 只放 `URI`、`URLEncoder`、`URLDecoder`;`MessageDigest` / `Signature` / `Cipher` / `Mac` 等摘要签名与加解密;Groovy 语言基础(`Closure`、`GString`、`Range`、`Tuple` 等);fastjson2 的 `JSON` / `JSONObject` / `JSONArray` / `JSONPath` / `TypeReference`;hutool 列出的字符串、数值、Hex、编码、日期、集合、摘要与加解密工具(`ObjectUtil`、`JSONUtil` 等不在内);commons-lang3 的 `StringUtils` / `ArrayUtils` / `NumberUtils` 等;平台类只放 `com.mqttsnet.basic.utils.SnowflakeIdUtil`

**禁用清单兜底**(`BLOCKED_PACKAGES` / `BLOCKED_CLASSES` / `BLOCKED_SIMPLE_NAMES`):文件、网络(含 `java.net.http`)、进程、线程与线程池、
反射与方法句柄、类加载、脚本引擎(含 `jdk.jshell`)、JNDI / JMX / JDBC、反序列化,classpath 上有同类能力的库
(hutool io/http/script 等、commons-io、netty、okhttp、Redis/Kafka/RocketMQ 客户端、`org.springframework.*` 整包),
以及静态持有容器的 `SpringUtils`、`ApplicationContextHelper`。

**运维补充**:`thinglinks.groovy.engine.security.allowed-types`(`GroovyEngineProperties.Security.allowedTypes`,
由 `CoreAutoConfiguration` 传给 `new GroovyCompiler(...)`)。类写全限定名(嵌套类用 `$`),整包写 `包名.*`(不含子包)。
判定顺序是 内置白名单 → 禁用清单 → 配置补充,所以**禁用清单里的类型配置了也放不开**(如 `java.lang.Runtime`、`java.nio.file.*`、`java.net.URL`)。
自定义 `DynamicCodeCompiler` bean 时这项配置不会自动生效。

拒绝时的消息:

- 清单外类型:`脚本安全校验未通过，禁止使用：<用途> <全限定名>（不在脚本可用类型清单内，确需使用请在 thinglinks.groovy.engine.security.allowed-types 中补充）`
- 禁用类型、方法、属性:同一前缀,**不带配置提示** —— 看到这种就别尝试用配置放开

### 开源版 1.5.0:旧实现(待合入分支会替换掉)

`GroovyCompiler` 内部的 `SecurityCustomizer`:按**简单类名**黑名单(`Runtime`、`ProcessBuilder`、`File`、`Class`、`Method`、`GroovyShell` 等)
拦构造、类字面量、静态调用;按方法名黑名单拦调用和方法指针;动态方法名拒绝。没有导入/强转/声明类型检查、没有属性检查、
没有 `System` 成员白名单,绑定里还有真实 `applicationContext`。黑名单之外的危险类型(如 `java.nio.channels.*`、`java.net.URL`、
`jdk.jshell.JShell`)和 `applicationContext.environment` 这类属性读取都拦不住 —— 商业版 `GroovyCompilerSecurityTest` 里的已公开绕过用例,
在这条线上没有对应防护。开源版的规则脚本入口必须只对受信任的运维开放。
`fix/security-sync-from-pro` 合入后这一节作废(提交说明引用 GHSA-9hvw-3p6q-28vx、GHSA-9vph-5ccx-qp9v)。

### 对规则脚本作者的影响(商业版;开源版合入待合入分支后同样适用)

- 不写类型名的动态写法照常:`def x = device?.name`、`Map`/`List` 字面量、闭包、`JsonSlurper`。**只要写出类型名**
  (`import`、`new`、`as`、带类型的声明、`Foo.bar()`)就要过白名单。cloud 的 DTO 等平台类不在清单里,脚本里别 `import` 或声明它们,用 `def` 或 `Map` 接。
- 以前在禁用包里单独放行的 `org.springframework.util.StringUtils` / `CollectionUtils` / `ObjectUtils` / `DigestUtils` / `Base64Utils` 已移除,
  而且 `org.springframework.*` 在禁用清单里,配置也放不开 —— 改用 `cn.hutool.core.util.StrUtil`、`org.apache.commons.lang3.StringUtils`、
  `org.apache.commons.codec.digest.DigestUtils`、`java.util.Base64`。
- 方法名黑名单只看名字不看接收者:业务对象上叫 `execute()`、`invoke()`、`load()`、`lookup()`、`getProperty()`、`getClass()` 的方法同样被拒。
- 写法与输出契约见 cloud [rule-script](../../thinglinks-cloud/references/iot/rule-script.md);那里列出的 `JSON`、`SnowflakeIdUtil`、`HexUtil`、
  commons-codec `DigestUtils`、`SimpleDateFormat` 都在白名单内。

### 定位

这仍不是运行时强隔离:编译期静态分析覆盖不了全部动态分发、阻塞 I/O 与资源耗尽;新 ClassLoader 只帮助类回收,不隔离应用 classpath。
只执行受控来源的脚本;不可信脚本必须放到受限进程或容器中。

## 结果 / 状态

`EngineExecutorResult{ ExecutionStatus executionStatus, Object context(脚本返回值), Throwable exception, String errorMessage }`(`success(ctx)` / `failed(throwable|msg)` 工厂)。

`ExecutionStatus`:`SUCCESS(200)` / `FAILED(500)` / `PARAM_ERROR(3003)` / `NO_SCRIPT(4004)`。

## 自动配置

`ThinglinksGroovyEngineCoreAutoConfiguration`(登记在 `AutoConfiguration.imports`;`@ConditionalOnExistingProperty` 要求 `enable=true`)→ import `CoreAutoConfiguration` 注册 `DynamicCodeCompiler`(商业版带 `allowed-types`)、Caffeine `Cache`、`ScriptRegistry`、`EngineExecutor`、`RefreshScriptHelper`;另注册 `AutoRefreshScriptExecutor`、`HotLoadingGroovyScriptAlarm`、`ApplicationContextHelper`(商业版绑定已不用它,但 bean 仍注册,且它在禁用清单里,脚本引用不到)。
`ScriptLoader` 由使用方提供,本模块不带实现(cloud 是 rule-biz 的 `RedisScriptLoader`)。

异常:`GroovyEngineException` / `LoadScriptException` / `RegisterScriptException`;超时 `guard.ScriptTimeoutException`。

> 规则脚本"用法"(注入变量、输出契约)见 cloud skill [rule-script](../../thinglinks-cloud/references/iot/rule-script.md);这里是引擎"实现"。

---

> 📌 **最后核对**:2026-12-19(`properties` 取值一条 2026-12-20 用 groovy 5.0.6 本地脚本验证),对照商业版 `thinglinks-util-pro`(`feature/2026.12-feature-syncCode`,含 `f398ee3`)、开源版 monorepo
> `thinglinks/thinglinks-util`(`feature/202612_v1.5`)与待合入分支 `fix/security-sync-from-pro`(`08143070`)。

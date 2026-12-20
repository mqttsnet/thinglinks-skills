# TDS 与脚本安全硬化

## TDengine SQL

TDengine DDL/标识符不能完全依赖 `#{}` 参数化。保留 `${}` 只限不可绑定的标识符或类型 token,其它请求值一律用 `#{}`。

| 数据 | 做法 |
| --- | --- |
| 库/表/超表/列/tag 名 | `TdsSqlGuard` 白名单校验后再拼接 |
| `fieldValue`、时间、size 等值 | MyBatis `#{}` 绑定 |
| TDengine 类型 | 枚举值输出,不要接收任意字符串 |
| `DESCRIBE` / DDL | 先 guard 再渲染;避免让 Druid 看到 `DESCRIBE ? ?` |

Guard 要点(`TdsSqlGuard`,`thinglinks-tds-biz`):
- 标识符 `^[A-Za-z_][A-Za-z0-9_]{0,191}$`:只允许字母/数字/下划线,上限 192。系统生成的超表名
  (`common_{雪花id}_{雪花id}_xxx`)很长,不要用过短上限误杀。
- 降采样窗口只放行 `^[1-9][0-9]{0,4}[smhdw]$`;单次降采样查询最多 64 列。
- 扩展库引擎三选一 TDengine / ClickHouse / IoTDB(`TdsEngineType`,按 `thinglinks.database.extend.engine` 或 JDBC URL 判定);
  guard 在 `TdsServiceImpl` 入口执行,对三种引擎都生效,新增 mapper 方法时也要经过它。
- service 层校验不够时,mapper/拦截器层也要兜底。
- Druid `merge-sql` 遇 TDengine 占位符噪音大时可关闭,不等于关闭慢 SQL 统计。

## 失败原因不能原样外抛

时序查询失败时,MyBatis 的装饰与**整条 SQL** 会跟着异常一路回到调用方 —— 既泄露 SQL 结构,
上层拿到的又是一段没有下一步的报错。

`TdsErrors.describe(...)` 是统一收口:取最深一层 cause,按 `Cause:` / `###` / `sql:`
三个固定标记截断,截到 200 字符,保留 TDengine 错误码供运维定位;完整堆栈仍进日志。

- **不要再套一层前缀**。时序侧的消息已写明哪一步失败、失败在哪张表,
  外面再包一句「查询失败:」只是把同一件事说两遍,而这句话是要原样转述给用户的
- 取不到可读消息时回退到异常类名,不要回空串
- 查询失败时用 `describe(error, tdsService, db, table)`:先核实表是否存在,不存在就直接说「表尚未创建或从未写入」
- `TdsInnerController` 的写入/DDL 端点统一走私有 `execute(...)`:`BizException` 原样回,其他异常 `R.fail(TdsErrors.describe(e))`;
  查询类端点在 `describe` 前各带一句动作前缀(「查询表结构失败: 」「时序降采样查询失败: 」等),调用方别再叠一层。
  `/inner` 也要收口 —— 调用方(发布编排、AI 工具)会把 `errorMsg` 落库再展示给人
- 这条对 MCP 链路尤其重要:工具报错会被模型原样转述给用户,SQL 片段就直接进对话了

## Groovy / SpEL / FreeMarker

脚本面要按执行引擎分别治理,不要把 rule 引擎、base glue、util 的 groovy-engine compiler 混成一个入口。

| 表达式面 | 现状 / 要求 |
| --- | --- |
| 消息通道脚本(base glue) | `thinglinks-base-biz` 的 `msg/glue/GlueFactory`(消息通道 `exec_mode=02`,见 `../system/platform-admin.md`):编译期全量 AST 遍历,按方法名 / 简单类名黑名单禁进程、反射、类加载、文件、`getBean`;编译前源码预扫拦 `@ASTTest`、`@Grab*`。**执行超时目前没有**:Groovy 5 下 `@TimedInterrupt` 注入失效,`SCRIPT_TIMEOUT_SECONDS` 只是保留常量,纯 CPU 死循环会占住线程。两版一致 |
| 规则脚本(util groovy-engine) | 编译在 util `thinglinks-groovy-engine-starter` 的 `GroovyCompiler`。商业版(util-pro `f398ee3`)改为 `ScriptSecurityCustomizer` **全限定名白名单**:类型必须在内置清单(`java.util`、`java.time`、`java.math`、`groovy.json` 等包与少数类)或 `thinglinks.groovy.engine.security.allowed-types` 补充项内,文件/网络/进程/反射/类加载等禁用类型配置了也放不开;`System` 只许 `currentTimeMillis`、`nanoTime`、`arraycopy`、`identityHashCode`、`lineSeparator`、`out`、`err`。开源版 1.5.0 仍是按简单类名的黑名单;待合入:开源版 `fix/security-sync-from-pro`(`08143070`)移植白名单 |
| 规则脚本(入口权限) | 保存/复制/编辑要求受信运营企业 + 脚本权限(`OperationsAccess.requireScriptPublisher`);在线调试 `POST /mqs/transform/debug`、`POST /rule/groovyScript/runDirectCompile` **默认关闭**,需 `THINGLINKS_SCRIPT_DEBUG_ENABLED=true`、受信运营企业且有权限码 `rule:groovy:ruleGroovyScript:mockDebug`(见 `../system/auth.md`);两者也在网关敏感路由里;MQS 的总线测试与 Kafka 手工发送接口已删除(mqs 只剩 `InboundTransformDebugController`) |
| SpEL | 用户可写的表达式只有规则桥接的载荷过滤 `PayloadFilterStrategy`,用 `SimpleEvaluationContext.forReadOnlyDataBinding()`;不要换成 `StandardEvaluationContext`(暴露 `T()` / 构造 / 静态调用)。util `SysLogAspect` 用 `StandardEvaluationContext` 求值的是 `@WebLog` 注解里开发者写的表达式,不接收用户输入 |
| FreeMarker | common 的 `FreeMarkerUtil`:`setNewBuiltinClassResolver(SAFER_RESOLVER)` + `setAPIBuiltinEnabled(false)`(禁 `?api`);新增模板入口沿用它,不要自建 `Configuration`。代码生成器 `TemplateUtils` 自建了一个未加固的 `Configuration`,但只加载 classpath 内置模板;要开放用户自定义模板前先补上同样两项 |

不要一刀切禁 `System`:官方规则脚本会用 `System.currentTimeMillis()`。应禁止危险方法/类型和 Spring 容器后门,保留普通时间取值 —— 商业版白名单正是这样处理的。
编译期检查无法覆盖运行期的全部动态分发,它是纵深防御的一层,必须配合上表的入口权限。

---

> 核对基线 2026-12-19:商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)与 `thinglinks-util-pro`(同分支)、开源版 monorepo `feature/202612_v1.5`(含 `thinglinks-util/`);
> 脚本权限收紧见提交 `42639e740`,inner 端点错误收口见 `d6f50b9f2`,商业版 Groovy 白名单见 util-pro `f398ee3`,开源版移植待合入 `fix/security-sync-from-pro`。

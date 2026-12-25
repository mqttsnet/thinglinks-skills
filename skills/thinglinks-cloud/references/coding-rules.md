# 开发硬性规范(改代码前必读)

> 官网:[分层与编码规范](https://thinglinks.mqttsnet.com/develop/backend/conventions.md)、[缓存](https://thinglinks.mqttsnet.com/develop/backend/cache.md)、[异步、锁与事务](https://thinglinks.mqttsnet.com/develop/backend/async-lock-transaction.md)、[数据库设计与变更](https://thinglinks.mqttsnet.com/develop/engineering/database-change.md)、[功能权限](https://thinglinks.mqttsnet.com/develop/platform/function-permission.md)。步骤和示例在官网,本篇只写要求、代码位置和两版差异。

**通用规则**对所有工程生效;**后端规则**对 cloud 与 util 的 Java 代码生效。
前端另按[前端开发规范](https://thinglinks.mqttsnet.com/develop/frontend/standards.md)和[默认 UI 规则](../../thinglinks-web/references/ui-design.md);BifroMQ 插件看 [plugin.md](bifromq/plugin.md),Edge 看它自己的技能。
已有代码里不符合的地方不作参考,改到那个文件时一起修正,不专门做大范围重构。

## 通用规则

### 配置:默认不加

- 新功能不加配置项、环境变量和开关。用户装好就能用,才算做完。
- 只有每个客户一定不同、平台又没法知道的内容才让用户填,例如服务器地址、账号、密钥。
- 能自动识别、能从已有配置推算的,由平台自己处理。反例:让用户填「网关前面有几层代理」。
- 时间、次数、保留天数、并发数、缓存时长,选一个合适的值写在代码里,不做成配置。
- 不为假想的场景加定制逻辑。反例:「只为这些企业运行」的企业 ID 名单。
- 和代码、框架默认值相同的配置,不写进模板。
- 缺一项配置不能让服务起不来,代码里要给默认值;密钥这类没法给默认值的除外。
- 确实必须加时,先说明理由,用户同意后再加。

### 方案:先做最简单通用的

- 先弄清用户要做什么,再决定怎么实现。代理、线程池、分区、签名这类底层细节不推给用户和运维。
- 动手前说清要改哪些模块、表结构、菜单按钮和数据权限;上行、下行这类高频链路还要评估并发、多实例和缓存。
- 用户说全部切换到新版本,就不保留旧版本的兼容代码和开关。
- 不加「观察模式」「过渡开关」这类中间状态,除非用户要求。
- 换掉旧实现时,同一次改动里删掉旧代码、旧配置和旧说明。

### 改动范围

- 没用的文件、没定稿的方案和审计记录不放进代码仓库。
- 新增的提示要有英文翻译。
- 删除公开的类、接口或配置之前,先查官网有没有教用户使用。
- 多人或多个 AI 会话同时开发时,改公共文件、发布服务、改数据库之前先互相通知。

### 验证与提交

- 先读现有代码再改。测试通过,并在开发环境实际用过,才算完成。
- 看命令真实的返回码和输出,不只看「任务已完成」。测试要看总数:一个用例都没跑时 Maven 也可能显示 `BUILD SUCCESS`。
- 没有验证的部分直接写明,不写成已完成。
- **不自动 commit**:改完先展示,等明确指令;「继续 / 完成」不等于授权。
- 提交信息用 `type(scope): 中文描述` 加正文,不加任何 AI 署名。移动或改名用 `git mv`。

## 后端规则

商业版改完跑 `TenantSchemaScriptTest`、`DataScopeTablesTest`、`PlatformOnlyCoverageTest`、`MessageCatalogCoverageTest`,专查漏改的达梦脚本、数据范围、平台接口和英文提示。

### 缓存与锁

- **所有 Redis 键都由构造类生成**,包括缓存、计数、锁、Stream 和频道。业务代码不拼键,不写死 `lc:` / `thinglinks:` 前缀,不重写 `getPrefix()`。
- 缓存键:表名常量加在 `CacheKeyTable`,模块名用 `CacheKeyModular`,业务字段返回 `SuperEntity.ID_FIELD`,构造类放 `thinglinks-common` 的 `common/cache/<模块>/`。照 `DeviceCacheKeyBuilder` 写。
- 锁键:放 `common/lock/<模块>/`,照 `LinkLockKeyBuilder` 写。它不带租户,业务值不是全局唯一时要把租户 ID 放进键里。
- 键名可以用下划线,以 `CacheKeyTable` 为准,不看 `CacheKeyBuilder` 的旧注释。
- 必须设过期时间。缓存默认库的数据时,`getTenant()` 返回 `null`。
- 改状态、启停、删除、按条件更新后,同时让相关缓存失效,并放在事务提交之后(商业版用 `AfterCommit.run`)。

### 数据库

- 新表带全公共字段,包括 `created_org_id`(商业版照 `Device` 写,由框架填,修改时不变);先确定建在默认库还是租户库。
- 逻辑删除表的唯一索引(商业版)末尾加虚拟列 `active_flag`,删除后才能用原标识重建:升级脚本调 `tl_active_unique`,实体不加字段,达梦不支持。
- **改表结构要同时改两处**,漏一处就会有一批租户报未知列:
  - 新租户建表脚本:`thinglinks-tenant-datasource-init` 的 `schema/mysql/thinglinks_base.sql`,达梦同步改 `schema/dm/`。
  - 升级脚本:商业版 `docs/db/mysql/<版本>/` 的 `default.sql`(默认库)或 `tenant.sql`(租户库),结构变更调脚本开头的 `tl_*` 过程(已有的会跳过);旧数据也在脚本里修复,代码不兼容旧格式。开源版 `docs/db/mysql/{default,tenant}/migration/`,结构和数据各一份,并追加到同级 `baseline/`。
- 升级脚本要能重复执行。同一版本里每个库尽量只有一份,不按功能拆;已发布版本的脚本不再改,用新脚本更正。
- 菜单、按钮、接口登记、字典、消息模板也写进升级脚本,不能只在开发环境手工录入。

### 多租户与异步

- `@DS` 只标在 `ServiceImpl`(任务入口这类直接被调度的 Bean 除外),不标在 `ManagerImpl`。
- 异步用 `ContextAwareExecutor`。商业版不写线程池名的 `@Async` 自动带上下文;开源版,或写了线程池名时,先复制 `ContextUtil.getLocalMap()` 传过去,`finally` 里 `ContextUtil.remove()`。
- 事务里不切数据源,不调外部接口。加锁放在事务外层。
- 数据范围见 [auth.md](system/auth.md#数据范围商业版-109)。商业版管理企业数据的 Controller 都加 `@DataScoped("表名")`,请求里引用别的表用 `@RequireScope`,表登记到 `DataScopeTables`。

### 接口与权限

- 服务间接口只放 `/inner/**`,用 Spring HTTP Interface 声明,不新增 `@FeignClient`。失败结果会原样给到第三方和大模型,商业版用 `InnerFailures.of(说明, e)` 返回,不拼 `e.getMessage()`。
- **新接口同步登记资源和权限码**,否则网关对所有人返回 403。不要为了能通而加进放行名单。商业版用 `scripts/check-api-registration.mjs` 检查,允许不登记的写进 `route-review.tsv`。
- 页面权限只绑查询接口;新增、修改、删除、启停、导出、下发各有自己的按钮权限。
- 继承 `SuperController` 会自带详情、新增、复制、修改、删除等接口:用不到的换成 `SuperReadController` / `SuperWriteController` / `SuperSimpleController`,用到的逐个确认权限和数据校验,不只检查自己写的方法。
- 先分清菜单属于开发运营系统、基础平台还是业务应用,优先复用已有页面。
- 管理全平台共用数据的 Controller 只给平台方用:商业版 1.0.9 在类上加 `@PlatformOnly`(继承来的接口一起生效,例外写 `except`);开源版 1.5.0 用 `OperationsAccess`。

### 编码

- 字段的 Javadoc 写成三行(`/**`、说明、`*/` 各占一行),不写成单行。
- 页面上让用户填的数值必须校验范围,写清范围和作用,并给推荐值。
- 报错说清原因和怎么处理。不吞异常;批量操作部分失败时,要让用户看到哪些失败。
- 没实现的字段和按钮不上线。
- 改接口的路径、参数或返回值时,同时改前端调用。状态、类型等选项来自字典,字典的 `i18n_json` 填全 `zh-CN`、`en-US`、`ja`;提示的英文写进 `thinglinks-common-config` 的 `i18n/message.en-US.json`。
- 界面和提示里不出现第三方组件名,例如写 MQTT,不写 BifroMQ。
- 密钥、口令在配置里只用占位符,接口不返回,日志不打印,修改时留空表示不变。完整清单见[安全基线](../../thinglinks-workspace/references/security-baseline.md)。
- 敏感字段(商业版):密码、密钥、连接信息用 `SecretTypeHandler`,要按值查的用户名、手机号用 `EncryptTypeHandler`;缓存对象加 `@EncryptedInJson`,入参加 `@PlainTextRequired`,随机密钥用 `SecureRandomUtil`。
- 代码生成器的产物要再补 `@DataScoped`、`created_org_id` 注解和公共模块里的缓存键,菜单 SQL 并进升级脚本。
- 注释只写长期有用的设计理由和约束,不写任务标记(v7 / P1)、验证过程、变更史和需求编号。「原先 X 导致 Y」改成「不能 X,否则 Y」。README 和注释不用 `§`(引用 RFC 章节除外)。

---

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-24。

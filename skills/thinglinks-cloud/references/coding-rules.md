# 后端硬性规范(改代码前必读)

> 官网:[分层与编码规范](https://thinglinks.mqttsnet.com/develop/backend/conventions.md)、[缓存](https://thinglinks.mqttsnet.com/develop/backend/cache.md)、[异步、锁与事务](https://thinglinks.mqttsnet.com/develop/backend/async-lock-transaction.md)、[数据库设计与变更](https://thinglinks.mqttsnet.com/develop/engineering/database-change.md)、[功能权限](https://thinglinks.mqttsnet.com/develop/platform/function-permission.md)。步骤和示例在官网,本篇只写要求、代码位置和两版差异。

适用于 cloud 与 util 的 Java 代码。已有代码里不符合的地方不作参考,改到那个文件时一起修正,不专门做大范围重构。
前端按[前端开发规范](https://thinglinks.mqttsnet.com/develop/frontend/standards.md);BifroMQ 插件和 Edge 各按自己的技能。

## 缓存与锁

- **所有 Redis 键都由构造类生成**,包括缓存、计数、锁、Stream 和频道。业务代码不拼键,不写死 `lc:` / `thinglinks:` 前缀,不重写 `getPrefix()`。
- 缓存键:表名常量加在 `CacheKeyTable`,模块名用 `CacheKeyModular`,构造类放 `thinglinks-common` 的 `common/cache/<模块>/`。照 `DeviceCacheKeyBuilder`、`EmployeeCacheKeyBuilder` 写。
- 锁键:放 `common/lock/<模块>/`,照 `LinkLockKeyBuilder` 写。它不带租户,业务值不是全局唯一时要把租户 ID 放进键里。
- 键名可以用下划线,和表名保持一致。`CacheKeyBuilder` 注释里「不要包含下划线」的说法不再适用,以 `CacheKeyTable` 为准。
- 必须设过期时间。缓存默认库的数据时,`getTenant()` 返回 `null`。
- 改状态、启停、删除、按条件更新后,同时让相关缓存失效,并放在事务提交之后。

## 数据库

- 新表带全公共字段,包括 `created_org_id`;先确定建在默认库还是租户库。
- **改表结构要同时改两处**,漏一处就会有一批租户报未知列:
  - 新租户建表脚本:`thinglinks-tenant-datasource-init` 的 `schema/mysql/thinglinks_base.sql`,达梦同步改 `schema/dm/`。
  - 升级脚本:商业版 `docs/db/mysql/<版本>/{default,tenant}-{schema,data}.sql`;开源版 `docs/db/mysql/{default,tenant}/migration/`,并追加到同级 `baseline/`。
- 升级脚本要能重复执行;已发布版本的脚本不再改,用新脚本更正。
- 菜单、按钮、接口登记、字典、消息模板也写进升级脚本。只在开发环境手工录入的,换个环境就没有。

## 多租户与异步

- `@DS` 只标在 `ServiceImpl`(任务入口这类直接被调度的 Bean 除外),不标在 `ManagerImpl`。
- 异步用 `ContextAwareExecutor`。必须用 `@Async` 时,先复制 `ContextUtil.getLocalMap()` 传过去,`finally` 里 `ContextUtil.remove()`。
- 事务里不切数据源,不调外部接口。加锁放在事务外层。
- 数据范围见 [multi-tenant.md](system/multi-tenant.md)。

## 接口与权限

- 服务间接口只放 `/inner/**`,用 Spring HTTP Interface 声明,不新增 `@FeignClient`。
- **新接口同步登记资源和权限码**,否则网关对所有人返回 403。不要为了能通而加进放行名单。
- 页面权限只绑查询接口;新增、修改、删除、启停、导出、下发各有自己的按钮权限。
- 继承 `SuperController` 会自带详情、新增、复制、修改、删除等接口:用不到的换成 `SuperReadController` / `SuperWriteController` / `SuperSimpleController`,用到的逐个确认权限和数据校验,不只检查自己写的方法。
- 先分清菜单属于开发运营系统、基础平台还是业务应用,优先复用已有页面。
- 管理全平台共用数据的 Controller 只给平台方用:商业版 1.0.9 在类上加 `@PlatformOnly`(继承来的接口一起生效,例外写 `except`);开源版 1.5.0 用 `OperationsAccess`。

## 编码

- 字段的 Javadoc 写成三行,不写成单行 `/** … */`:

  ```java
  /**
   * 设备标识
   */
  @Schema(description = "设备标识")
  private String deviceIdentification;
  ```

- 数值配置必须校验范围;页面上写清范围和作用,并给推荐值。
- 报错说清原因和怎么处理。不吞异常;批量操作部分失败时,要让用户看到哪些失败。
- 没实现的字段和按钮不上线。
- 改接口的路径、参数或返回值时,同时改前端调用。状态、类型等选项来自字典,字典的 `i18n_json` 填全 `zh-CN`、`en-US`、`ja`。
- 界面和提示里不出现第三方组件名,例如写 MQTT,不写 BifroMQ。
- 密钥、口令在配置里只用占位符,接口不返回,日志不打印。完整清单见[安全基线](../../thinglinks-workspace/references/security-baseline.md)。
- 注释只写长期有用的设计理由和约束,不写任务标记(v7 / P1)、验证过程、变更史和需求编号。「原先 X 导致 Y」改成「不能 X,否则 Y」。README 和注释不用 `§`(引用 RFC 章节除外)。

## 验证与提交

- 动手前说清要改哪些模块、表结构、菜单按钮和数据权限;上行、下行这类高频链路还要评估并发、多实例和缓存。
- **本地验证通过才算完成**,并说明哪些没验证。看测试总数,不只看 `BUILD SUCCESS`:一个用例都没跑时 Maven 也可能成功。
- **不自动 commit**:改完先展示,等明确指令;「继续 / 完成」不等于授权。没定稿的方案和无关文件不提交。
- 提交信息用 `type(scope): 中文描述` 加正文,不加任何 AI 署名。移动或改名用 `git mv`。

---

> 📌 **最后核对**:2026-12-24,商业版 `feature/2026.12-feature-syncCode`(`97e66b36c`)与开源版 `feature/202612_v1.5`(`fa656ad7`);官网比对 2026-12-24。

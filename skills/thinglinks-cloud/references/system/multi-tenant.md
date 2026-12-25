# 多租户代码细节(DATASOURCE_COLUMN)

> 官网:[多租户架构](https://thinglinks.mqttsnet.com/develop/platform/multi-tenancy.md)、[租户数据源管理](https://thinglinks.mqttsnet.com/develop/platform/tenant-datasource.md)、[数据权限](https://thinglinks.mqttsnet.com/develop/platform/data-permission.md)、[数据库设计与变更](https://thinglinks.mqttsnet.com/develop/engineering/database-change.md)。本篇只写官网没有的代码细节。

## 切库链路

请求头 → `HeaderThreadLocalInterceptor`(`thinglinks-sa-token-ext`)→ `ContextUtil` → `DsThreadProcessor`(`thinglinks-tenant-datasource-init`,匹配 `@DS("#thread.<前缀>")`)解析池名 `{prefix}_{tenantId}`。
`HeaderThreadLocalInterceptor` 用请求头建上下文,所以服务端口只在内网开放,外部请求一律经网关(商业版另有服务间签名,见 `../security/internal-api-governance.md`)。

- `InitDatabaseOnStarted` 在启动时(早于 Kafka 消费)为状态 `05` / `15` 的企业建连接池。之后新开的企业:
  - 商业版 1.0.9:切库时没有连接池就自动建(`TenantDataSourceRegistrar`,失败后 30 秒内直接报「企业数据库暂时不可用」),断库后每 5 秒重连;企业删除后由 `TenantDataSourceCleaner` 每 5 分钟检查一次并关掉连接池。
  - 开源版 1.5.0:逐服务调 `/{前缀}/ds/initDataSource?tenantId=`(`TenantDsController`)或重启。system-server 新建过企业后,**先重启再对其他企业点「连接数据源」**,否则会对那家企业重跑建表脚本、清空数据。
- 改 `DynamicDataSourceServiceImpl.addSystem`:`init`(建表脚本)和 `druid` 要用新对象,不能改到模板数据源上,原因同上。
- `initDatabasePrefix` 默认只有 `thinglinks_base`;`thinglinks_extend` 只在 tds-server 与 system-server 的配置里追加,所以**只有从 system 走的初始化才会建时序库**。
- 建库 DDL 的 mapper(`InitDatabaseMapper`、tds 的 `TDengineMapper` / `ClickHouseMapper` / `IoTDbMapper`)要保留 `@InterceptorIgnore(blockAttack="true", illegalSql="true", …)`,否则这些非标准 DDL 被 JSqlParser 解析失败,新租户建库失败。

## 列租户插件:默认不生效

`MybatisAutoConfiguration` 在 `DATASOURCE_COLUMN` 下装配 `LampTenantLineInnerInterceptor`(列 `created_org_id`,值 `ContextUtil.getCurrentCompanyId()`,不是 tenantId),
但它**只改写标了 `@TenantLine` 的 Mapper**(`TenantLineHelper.willTenantLine`)。现有业务只有 `BaseEmployeeTestMapper` 标了;别指望它帮你隔离单位数据,用数据权限。

## 租户建表脚本

- 新租户:`thinglinks-tenant-datasource-init/src/main/resources/{schema,data}/<方言>/thinglinks_base.sql`,只维护 **mysql 与 dm**,改表两份都要改(商业版有 `TenantSchemaScriptTest` 核对)。开源版里的 `oracle` / `sqlserver` 脚本缺表,不能用;商业版已删除。
- 已有环境升级脚本两版位置不同:商业版 `docs/db/mysql/<版本>/` 只有 `default.sql` 和 `tenant.sql`,开源版 `docs/db/mysql/{default,tenant}/{baseline,migration}/`。

## 数据权限

- 商业版 1.0.9 的规则和新增表、接口的做法见 [auth.md](auth.md#数据范围商业版-109)。
- 开源版 1.5.0 按请求头里的页面路径取配置,查不到(MCP、服务内部调用)就**不拼条件**,日志 WARN「页面未配置数据权限」。
- 走 Redis 缓存的读路径没有 SQL 可拼,过滤无效。

## 跨企业访问

只走运营入口:先过 `OperationsAccess`(见 `auth.md`),通过后再 `ContextUtil.setTenantBasePoolName(target)` 切库(例 `selectLogTenant`)。
不要拿请求参数里的 tenantId 直接 `setTenantId`(设备生成器要求参数 tenantId 等于当前登录企业)。

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

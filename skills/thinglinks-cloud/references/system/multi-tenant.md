# 多租户代码细节(DATASOURCE_COLUMN)

> 官网:[多租户架构](https://thinglinks.mqttsnet.com/develop/platform/multi-tenancy.md)、[租户数据源管理](https://thinglinks.mqttsnet.com/develop/platform/tenant-datasource.md)、[数据权限](https://thinglinks.mqttsnet.com/develop/platform/data-permission.md)、[数据库设计与变更](https://thinglinks.mqttsnet.com/develop/engineering/database-change.md)。本篇只写官网没有的代码细节。

## 切库链路

请求头 → `HeaderThreadLocalInterceptor`(`thinglinks-sa-token-ext`)→ `ContextUtil` → `DsThreadProcessor`(`thinglinks-tenant-datasource-init`,匹配 `@DS("#thread.<前缀>")`)解析池名 `{prefix}_{tenantId}`。
`HeaderThreadLocalInterceptor` 用请求头建上下文,所以服务端口只在内网开放,外部请求一律经网关(商业版另有服务间签名,见 `../security/internal-api-governance.md`)。

- `InitDatabaseOnStarted` 只在启动时(早于 Kafka 消费)为状态 `05` / `15` 的企业建连接池;运行中新开的企业要逐服务调 `/{前缀}/ds/initDataSource?tenantId=`(`TenantDsController`)或重启。
- `initDatabasePrefix` 默认只有 `thinglinks_base`;`thinglinks_extend` 只在 tds-server 与 system-server 的配置里追加,所以**只有从 system 走的初始化才会建时序库**。
- 建库 DDL 的 mapper(`InitDatabaseMapper`、tds 的 `TDengineMapper` / `ClickHouseMapper` / `IoTDbMapper`)要保留 `@InterceptorIgnore(blockAttack="true", illegalSql="true", …)`,否则这些非标准 DDL 被 JSqlParser 解析失败,新租户建库失败。

## 列租户插件:默认不生效

`MybatisAutoConfiguration` 在 `DATASOURCE_COLUMN` 下装配 `LampTenantLineInnerInterceptor`(列 `created_org_id`,值 `ContextUtil.getCurrentCompanyId()`,不是 tenantId),
但它**只改写标了 `@TenantLine` 的 Mapper**(`TenantLineHelper.willTenantLine`)。现有业务只有 `BaseEmployeeTestMapper` 标了;别指望它帮你隔离单位数据,用数据权限。

## 租户建表脚本

- 新租户:`thinglinks-tenant-datasource-init/src/main/resources/schema/<方言>/thinglinks_base.sql`。随版本维护的是 **mysql 与 dm**;`oracle` / `sqlserver` 缺 OTA、发布记录、视频等表。
- 已有环境升级脚本两版位置不同:商业版 `docs/db/mysql/<版本>/{default,tenant}-{schema,data}.sql`,开源版 `docs/db/mysql/{default,tenant}/{baseline,migration}/`。

## 数据权限的盲区

- `DataScopeInnerInterceptor` 查不到配置(MCP、服务内部调用)时**不拼条件,即放行**;需要时在 controller 里显式 `DataScopeHelper.startDataScope("<主表>")`。
- 走 Redis 缓存的读路径没有 SQL 可拼,数据权限无效。

## 跨企业访问

只走运营入口:先过 `OperationsAccess`(见 `auth.md`),通过后再 `ContextUtil.setTenantBasePoolName(target)` 切库(例 `selectLogTenant`)。
不要拿请求参数里的 tenantId 直接 `setTenantId`(设备生成器要求参数 tenantId 等于当前登录企业)。

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(两版),列租户插件与 `@TenantLine` 使用情况 2026-12-22 复核(商业版 cloud 与 util 开发分支);官网比对 2026-12-22。

# 多租户模型(DATASOURCE_COLUMN)

由一个属性决定:**`thinglinks.database.multiTenantType`** ∈ `{NONE, COLUMN, DATASOURCE, DATASOURCE_COLUMN}`
(类型 `com.mqttsnet.basic.database.properties.MultiTenantType`,在 thinglinks-util)。
两条线的 Nacos `database.yml` 当前都是 **`DATASOURCE_COLUMN`**(开源版 1.5.0 的公开部署也用多租户,Web 与 Cloud 配置一致),
即**两套机制同时生效**:

## 1. 动态数据源(每租户一库)

baomidou `dynamic-datasource`。请求头带租户 → `HeaderThreadLocalInterceptor`(`thinglinks-sa-token-ext`)塞进 `ContextUtil`(ThreadLocal)
→ SQL 前 `DsThreadProcessor`(`thinglinks-tenant-datasource-init`,匹配 `@DS("#thread.<前缀>")`)读 `ContextUtil` 解析池名 `"{prefix}_{tenantId}"`。

- **建库**:开通企业时由 `DataSourceService.createDatabase(tenantId)`(实现 `DynamicDataSourceServiceImpl`)按**当前进程**的
  `initDatabasePrefix` 逐个建库,基础库走 `InitDatabaseMapper.createDatabase` + `grant`,扩展库走原生 JDBC(建库选项按引擎取)。
  调用方是 system 的 `DatasourceColumnInitSystemStrategy`,开通链路见 `platform-admin.md`。
- **注册连接池**:`InitDatabaseOnStarted`(`SmartInitializingSingleton`,早于 Kafka 消费启动)只在启动时为状态 `05` 正常 / `15` 待初始化数据源
  的企业注册连接池;运行中新开的企业,各服务要调一次 `/{前缀}/ds/initDataSource?tenantId=`(`TenantDsController`)或重启才切得到。
- `initDatabasePrefix` 默认只有 `thinglinks_base`;扩展库 `thinglinks_extend`(时序)只有 tds-server(查询)和 system-server(建库)
  在各自配置里追加 —— 所以只有从 system 走的初始化才会建时序库。

> **建库 DDL 须放行拦截器**:`InitDatabaseMapper`(`thinglinks-tenant-datasource-init`)与 `thinglinks-tds-biz` 的 `TDengineMapper` / `ClickHouseMapper` / `IoTDbMapper` 都标 `@InterceptorIgnore(blockAttack="true", illegalSql="true", …)`。多方言建库/建超表 DDL(`CREATE DATABASE`/`CREATE USER`/`GRANT`/达梦·SQLServer 方言)映射成 `<update>/<delete>` 会被 `BlockAttackInnerInterceptor` 当 UPDATE/DELETE 用 JSqlParser 解析,而这些非标准 DDL 解析不了 → 不放行则新建租户建库失败。
>
> **租户库初始化 SQL** 在 `thinglinks-tenant-datasource-init/src/main/resources/schema/<方言>/thinglinks_base.sql`。
> 随版本维护的是 **mysql 与 dm**(含 `ota_upgrades.product_version_no`、`product_publish_record.{canary_result_json, retry_count, max_retry_count}`、视频表等;字段语义见 `../iot/product-version-publish.md` / `../iot/ota.md`);
> `oracle` / `sqlserver` 目录下的脚本不含 OTA、发布记录、视频等表,用之前先核对。
> 商业版开发分支的 mysql 脚本里视频表(媒体节点、录像等)还是旧结构,新开企业会拿到与 1.0.9 `tenant-schema.sql` 不一致的表;
> 待合入:`hotfix/2026.12-gateway-tenant-init`(`42e2c0826`)补齐,开源版 1.5.0 已与之一致。
> 已有环境的升级脚本另放:商业版 `docs/db/mysql/<版本>/{default,tenant}-{schema,data}.sql`,开源版 `docs/db/mysql/{default,tenant}/{baseline,migration}/`。

## 2. 列租户线(行内 tenant 列)

Mybatis-Plus 租户拦截器 `LampTenantLineInnerInterceptor`,在 `thinglinks-datasource-config` 的
`MybatisAutoConfiguration.getPaginationBeforeInnerInterceptor` 里**只在 `DATASOURCE_COLUMN` 时装配**:
列名取 `tenantIdColumn`(`database.yml` 里是 **`created_org_id`**),**值 = `ContextUtil.getCurrentCompanyId()`(组织/公司 id,非原始 tenantId)**,
`ignoreTable` / `ignoreTablePrefix` 排除。

> 合起来:租户头 → ThreadLocal;`DsThreadProcessor` 切库 + 每条非排除查询自动加 `created_org_id = currentCompanyId`。
> 其他模式在本仓不装列插件(核对 `MybatisAutoConfiguration`);`NONE` 两者全关。

## 3. 数据权限(行级,与租户正交)

`DataScopeInnerInterceptor`(`thinglinks-data-scope-sdk`,`thinglinks.database.isDataScope=true`)按「应用 + 前端页面路径」查数据范围配置,
再由各 `DataScopeProvider` 拼条件:

- 按机构(本单位 / 本部门 / 含下级)过滤 `created_org_id`;**员工查不到所属机构(没设主部门)时退回「只看本人」**
  (`DataScopeProvider.byOrg` → `self`,按 `created_by`)—— 返回空条件会等于放开全部数据,所以不允许。
- 查不到配置(如 MCP 路径、服务内部调用)就不拼条件。需要时在 controller 显式 `DataScopeHelper.startDataScope("<主表>")`,
  一次只对一张表生效(例:设备分组树 `DeviceGroupController#tree` 对 `device_group` 开启;MCP 见 `ai-mcp-service.md`)。
- 走 Redis 缓存的读路径没有 SQL 可拼,数据权限对它无效。

## 跨企业访问只能显式走运营入口

请求只能操作自己会话里的企业:网关会拒绝与会话不一致的 `TenantId`(见 `gateway.md`)。
确需跨企业的运维动作(看其他企业的接口日志、审核企业、改企业状态等)必须:

- 先过 `OperationsAccess`(受信运营企业 + 权限码,见 `auth.md`);要读写目标企业的租户库时,在校验通过后再
  `ContextUtil.setTenantBasePoolName(target)` 切库(例:`OperationsAccess.selectLogTenant`);
- 不要接受请求参数里的 tenantId 直接 `ContextUtil.setTenantId(...)` —— 例:设备生成器现在要求参数 tenantId 等于当前登录企业。

## 下游信任租户头的前提

`HeaderThreadLocalInterceptor` 不验 token,直接信任 `TenantId` 等头。商业版由服务端口的服务间签名兜底
(`InternalAuthFilter`),开源版 1.5.0 只能靠服务端口不对外暴露,详见 `../security/internal-api-governance.md`。

## Def* vs Base*(身份 vs 租户内投影)

- `DefUser`(thinglinks-**system**):**全局**登录身份。
- `BaseEmployee` / `BaseOrg`(thinglinks-**base**):该用户在**某租户内**的投影(员工/组织),经 `DefUserTenantRel` 关联
  (员工 id 就是 `def_user_tenant_rel` 主键,同一用户在不同企业有不同员工 id;会话版本也按它计)。
- `Def*` 表在默认库(`thinglinks_ds_c_defaults`,mapper 标 `@InterceptorIgnore(tenantLine = "true")`),`Base*` / `Extend*` 在租户库;
  两者的完整边界、例外(文件、登录日志)与企业开通链路见 `platform-admin.md`。

## ⚠️ 反幻觉

- 当前是 DATASOURCE_COLUMN —— **切库 + 列过滤都在**,别只考虑其一。
- 列租户值是 `created_org_id = currentCompanyId`(公司/组织 id),**不是** tenantId 本身。
- 数据权限查不到配置时是**放行**而不是拒绝;机构缺失时是「只看本人」而不是放开。
- 租户上下文/拦截器分布在 `thinglinks-util`(`com.mqttsnet.basic.*`)与本仓 `thinglinks-public`
  (`thinglinks-sa-token-ext`、`thinglinks-datasource-config`、`thinglinks-tenant-datasource-init`、`thinglinks-data-scope-sdk`);核对真实代码。

---

> 核对基线 2026-12-19:商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)与开源版 monorepo `feature/202612_v1.5`;
> 数据范围收紧见提交 `806ce9182`;租户建表脚本待合入项对照 `hotfix/2026.12-gateway-tenant-init`。

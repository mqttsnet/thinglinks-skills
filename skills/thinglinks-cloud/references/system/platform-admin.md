# 平台与企业管理(system 的 `Def*` / base 的 `Base*`)

| 服务 | 端口 | 网关前缀 | 管什么 |
| --- | --- | --- | --- |
| `thinglinks-system-server` | 18778 | `/system` | 平台级:企业、用户、应用/资源/接口登记、企业授权、数据源配置、平台字典/参数、消息模板与通道、登录日志、MCP 凭证 |
| `thinglinks-base-server` | 18764 | `/base`(WS `/wsMsg`) | 企业内:组织、岗位、员工、角色授权、企业字典/参数、操作日志、消息/通知、文件 |

**一条规则找对库**:`Def*` 表在默认库(数据源 `"0"`,`thinglinks_ds_c_defaults`),`Base*` / `Extend*` 表在租户库
`thinglinks_base_{tenantId}`。例外:文件 `com_file` 与附件 `com_appendix` 也在默认库(`FileServiceImpl` / `DefAppendixServiceImpl` 标 `@DS(DsConstant.DEFAULTS)`),
登录日志只有一张 `def_login_log`。默认库表的 mapper 要标 `@InterceptorIgnore(tenantLine = "true")`(system 的 mapper 全都标了),
否则会被拼上 `created_org_id` 条件(见 `multi-tenant.md`)。

`thinglinks-base-biz` 直接依赖 `thinglinks-system-biz`:base 进程里的员工绑定、字典导入、消息发送会**在进程内**读写 `Def*` 表,
不是调 system 服务。改 `Def*` service 时要想到 base-server 也在用它。

## 1. 边界速查

| 领域 | 平台级(system) | 企业级(base) | 关系 |
| --- | --- | --- | --- |
| 身份 | `DefUser`、`DefUserTenantRel` | `BaseEmployee`、`BaseOrg`、`BasePosition` | 员工 id = `def_user_tenant_rel.id` = `base_employee.id` |
| 权限 | `DefApplication` → `DefResource` → `DefResourceApi`;`DefTenantApplicationRel` / `DefTenantResourceRel` / `DefTenantApplicationRecord` | `BaseRole`、角色-资源、员工-角色、机构-角色 | 平台给企业开应用,企业给角色分资源 |
| 字典/参数 | `DefDict`、`DefParameter` | `BaseDict`、`BaseParameter` | 同 key 时企业值覆盖平台值 |
| 消息 | `DefMsgTemplate`、`DefInterface`(**消息通道**)、`DefInterfaceProperty` | `ExtendMsgTemplate`、`ExtendMsg`、`ExtendNotice`、`ExtendInterfaceLog` / `Logging` | 模板先查企业再查平台 |
| 日志 | `DefLoginLog` | `BaseOperationLog` | 见第 6 节 |
| 其他 | `DefClient`、`DefDatasourceConfig`、`DefArea`、`DefServer` | `File`、`Appendix` | |

> `DefInterface` 是**消息发送通道**(短信/邮件/钉钉等的实现类或脚本),不是 HTTP 接口。网关鉴权用的「接口」是 `def_resource_api`。
> `DefServer`(`GET /system/defServer`)只用 oshi 返回 system-server 这台机器的 CPU/内存/磁盘,不是服务注册表。

## 2. 企业开通到员工能登录

企业状态 `DefTenantStatusEnum`:`05` 正常、`10` 待初始化结构、`15` 待初始化数据源、`20` 已撤回、`25` 待审核、`30` 已拒绝、`35` 已同意。
另有启停开关 `state`(布尔),与审核状态 `status` 是两个字段。

**入口 A:用户自助申请**

1. 用户注册并登录(此时没有企业,会话租户为 `0`)。
2. `POST /system/anyone/defTenant` → `DefTenantServiceImpl.register`:只拷申请字段白名单,`status=25`、`registerType=REGISTER`、`code` 随机 8 位数字。
   申请人只能改、删、撤回自己的申请,且只在 `25/20/30` 状态下(`lockApplication`);撤回只能从 `25`。
3. 运营审核 `POST /system/defTenant/updateStatus`:`status=35` 或 `30`,要求 `tenant:tenant:tenant:toExamine`,只能从 `25` 改。
   同意时**落库的是 `15` 而不是 `35`**,并立即按系统数据源执行下面的「初始化」。

**入口 B:运营直接建企业**:`POST /system/defTenant`(`saveBefore`:`status=10`、`registerType=CREATE`)→
`POST /system/defTenant/initData`(`DefTenantInitVO`:`connectType` 为 `SYSTEM` 或 `CUSTOM`,后者要给 `baseDatasourceId`,可选 `extendDatasourceId`,取自 `/system/defDatasourceConfig`),
要求 `tenant:tenant:tenant:initData`,只能从 `10` 改成 `15`。

**初始化**(`DefTenantServiceImpl.initialize`):
- `InitSystemContext.initData`(独立事务 `REQUIRES_NEW`,建库 DDL 会隐式提交)按 `multiTenantType` 取策略 bean `DATASOURCE_COLUMN` → `DatasourceColumnInitSystemStrategy`;
- `SYSTEM`:`DataSourceService.createDatabase` 对**当前进程**的 `initDatabasePrefix` 逐个建库(基础库走 `InitDatabaseMapper.createDatabase` + `grant`;
  扩展库走原生 JDBC,建库选项按引擎取 `extendSqlParameters`)→ `addSystemDsAndData` 注册池 `{前缀}_{tenantId}` 并执行
  `schema/{方言}/thinglinks_base.sql` 与 `data/{方言}/thinglinks_base.sql`(内置角色 `TENANT_ADMIN`、`ORG_ADMIN`);
  `CUSTOM`:写 `def_tenant_datasource_config_rel` 后 `addCustomDsAndData`;
- `grantGeneralApplication`:开通 `is_general=true` 的应用及其资源(跳过 `ResourcePermissions.requiresExplicitEnterpriseGrant` 的资源);
- system-server 的配置里 `initDatabasePrefix` 是 `thinglinks_base` + `thinglinks_extend`,所以从 system 走才会建时序扩展库。

**各服务连上新库**:其他服务只在启动时加载租户连接池(`InitDatabaseOnStarted`,加载状态 `05` / `15` 的企业)。控制台「连接数据源」抽屉
(web `devOperation/tenant/defTenant/LinkDataSource.vue`)先 `GET /gateway/findOnlineServicePrefix`,再对每个在线服务调
`GET /{前缀}/ds/check?tenantId=` / `/{前缀}/ds/initDataSource?tenantId=`(`TenantDsController`),全部成功后
`updateStatus` 改为 `05`(要求 `tenant:tenant:tenant:initDataSource`,只能从 `15`/`35` 改)。漏连的服务在重启或补调 `initDataSource` 前切不到这个企业的库。

**绑定管理员**:`POST /base/baseEmployee/bindUser`(`isBind=true`,要求 `tenant:tenant:tenant:bindUser`)→ `BaseEmployeeBiz.bindUser`:
写 `def_user_tenant_rel`(`is_default=false`)→ `ContextUtil.setTenantBasePoolName(目标企业)` → 存同 id 的 `base_employee` 并绑 `TENANT_ADMIN`。
已是员工的用户改用 `/base/baseEmployee/bindTenantAdmin`;解绑要 `bindUser` 或 `view:unBind` 任一权限。

**员工登录**:`LoginIdentityServiceImpl.resolve` 按「员工关系启用 → 企业启用 → `is_default` → 企业创建时间」排序取第一个企业,
校验 `DefUser.state`、员工关系 `state`、企业 `state` 与 `expirationTime`(过期报「企业已过期」);**不看审核状态 `status`**。
之后管理员在企业内建单位/部门、员工:`POST /base/baseEmployee` 同时建 `DefUser` + 员工关系(`is_default=true`)+ `BaseEmployee`,
未填密码用 `thinglinks.system.defPwd`(`common.yml` 里是 `${THINGLINKS_DEFAULT_PASSWORD:}`,为空报「系统默认密码未配置」);
已有账号的人用 `/base/baseEmployee/invitationUser` 拉进当前企业。员工没挂主部门时数据范围退回「只看本人」(见 `multi-tenant.md`)。

**权限护栏**:`updateStatus`、`initData`、`bindUser`、`bindTenantAdmin`、`toExamineTenantAndBindUser` 既在网关敏感路由里(见 `gateway.md`),
controller 里又调 `OperationsAccess.require(...)`(受信运营企业,配置见 `auth.md`)。
`POST /defTenant/updateState`(企业启停)、`DELETE /defTenant`、`DELETE /defTenant/deleteAll`(会删库)和各服务的 `GET /ds/remove`(删该服务看到的租户库)
**只靠接口登记的权限码**,分配这些资源要格外小心。

> `POST /base/baseEmployee/toExamineTenantAndBindUser`(审核通过并把申请人设为管理员)控制台没有调用。它在 **base-server 进程**里执行初始化,
> 按 base-server 的 `initDatabasePrefix`(默认只有 `thinglinks_base`)建库,**不会建时序扩展库**;要用它先核对。

## 3. 应用、资源、接口与授权

- `DefApplication`(`appKey`/`appSecret`、`isGeneral`、`isVisible`、`type`)→ `DefResource`(`ResourceTypeEnum`:菜单 `20`、按钮 `40`、字段 `50`、数据 `60`;`code` 可用 `;` 写多个权限码)
  → `DefResourceApi`(`request_method` + 带服务前缀的 `uri`、`spring_application_name`、`controller`、`is_input`)。
- 平台给企业授权:`POST /system/defTenantApplicationRel/grant` 按(企业, 应用)整组重写 `def_tenant_application_rel` 与 `def_tenant_resource_rel`,
  写授权记录 `DefTenantApplicationRecord`(授权/续期),并清企业应用与资源缓存;`/cancel` 记「取消」,`/renewal` 改到期时间与资源清单。
- 企业内授权:`/base/baseRole/roleResource`、`/roleEmployee`,`/base/baseOrg/orgRole`,`/base/baseEmployee/employeeRole`。
  租户管理员按本企业已开通且有效的应用资源自动持有,普通员工按角色,算法见 `auth.md`。
- 网关从 `def_resource_api` 加载「接口 → 权限码」表,未登记即 403;怎么登记、多久生效见 `gateway.md`,不在这里重复。
  数据类资源(`60`)是数据范围配置,见 `multi-tenant.md`。

## 4. 字典与参数

oauth 的 `DictServiceImpl` / `ParamServiceImpl` 合并两层:无租户上下文只查平台;有租户时先查企业,缺的 key 再查平台,**同 key 企业覆盖平台**。
`POST /base/baseDict/importDict` 把一条平台字典连同字典项复制成企业字典(之后两边各改各的)。
字典回显(`@Echo`)失败时返回空映射、前端显示原编码,不会让接口报错。

## 5. 消息、通知与「接口日志」

`POST /base/extendMsg/sendByTemplate`(服务间用 `/inner/extendMsg/sendByTemplate`)→ 存 `ExtendMsg` + 接收人 →
- 立即发送:事务提交后 `@Async` 的 `MsgSendListener` → `MsgBiz.execSend`;
- 定时发送(`sendTime` 至少晚于当前 5 分钟):`JobFacade.addTimingTask` 在调度中心给 `thinglinks-base-executor` 建一次性任务
  (`smsSendJobHandler`;站内信 `publish` 用 `publishMsgJobHandler`),**建任务失败整笔回滚**,调度中心不通时定时消息发不出(见 `job-scheduling.md`)。

`execSend`:模板先查企业 `ExtendMsgTemplate`,没有再查平台 `DefMsgTemplate` → 取模板的通道 `DefInterface` 与通道参数 `DefInterfaceProperty` →
`MsgContext.execSend`:`exec_mode=01` 按 `impl_class` 里的 bean 名取实现类(`msg/strategy/impl`:站内通知、网易/腾讯邮件、阿里/腾讯/百度短信与 `clSmsMsgStrategyImpl`、钉钉/飞书/企业微信机器人),
`02` 用 base 自带的沙箱 `GlueFactory` 编译脚本(治理见 `../security/tdengine-script-hardening.md`)。

- **`ExtendInterfaceLog` 是「消息通道执行日志」**:每个通道一行成功/失败计数,每次发送一条 `ExtendInterfaceLogging`(参数、结果、错误)。
  它不是 HTTP 访问日志。跨企业查看/清理要 `OperationsAccess.selectLogTenant` 与 `tenant:ops:interface:log` 等权限码,通过后才切到目标企业库。
- 钉钉/飞书/企业微信走 util 的 `thinglinks-dinger-starter`(`INoticeProcessor`),webhook、密钥等写在通道属性或消息的 `configList` 里,**不在 Nacos**。
  `DingerAnyoneController`(`/anyone/dinger`)是空类,没有测试端点。
- 站内通知写 `extend_notice` 后经 `/wsMsg` 推给在线员工;多节点用 `thinglinks-websocket-ext` 的 Redis 注册表 + Stream(`WsMsgClusterConfig`)。

## 6. 操作日志与登录日志

- 操作日志:`@WebLog` → `SysLogListener` → `LogFacade` → oauth `POST /optLog` → 当前企业库 `base_operation_log`;**没有租户上下文的请求不落**。
  开关 `thinglinks.log.enabled` / `type`(`DB` 或 `LOGGER`,在 `common.yml`)。`user_name` 列不写值,按 `created_by` 查人。
- 登录日志只存 `def_login_log`:`/system/defLoginLog` 看全平台,`/base/baseLoginLog` 只看当前企业,`/base/anyone/baseLoginLog/anyOnePage` 只看本人。

## 7. 文件存储

配置在 Nacos `thinglinks-base-server.yml` 的 `thinglinks.file`(`FileServerProperties`,`@RefreshScope`):

| 键 | 说明 |
| --- | --- |
| `storageType` | `LOCAL` / `MIN_IO` / `ALI_OSS` / `HUAWEI_OSS` / `QINIU_OSS`;上传时可在 `FileUploadVO` 里单独指定 |
| `suffix` | 后缀白名单,逗号分隔、按 `endsWith` 匹配;为空直接报错。文件名含 `../`、`./` 拒绝 |
| `delFile` | 默认 `false`:删记录**不删**物理文件 |
| `publicBucket` | 名单内的桶返回直链,其余按各家 `expiry`(秒)签临时地址 |
| `local.*` | `storagePath`、`bucket`、`urlPrefix`、`innerUrlPrefix` |
| `ali` / `minIo` / `huawei` / `qiNiu` | endpoint、bucket、urlPrefix/domain;密钥走 `ALI_OSS_ACCESS_KEY_ID`、`MINIO_ACCESS_KEY`、`HUAWEI_ACCESS_KEY`、`QINIU_ACCESS_KEY` 等环境变量 |

- 每条 `com_file` 记着自己的 `storage_type`/`bucket`/`path`,取地址按记录里的类型走;**改 `storageType` 不迁移老文件**,老类型的配置要留着。
- LOCAL 落盘路径 `{storagePath}/{bucket}/{tenantId}/{bizType}/{日期}/{uuid}.{后缀}`,`url = urlPrefix + bucket + "/" + path`。
  下载 `GET /base/anyone/file/down?id=` 是 302 跳到该 url(LOCAL 附 `?filename=`),所以**必须有 nginx 把 `urlPrefix` 映射到 `storagePath`**;
  `local.pathPatterns` 没有任何代码装配静态映射。多副本 base 用 LOCAL 要共享同一块存储。
- 分片续传 `FileChunkController` 整个类被注释,当前**没有 `/chunk` 端点**(模块 README 仍写着,以代码为准)。

| 现状 | `storageType` 默认 | `local.storagePath` |
| --- | --- | --- |
| 商业版开发分支 | 模板 `ALI_OSS`(代码默认 `LOCAL`) | 模板写死开发机路径;代码默认也是开发机路径 |
| 开源版 1.5.0 | 模板 `ALI_OSS`(代码默认 `LOCAL`) | 模板 `${THINGLINKS_FILE_STORAGE_PATH:./data/files}`,代码默认 `./data/files` |

待合入:商业版 `hotfix/2026.12-deploy-templates`(`98ab5cb88`)把模板改为 `storageType: LOCAL`、`storagePath: ${THINGLINKS_FILE_STORAGE_PATH:./data/files}`,
对象存储示例改成 `replace-with-*` 占位值;`FileServerProperties` 的代码默认值未改。两版 compose 给所有服务挂了宿主机共享目录
`/data01/mqttsnet/thinglinks`,但都没有设 `THINGLINKS_FILE_STORAGE_PATH`;容器里用 LOCAL 时把它指到该目录下,否则文件落在容器内的 `./data/files`,重建即丢。

## 8. 客户端与数据源

- `DefClient`(`def_client`:`client_id`、`client_secret`、`state`):登录时校验请求头 `Authorization: Basic base64(clientId:secret)`,见 `auth.md`。
- `DefDatasourceConfig`:`CUSTOM` 企业的库连接(url/用户名/密码/驱动),`POST /system/defDatasourceConfig/testConnect` 测连通。

## 9. 排查

| 现象 | 先看 |
| --- | --- |
| 审核/初始化/绑定管理员 403「当前身份没有该平台运维操作的权限」 | 操作者企业是否在 `thinglinks.operations.trusted-tenant-ids` 内、是否持有对应权限码(`auth.md`) |
| 「企业状态已变更,请刷新后重试」 | 状态机不允许这次迁移(例如对 `15` 再点同意);按第 2 节的来源状态操作 |
| 新企业员工登录后某服务报找不到数据源 | 该服务是否在「连接数据源」里连过;`/{前缀}/ds/check?tenantId=` |
| 新企业没有时序数据 / 超表建不出 | 扩展库是否建了:初始化是否走 system,system 的 `initDatabasePrefix` 是否含 `thinglinks_extend` |
| 新企业的视频表结构比升级后的老企业旧(商业版) | 建表脚本未同步 1.0.9;待合入 `hotfix/2026.12-gateway-tenant-init`(`42e2c0826`)补齐,开源版已一致 |
| 绑定管理员后登录进的不是这个企业 | 登录按第 2 节顺序取第一个企业;用切换企业,或调整 `is_default` |
| 新建员工报「系统默认密码未配置」 | `THINGLINKS_DEFAULT_PASSWORD` |
| 消息一直不发 / 定时消息保存失败 | 通道 `DefInterface` 与模板是否启用;`extend_interface_logging.error_msg`;定时任务看调度中心与 base-executor |
| 上传报「文件后缀不支持」 / 下载 404 | `suffix` 白名单;LOCAL 的 nginx 映射与 `urlPrefix` |

## ⚠️ 反幻觉

- `Def*` 在默认库、`Base*` 在租户库;文件表与登录日志是例外。别按类名前缀以外的直觉找表。
- 「接口」有两种:`DefResourceApi`(网关鉴权)与 `DefInterface`(消息通道);`ExtendInterfaceLog` 是消息通道日志。
- 企业开通是四步:审核/初始化 → 各服务连池 → 改为正常 → 绑定管理员;少一步都可能登录后报错。
- 类名、状态码与权限码随版本演进,核对 `com.mqttsnet.thinglinks.system.*` / `base.*` 与 web `views/devOperation/tenant/**`。

---

> 核对基线 2026-12-19:商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)与开源版 monorepo `feature/202612_v1.5`;
> 控制台流程对照 `thinglinks-web-pro` 与 monorepo `thinglinks-web`(`LinkDataSource.vue` 两版一致)。
> 两版 system / base / tenant-datasource-init 代码一致,差异只在文件存储默认值与租户建表脚本(见第 7、9 节)。

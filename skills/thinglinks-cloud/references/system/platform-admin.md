# 平台与企业管理(system 的 `Def*` / base 的 `Base*`)

> 官网:[租户开通与生命周期](https://thinglinks.mqttsnet.com/develop/platform/tenant-lifecycle.md)、[数据库表参考](https://thinglinks.mqttsnet.com/develop/reference/database.md)、[消息中心](https://thinglinks.mqttsnet.com/develop/platform/message.md)、[文件服务](https://thinglinks.mqttsnet.com/develop/platform/file.md)。本篇只写官网没有的代码细节。

## 先记住的几件事

- `thinglinks-base-biz` 直接依赖 `thinglinks-system-biz`:员工绑定、字典导入、消息发送在 **base 进程内**读写 `Def*` 表,不调 system 服务。改 `Def*` service 要算上 base-server。
- `DefInterface` 是消息发送通道,不是 HTTP 接口(网关鉴权用的是 `def_resource_api`);`ExtendInterfaceLog` / `Logging` 是通道执行日志,不是访问日志。
- `DefServer`(`GET /system/defServer`)只是用 oshi 返回 system-server 本机 CPU / 内存 / 磁盘,不是服务注册表。
- 默认库 `com_file` / `com_appendix` 的服务要标 `@DS(DsConstant.DEFAULTS)`。

## 企业开通

状态 `DefTenantStatusEnum`,启停是另一个布尔字段 `state`。代码在 `system.service.tenant.impl.DefTenantServiceImpl`。

| 动作 | 接口 / 方法 | 权限码 | 来源状态 → 结果 |
| --- | --- | --- | --- |
| 自助申请 | `POST /system/anyone/defTenant`(`register`,只拷字段白名单) | 本人 | → `25`;撤回只能从 `25`,改删只能在 `25/20/30`(`lockApplication`) |
| 审核 | `POST /system/defTenant/updateStatus` | `tenant:tenant:tenant:toExamine` | `25` → `30`,或同意后直接按系统数据源初始化并落 `15`(不停在 `35`) |
| 运营直建后初始化 | `POST /system/defTenant/initData`(`connectType` `SYSTEM` / `CUSTOM` + `baseDatasourceId` / `extendDatasourceId`) | `tenant:tenant:tenant:initData` | `10` → `15` |
| 改为正常 | `updateStatus` `status=05` | `tenant:tenant:tenant:initDataSource` | `15` / `35` → `05` |
| 绑定管理员 | `POST /base/baseEmployee/bindUser`(`isBind=true`);已是员工用 `bindTenantAdmin` | `tenant:tenant:tenant:bindUser`(解绑另可用 `view:unBind`) | 写 `def_user_tenant_rel` + `base_employee` + `TENANT_ADMIN` |

- **审核通过不会自动绑定申请人**(官网写会自动设为管理员;代码里 `updateStatus` 只做初始化,控制台弹窗也提示手动绑定)。
- 初始化链路:`InitSystemContext.initData`(`REQUIRES_NEW`,DDL 会隐式提交)→ `DatasourceColumnInitSystemStrategy` → 建库、注册池、执行
  `schema/` 与 `data/` 下的 `thinglinks_base.sql` → `grantGeneralApplication`(跳过需显式授权的资源)。
- 「连接数据源」抽屉(`LinkDataSource.vue`)对每个在线服务调 `/{前缀}/ds/initDataSource`、`/ds/check`;漏掉的服务在重启前切不到这个库。
- `POST /base/baseEmployee/toExamineTenantAndBindUser` 能审核并绑定,但控制台没调用;它在 base 进程执行,base 的 `initDatabasePrefix` 默认没有 `thinglinks_extend`,**不建时序库**。
- 绑定得到的关系 `is_default=false`;登录按「员工启用 → 企业启用 → `is_default` → 企业创建时间」取第一个企业(`LoginIdentityServiceImpl.resolve`),不看审核状态。

**高风险操作**:`updateState`(启停)、`DELETE /defTenant`、`DELETE /defTenant/deleteAll`(连库删)、各服务 `GET /ds/remove` 由接口权限码控制,只授给平台运营角色。
默认脚本没有登记 `deleteAll`,并移除了租户侧对 `updateState` 的登记;自己登记或分配时要格外小心。

## 授权、字典、员工

- `defTenantApplicationRel/grant` 按(企业, 应用)整组重写两张关系表,写 `DefTenantApplicationRecord` 并清缓存;`/cancel`、`/renewal` 同在此 controller。
- 字典回显(`@Echo`)失败返回空映射,前端显示原编码,接口不报错。`POST /base/baseDict/importDict` 复制平台字典成企业字典。
- `POST /base/baseEmployee` 同时建 `DefUser`、关系(`is_default=true`)和员工;默认密码 `THINGLINKS_DEFAULT_PASSWORD` 为空报「系统默认密码未配置」。

## 消息与日志

- 链路:`sendByTemplate` → 存 `ExtendMsg` → 事务提交后 `@Async MsgSendListener` → `MsgBiz.execSend` → `MsgContext`。
  通道 `exec_mode=01` 按 `impl_class` bean 名取 `msg/strategy/impl`;`02` 用 base 的沙箱 `GlueFactory` 编译脚本(见 `../security/tdengine-script-hardening.md`)。
- 定时消息经 `JobFacade.addTimingTask` 建一次性任务(`smsSendJobHandler` / `publishMsgJobHandler`),**建任务失败整笔回滚**,调度中心不通就存不下来。
- 钉钉 / 飞书 / 企业微信走 util `thinglinks-dinger-starter`,webhook 与密钥写在通道属性里,不在 Nacos;`DingerAnyoneController` 是空类,没有测试端点。
- 站内信经 `/wsMsg` 推送,多节点靠 `WsMsgClusterConfig`(Redis 注册表 + Stream)。
- 跨企业看 / 清接口日志要过 `OperationsAccess.selectLogTenant` 和对应权限码。
- 操作日志链路 `@WebLog` → `SysLogListener` → oauth `/optLog`;`user_name` 列不写值,按 `created_by` 查人。
  登录日志:`/system/defLoginLog` 全平台,`/base/baseLoginLog` 当前企业,`/base/anyone/baseLoginLog/anyOnePage` 本人。

## 文件存储的坑

- `thinglinks.file.local.pathPatterns` 没有任何代码装配静态映射,LOCAL 必须靠 nginx;多副本 base 要共享存储。
- `FileChunkController` 整个类被注释,没有 `/chunk` 端点(模块 README 仍写着)。
- 默认存储:商业版 1.0.9 模板是 `LOCAL`,开源版 1.5.0 模板是 `ALI_OSS`。两版模板的 `local.storagePath` 都是 `${THINGLINKS_FILE_STORAGE_PATH:./data/files}`,compose 都没设这个变量:
  容器里用 LOCAL 要指到挂载目录 `/data01/mqttsnet/thinglinks` 下,否则重建即丢。

## 排查

| 现象 | 先看 |
| --- | --- |
| 「企业状态已变更,请刷新后重试」 | 来源状态不对,见上表 |
| 新企业某服务找不到数据源 | 该服务是否连过库;`/{前缀}/ds/check?tenantId=` |
| 新企业超表建不出 | 初始化是否走 system,扩展库是否建了 |
| 绑定管理员后登录进了别的企业 | 切换企业或调 `is_default` |

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(两版 system / base 代码一致),文件存储模板 2026-12-24 复核;官网比对 2026-12-22。

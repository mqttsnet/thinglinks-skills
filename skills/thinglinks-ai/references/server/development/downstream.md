# 下游契约

## 端点落在 MCP 专用 controller 上

新增取数走 `/inner/mcp/<域>`。现有四组:`/inner/mcp/device`、`/inner/mcp/product`、`/inner/mcp/rule`、`/inner/mcp/view`。

不要挂到 `/inner/deviceOpen` 这类既有 controller 上:那组带 `ByNorthbound` 后缀的端点是 openapi 的
北向接口,出参形状被外部集成方钉住,MCP 想加字段就得跟他们协调。
反过来 **MCP 专用端点不加 `ByNorthbound` 后缀**,那个后缀只留给 openapi 依赖的接口。

**现状并不全是这样。** 下面这些工具的端点返回的已经是 `*McpResultVO`、openapi 没在用,
但挂在既有的 `*Open*` / 业务 inner controller 上,方法名还带着 `ByNorthbound` —— 是早期遗留,
与上面的约定不一致:

| 工具 | 现在走的 Facade 方法 |
| --- | --- |
| `list_device_groups` | `DeviceOpenInnerFacade.listDeviceGroupsByNorthbound` |
| `get_product_version_distribution` | `ProductOpenInnerFacade.getProductVersionDistributionByNorthbound` |
| OTA 三个工具 | `OtaOpenInnerFacade.list*ByNorthbound` |
| `get_data_bridge_traces` | `RuleOpenInnerFacade.listBridgeTracesByNorthbound` |
| `list_org_tree` / `list_employees` | `BaseEmployeeFacade.list*ByNorthbound`(`/inner/baseEmployee/*`) |
| `get_my_notifications` | `MsgFacade.listNoticesByNorthbound`(`/inner/extendMsg/listNotices`) |

改它们的出参不影响 openapi,但**新端点别照抄这个命名**;顺手迁到 `/inner/mcp/<域>` 时
记得 cloud 的 HTTP Interface 与 boot-impl 两条路一起改。

## 产物命名

下游为 MCP 新增的产物统一命名 `XxxMcpResultVO` + `XxxMcpConverter`。

它们和控制台 VO 混在同一个包里,**名字必须自己会说话** —— 在那里加一个字段等于直接把数据发给模型,
而做这个改动的人多半不知道这个类被 MCP 用着。

## 数据范围:显式开,但默认不生效

`DataScopeHelper.startDataScope("<表名>")` 在 inner controller 里显式调用,**一次只对下一条 MyBatis 查询生效**,
跨两张表的查询要分别开。设备 / 产品 / 规则 / 大屏 / 操作日志 / OTA / 分组 / 桥接 / 权限反查的员工清单都已经开了;
组织树与成员清单、站内信没开。

**开了不等于收窄了。** 拦截器按请求头里的页面路径找数据范围配置,MCP 请求的路径恒为 `/ai/mcp`:

| 企业怎么配 | 实际效果 |
| --- | --- |
| 没有为 `/ai/mcp` 这个路径配数据范围(新部署默认如此,初始化脚本里没有这条资源) | 一个 where 都不拼,看到本企业全部数据;拦截器按路径打一次「页面未配置数据权限」的 warn |
| 资源管理里有一个 `path=/ai/mcp` 的启用菜单,其下挂了数据权限资源(`resource_type=60`) | 按配置收窄:员工角色分到的那条优先,否则取默认(`is_def`)、再按 `sort_value` 取最小的一条 |
| 配的是按单位 / 部门划分,而员工取不到所属机构 | 退回「只看本人创建的数据」(`created_by`),不再是放开全部 |

查找只按 `path` 匹配(`DataScopeMapper.findDefDataScopeByPath`,SQL 里不带 `applicationId`),所以网关剥掉 `ApplicationId` 不影响命中。
这条菜单在默认库 `def_resource` 里,是**平台级**配置;企业侧能做的是给角色分配其下的数据权限。

所以工具层的权限判定(见 `hard-rules.md` 第 3 条)仍然必须做,不能指望拦截器兜底。

**开不开看查的是谁的数据:**

| 端点返回什么 | 开不开 |
| --- | --- |
| 全企业哪些人有某权限、全企业谁改过什么 —— **别人的数据** | 开 |
| 按服务端注入的身份查本人 —— `findSelf` / `findSelfHistory` 这类 | 不开,数据范围对「看自己」不适用 |

**主表取「人/记录从哪张表出」,不是「按哪张表筛」。**权限反查的条件来自角色关系,
但人从员工表出,主表就取员工表(现在在 oauth 的 `PermissionHolderSupport` 里开,cloud 与 boot 两条路共用)。
选错表等于没开,而且不会报错。

**走缓存的链路上它无效**:没有 MyBatis 查询可供拼 where 条件。现状:

- 影子 —— `/inner/mcp/device/getDeviceShadowSnapshot` 在同一次调用里先做一次带数据范围的设备查询,
  不在范围内直接回空,再取影子(版本也钉在这次调用里,避免两跳之间被 OTA 切走)
- 时序 / 区间统计 / 横向对比 —— `DeviceTimeseriesServiceImpl` 从 `LinkCacheDataHelper` 解析设备,**不做范围校验**
  (inner 端点上的 `startDataScope("device")` 在缓存命中时没有 SQL 可拼,不能当成范围校验)。补救在 ai 侧:`TimeseriesTool`、`MetricStatsTool`
  取数前先调一次 `getDevice`(带范围);`DeviceComparisonTool` **没有这一跳**,对比清单里的设备不受范围约束 ——
  要补就照前两个工具逐台先查详情,或在下游改成先做一次带范围的设备查询
- 新加的读缓存端点照影子的做法:先做一次带范围的主表查询再取缓存

## 服务间签名(商业版)

商业版每个服务都挂了 `InternalAuthFilter`:没有有效 `X-Thinglinks-Internal-Auth` 签名的请求一律 403
「请通过网关访问」(`/actuator/**` 除外)。

- AI 服务调下游 `/inner/**` 走 HTTP Interface,目标分组名命中 `thinglinks.security.internal-auth.signed-services`
  (默认 `thinglinks-*-server`、`thinglinks-*-executor`)时**自动签名**,写下游接口不需要额外做什么
- 本地调试**直连下游服务端口**(curl 某个 `/inner/mcp/**`)会 403,这不是接口坏了;
  要么经网关、要么在本机把网关与相关服务的 `thinglinks.security.internal-auth.enabled` **一起**设为 `false` ——
  只关一端的话,签名方不签、校验方照验,还是 403
- 密钥 `THINGLINKS_INTERNAL_AUTH_SECRET`(≥32 字符)缺失或仍是示例占位值时服务拒绝启动;
  轮换走 `secondary-secret`(`THINGLINKS_INTERNAL_AUTH_SECONDARY_SECRET`):先让所有服务同时接受新旧两把,再互换、清空
- 签名带时间戳,网关与服务的时钟偏差超过 `max-clock-skew`(缺省 5 分钟)同样 403
- 开源版开发分支没有这一层,下游直接信任请求头;所以开源版尤其不能把服务端口暴露出去。
  **待合入**:`fix/security-sync-from-pro`(`1104b5ed`)起开源版同样带服务间签名,配置键与商业版一致

## Facade 依赖要 cloud-impl

biz 只需要接口,所以少了 `cloud-impl` **编译全过**,server 启动才炸。
抄一份 facade 装配测试守住,别靠编译。

## 字典字段要回显

不回显的话模型只拿到编码 `0` / `1`。controller 与 boot-impl 两条路径都要处理,
MCP 出参刻意不实现回显 VO 接口,采用就地替换。

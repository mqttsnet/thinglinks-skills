# 工具注册:instructions、annotations、description

模型选哪个工具,依据只有四样:`name` / `title` / `description` / `inputSchema`,
外加服务器级 `instructions`。这五处之外写的东西模型都看不见 —— 包括代码注释、README、需求文档。

## 服务器级 `instructions`

随 `InitializeResult` 下发,客户端注入系统提示。这是**唯一一处「用户什么都没说、模型就知道
该怎么用这套工具」的位置**:用户不会说「请调用 `get_my_permissions`」,只会问
「我为什么看不到这个菜单」。

**加工具必须同步更新这里。** 两个方向都会出事:

- 列出并不存在的工具 → 诱导模型去调,表现为一串找不到工具的报错
- 工具加了却不提 → 模型多半想不到用它,等于白加

这条约束由 `ToolCatalogTest` 守着;正文单独放在 `ToolInstructions` 里。

**`instructions` 由两个出口共用**:MCP 面随 `InitializeResult` 下发,控制台聊天台拼进
自己的系统提示。能力索引各写一份的话,加了工具只在一边生效,而两边的差异极难归因。

`instructions` 里只放**工具索引**(name → 一句话职责 + 该工具自己的硬警告)。
排查顺序、判据、措辞纪律不放这里,放 skill 按需加载 —— 全量塞进系统提示会挤占上下文,
而且其中大部分与当前这次提问无关。

**它按凭证作用域裁剪。** `initialize` 的返回经 `McpScopedTransport` 时,看不见的工具在索引里的条目
连同续行一起删掉(`ToolInstructions.forTools`)—— 只裁工具清单不裁说明的话,模型照说明去调、次次被拒。
所以条目格式是有测试守着的契约:每条以「- 工具名 」开头,续行缩进,其他行不得以「- 」开头。

**索引里的字段说明会过时,改工具描述时一并改这里。** `ToolCatalogTest` 只比对工具名,不比对内容 ——
条目里写的字段与口径漂了,测试照样绿。2026-12-19 开发分支上已知的漂移(两版相同):

| 位置 | 现在写的 | 实际 |
| --- | --- | --- |
| 索引 `who_has_permission` 条 | adminEmployees 是权限码为通配 `*` 的租户管理员;permissionExists 为 false 多半是写错 | `6597ad8be` 起管理员按企业**当前有效**授权持有权限,`permissionExists` 为 false 也可能是资源停用或应用未开通/到期;两批人还按 `base_employee` 数据范围过滤。工具描述已更新,索引没跟 |
| 索引开头的通用句 | truncated 为 true 时数量用 total | `list_devices`、`list_view_projects` 的总数在 `matched`,`total` 是返回条数 |
| `get_alarm_records` 描述与 `AlarmRecordsResultVO.Record.alarmIdentification` | 拿 alarmIdentification 接 list_rule_conditions | 那是告警配置(`rule_alarm`)的标识,条件工具收的是联动规则标识,也没有按告警筛的入参 |
| `get_alarm_records.handledStatus`、`list_employees.positionStatus`、`list_org_tree.type` 的入参说明 | 从返回的编码与名称配对里读取值 | 对应 VO 只回了 `*Desc`,没有编码字段(下游 `RuleAlarmRecordMcpResultVO` 有 `handledStatus`,ai 侧没映射) |
| `get_device_command_history` 描述 | respondedTime 为空说明设备一直没回应 | `respondedTime` 取命令记录的 `updatedTime`,插入时 `LampMetaObjectHandler.insertFill` 就填上了,实际不为空;与 `issuedTime` 相同才是没回 |
| `get_operation_audit`、`list_employees` 描述 | 按组织数据权限在这条链路上不生效 | 默认不生效;企业为 `/ai/mcp` 配了数据范围时操作审计会收窄(成员清单确实不开) |

运行时 skill(`orchestration/`、`workflows/`)已按「实际」一列写,修代码时这张表一起清掉。

## `annotations`

只读查询统一用 `McpToolAdapter.READ_ONLY_QUERY`:`readOnlyHint = true`、`openWorldHint = false`(取数限于本平台),
`destructiveHint` / `idempotentHint` 留空(规范只在非只读时才看它们)。客户端据此决定要不要在调用前征求用户确认;
不标的话,只读查询会和写操作一样弹确认,体验直接劣化。注解只是提示,不是安全边界。

`serverInfo` 名称取 `Constants.PROJECT_PREFIX`,版本取 `info.version`(Maven 过滤进来的 `@project.version@`);
能力只声明 `tools` 与 `resources`(`subscribe=false, listChanged=true`),**没有 prompts**。

## `description` 写「什么时候用」不写「这是什么」

写「返回设备详情」对选择没有帮助 —— 模型面对的是「这台设备为什么不上报」,不是「请返回设备详情」。
写成「诊断任何设备问题的第一步;判断在线状态、最后心跳、软硬件版本、是否为子设备」才有用。

同一族工具要在 `description` 里点明**彼此的分工**,否则模型只会挑名字最像的:

- 影子答「现在/那一刻是多少」,时序答「这段时间怎么变的」
- `get_my_permissions` 答「我能做什么」,`who_has_permission` 答「谁能做这件事」
- `get_my_recent_operations` 答「我改过什么」,`get_operation_audit` 答「谁改过什么」

## 作用域拒绝的措辞

作用域拦截时 `ToolCatalog` 回的是失败结果而不是协议错误,措辞固定三件事:
给**控制台上的名字**(`McpScope.LABELS`,用户在个人中心看到的就是它)并在括号里带码、
点明「这是凭证配置而不是账号权限问题」、给下一步(去个人中心勾上,**改完重连**刷新清单)。
说成「没有权限」或「查不到数据」都会把用户引向错误的下一步。

## 错误消息要带下一步

工具报错时模型会把错误原样转述给用户。「查询失败」是一条死路;
「单次最多对比 20 台设备,当前 25 台,请分批对比」模型能自己改参数重试。
凡是有上限的入参,都在校验消息里写清上限值与下一步怎么做。

`ToolInvoker` 按异常类型给错误加不同的框,运行时 skill 靠这几种措辞分流(见 `boundaries/unanswerable.md`):

| 异常 | 返回文本 | `outcome` |
| --- | --- | --- |
| `ArgumentException`(`ArgumentAssert` 抛的) | `参数有误：<消息>` | `bad_argument` |
| `BaseUncheckedException`,码为 `AI_TOOL_DOWNSTREAM_UNAVAILABLE`(130001001) | `<下游>暂时不可用，请稍后重试`,由 `ToolErrors.downstreamUnavailable(...)` 抛 | `unavailable` |
| 其余 `BaseUncheckedException` | 原样消息 | `business` |
| 其他异常 | `<工具名> 执行失败：<消息>。这不是参数问题,改参数重试没有意义…` | `failure` |
| 工具名不存在 | `没有名为 x 的工具,请从工具清单里重新选择` | —(不经 `ToolInvoker`) |

下游超时只用 `R.TIMEOUT_CODE` 判断后抛 `ToolErrors.downstreamUnavailable`;直接 `BizException.wrap("…不可用")`
会落进 `business`,下游卡死就被记成「模型该换个问法」。

## 无入参工具的 schema

所有「查询本人」类工具都不收参数。身份由凭证确定,**让模型指定查谁等于把越权查询的入口交出去**。
这类工具统一用空对象 schema,不留任何身份类入参。

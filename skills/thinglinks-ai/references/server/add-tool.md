# 加一个工具:规则与验证

> 官网:[MCP 服务与工具扩展](https://thinglinks.mqttsnet.com/develop/business/ai/mcp-tool.md)(七步流程、`ToolDefinition` 字段、返回约定、测试清单)。本篇是官网之外的硬规则、契约和单测照不到的地方。

## 硬规则(违反了编译通过、运行不报错、行为是错的)

1. **取数只走 `/inner/**`。** 没有合适的就在下游新增,不要将就复用对外接口。oauth 的 `OrgFacade` / `PositionFacade` / `DictFacade` 是回显用的(只有 `findByIds`),不能用来取数。
2. **返回值显式构造,用白名单。** 不透传实体或 VO。口令与盐、身份证、第三方 openId、应用密钥、统一社会信用代码、凭证表的 hash 与密文、连接串口令一律不得出现。联系方式只在「查本人」类工具原样返回,会读到他人的必须脱敏,裁剪尽量前移到下游 VO。
3. **能读到他人数据的工具自己判权。** 数据范围只在下游查询显式开启、且表已登记时才生效(开源版默认不生效),见 [downstream.md](downstream.md)。
4. **返回条数有上限,截断要显式带出。** 新工具用 `matched`(真实总数)+ `truncated`,并在 `@Schema` 写明含义。现有工具不统一:设备与大屏清单的总数在 `matched`,审计类的 `total` 是真实总数,其余多为返回条数。
5. **下游不可用、无权限、没有数据三种结果必须能区分。** 超时不得回退成空列表:用 `R.TIMEOUT_CODE` 判断后抛 `ToolErrors.downstreamUnavailable(...)`;直接 `BizException.wrap("…不可用")` 会被归成业务异常。
6. **可选入参每一层都要真的可选。** HTTP Interface 的 `@RequestParam` 默认必填,要写 `required = false`。
7. **只读。** 设备下发、脚本执行、时序库建表改表不得包装成工具。

## 模型只看得到五样东西

`name`、`title`、`description`、`inputSchema` 和服务器级 `instructions`。

- `description` 写「什么时候用」,并点明与同族工具的分工(影子答「现在是多少」,时序答「怎么变的」)。
- `ToolInstructions` 每条以「- 工具名 」开头,续行缩进,其他行不得以「- 」开头 —— `forTools` 按这个格式做作用域裁剪。`ToolCatalogTest` 只比对工具名,**不比对内容**,改工具描述时要一并改这里。
- 出错文案要带下一步:「单次最多 20 台,当前 25 台,请分批对比」,不要只写「查询失败」。作用域拒绝固定说三件事:控制台上的名字加码、是凭证配置不是账号权限、去个人中心勾上后重连。
- 注解统一用 `McpToolAdapter.READ_ONLY_QUERY`;查本人的工具不留任何身份入参。

已知漂移(运行时手册已按实际写):

| 位置 | 写的 | 实际 |
| --- | --- | --- |
| 索引 `who_has_permission` | 管理员 = 通配 `*` | 按企业当前有效授权判断;`permissionExists=false` 也可能是资源停用或应用到期 |
| `EmployeesResultVO`、`OperationAuditResultVO` 等类注释 | MCP 查不到数据范围配置,不拼条件 | 商业版 1.0.9 按表决定页面,会过滤,见 [downstream.md](downstream.md) |
| `get_data_bridge_traces` 的状态码 02 | 部分成功 | 商业版 1.0.9 是「已丢弃」,另有 04「重试中」 |
| 索引与审计工具描述 | 审计不受数据范围限制 | 商业版 1.0.9 会按数据范围过滤 |
| 开源版 1.5.0:总数字段、`alarmIdentification`、`*Desc` 编码、`respondedTime`、「条件没命中」 | 旧口径 | 商业版 1.0.9 已改正,同步时一起带过去 |

ID 字段:商业版由 `ToolIdentifiers` 统一输出成字符串,`ToolOutputSchema` 同步声明;入参里的 ID 也写成 `string`。

## outputSchema

由 `ToolOutputSchema.of(VO.class)` 反射生成,不手写:SDK 会**强制校验** `structuredContent`,对不上整次调用变成 error。生成时字段都允许 null、没有 `required`;唯独**根节点 `type` 必须是字面量 `"object"`**,否则严格的客户端会拒收整个 `tools/list`,服务端没有报错。

## 单测照不到的三处,必须真机验

经**网关**(`/ai/mcp`)用「全部能力」的凭证调;直连 18800 商业版返回 403,开源版拿不到身份和作用域。

1. 带可选入参的工具用空参数 `{}` 调一次。
2. 看返回的是 `structuredContent` 还是 error。
3. 挂真实客户端问一句自然语言,看模型会不会选中它。再用没勾该域的凭证确认它不在清单里。

## 新开能力域或作用域码

- 新的 `ToolGroup` 标 `@Component`,并加进 `ToolCatalogTest` 的分组清单,不加就没有测试覆盖。
- 作用域按**敏感度**选:只读调用者本人用 `platform:self`,会读到他人的单独成档。新码进 `McpScope` 的 `KNOWN` 与 `LABELS`,`McpScopeContractTest`(system-biz)守着与控制台同源。码存在用户凭证里,**不能改名、不能换含义**。
- 同步运行时手册 `orchestration/domains/<域>.md` 和 `boundaries/identity-injection.md`,跑一次 `scripts/check_tool_drift.py`。

## 构建

先装框架仓(商业版 `thinglinks-util-pro`,开源版 monorepo 里的 `thinglinks-util`)。`mvn -pl` 必须带 `-am`,漏了会报大批「找不到符号」,和 Lombok 失效一模一样。

---

> 📌 **最后核对**:代码 2026-12-19(两版开发分支),官网比对 2026-12-22。

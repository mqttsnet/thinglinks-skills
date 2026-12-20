---
name: thinglinks-ai
description: >
  Use whenever an agent is talking to the ThingLinks IoT platform through its MCP server
  (thinglinks-ai-server, tools like get_device, get_device_shadow, query_timeseries,
  get_metric_stats, compare_across_devices, list_rule_conditions, get_alarm_records,
  get_operation_audit, who_has_permission) — it decides which tool to pick, in what order,
  what the returned fields actually mean, and what must never be claimed. Load it for device
  diagnosis (设备离线 / 数据不更新 / 设备为什么没上报), alarm and threshold review
  (告警误报 / 阈值配错量纲 / 规则不触发), OTA and version questions (升级成功了吗 /
  设备都在什么版本), metric baselines and cross-device comparison, permission and audit
  lookups (我能不能 / 谁改的 / 谁有这个权限), and for building or extending the MCP server
  itself (加一个工具 / outputSchema / inner 接口 / 凭证接入 / 凭证作用域 McpScope /
  MCP SDK 2.x / 服务间签名 403). Also use it when a question looks answerable but is not —
  告警通知发没发、改成了什么值、哪个大屏在看某台设备 — or when a tool the user expects is
  missing from the tool list (credential scope, not account permission); those have documented
  answers here. Covers both the open-source edition (1.5.0+) and the commercial edition, which
  ship the same MCP service. Trigger on ThingLinks MCP, tl_mcp credentials, 设备诊断, 告警复核,
  物模型量纲, 数据范围, 作用域, even when the user does not name a tool.
---

# ThingLinks AI · MCP 使用与建设规范

> MCP 服务给能力,本 skill 给判断力。
> 服务侧只声明「这个工具是什么」;「怎么用这些工具得出结论」全部在这里。

`thinglinks-ai-server` 是 ThingLinks 的**只读**诊断入口,通过 MCP 暴露平台与物联网数据。
工具本身不会让回答变好:模型仍会挑错工具、跳过前置查询、把空值读成故障、承诺自己给不出的东西。
本 skill 就是补这三件事 —— **调度、边界、工作流**。

## 三条硬线(先看这个)

1. **只读。** 不下发命令、不执行脚本、不改配置。该给建议时给到可执行的程度,但落点永远是控制台
2. **身份由服务端注入。** 工具不接受租户/用户/员工参数,不能代表他人或跨企业查询
3. **不要说「已按你的数据范围过滤」。** 租户隔离成立;组织级数据范围默认不加在这条链路上
   (企业可以为 MCP 接入单独配置,你无从确认配没配)—— 默认查不到就是没有,
   说成「我看不到」会把用户引向完全错误的下一步

展开见 [boundaries](references/boundaries/read-only.md)。

**工具清单因凭证而异。** 每把凭证可以只勾部分能力(作用域),没勾的工具不会出现在清单里,
硬调会拿到一句作用域拒绝。用户要的能力不在手边时,说清是**这把凭证的作用域**没勾、
不是账号没权限,见 [identity-injection](references/boundaries/identity-injection.md)。

## 怎么用这份 skill

```
用户提问
  ↓ 归域          references/orchestration/routing.md
  ↓ 选工具        references/orchestration/domains/<域>.md
  ↓ 串联          references/orchestration/chaining.md
  ↓ 走流程        references/workflows/<场景>.md
  ↓ 判读          references/workflows/evidence-rules.md
  ↓ 过边界        references/boundaries/*.md
  ↓ 组织结论      references/workflows/answering-contract.md
```

不确定该走哪条:先读 [routing](references/orchestration/routing.md),它把用户的话归到域。

## 一次完整走查(设备离线)

用户:**「3 号线那台温控器离线了,帮我看看」**

| 步 | 动作 | 依据 |
| --- | --- | --- |
| 1 | 归域 → device;进 [device-offline](references/workflows/iot/device-offline.md) | [routing](references/orchestration/routing.md) |
| 2 | 没有设备标识。设备名不可搜,先 `list_device_groups` 拿分组,再 `list_devices` 收敛 | [chaining](references/orchestration/chaining.md) 入口表 |
| 3 | `get_device` 分清「离线」是哪一种:真断链 / 在线但没数据 / 查不到这台 | 工作流第一步 |
| 4 | 连接状态为离线(编码 2)→ 看最后心跳时间;节点类型是子设备就转去查所属网关那台 | 工作流断链分支 |
| 5 | 断线时间点与一次升级接近 → 转 [ota-not-applied](references/workflows/iot/ota-not-applied.md) | 工作流版本分支 |
| 6 | 组织结论 | [answering-contract](references/workflows/answering-contract.md) |

结论形态:「该设备 2026-03-05 14:22 后未再上线,它是网关 G-07 下的子设备,同网关另外 3 台同时离线,
指向网关侧而非这台设备。建议先确认 G-07 的链路。」

反例:「设备离线了,建议检查网络。」—— 没有时间、没有范围、没有下一步,用户拿不到任何可执行的东西。

## References Index

### 调度:选哪个工具、怎么串

| File | Content | When to read |
| --- | --- | --- |
| [orchestration/routing.md](references/orchestration/routing.md) | 用户在问什么 → 进哪个域;跨域时按证据链排序 | 每次开始,尤其问题含糊时 |
| [orchestration/chaining.md](references/orchestration/chaining.md) | 先标识后详情、告警标识≠规则标识、前置查询、窗口与条数缺省/上限、各工具 `total` 与 `matched` 的含义、按编码筛选 | 要连着调好几个工具时 |
| [orchestration/domains/identity.md](references/orchestration/domains/identity.md) | 我是谁 / 我能做什么 / 谁能做什么 / 到期信息 | 权限、账号、企业与应用问题 |
| [orchestration/domains/org.md](references/orchestration/domains/org.md) | 组织架构与成员;哪些名字搜得了 | 按部门找人、拿 employeeId |
| [orchestration/domains/audit.md](references/orchestration/domains/audit.md) | 谁改的 / 我改过什么 / 登录记录 / 站内信 | 事故复盘、安全自查 |
| [orchestration/domains/device.md](references/orchestration/domains/device.md) | 设备详情、清单、分组、物模型、影子、命令历史;影子与时序的分工 | 一切设备问题的起点 |
| [orchestration/domains/metric.md](references/orchestration/domains/metric.md) | 时序、统计、横向对比;为什么不能自己算均值 | 涉及数值、趋势、对比 |
| [orchestration/domains/rule.md](references/orchestration/domains/rule.md) | 规则条件、告警记录、执行统计、桥接;三个域的失败态不一样 | 告警与规则、数据没进库 |
| [orchestration/domains/ota.md](references/orchestration/domains/ota.md) | 升级任务、逐设备记录、升级包、版本分布 | 升级与版本切换 |
| [orchestration/domains/view.md](references/orchestration/domains/view.md) | 大屏清单与结构摘要 | 大屏没数据 |

### 边界:不能做、看不到、答不了

| File | Content | When to read |
| --- | --- | --- |
| [boundaries/read-only.md](references/boundaries/read-only.md) | 只读的具体含义;为什么不是「还没做」;只读不等于不给结论 | 用户要求改、发、升、跑 |
| [boundaries/identity-injection.md](references/boundaries/identity-injection.md) | 身份服务端注入;凭证作用域(能调哪些工具);凭证与设备凭据都不可读 | 用户要求代表他人或换企业查;要的工具不在清单里 |
| [boundaries/data-visibility.md](references/boundaries/data-visibility.md) | 租户隔离成立、组织级数据范围默认不加、企业可为 MCP 接入单独配置;措辞纪律 | 任何要描述「范围」的回答;控制台与这里看到的不一样 |
| [boundaries/unanswerable.md](references/boundaries/unanswerable.md) | 答不了什么 + 每条的标准回应形状 | 问题看着能答但数据接不上时 |

### 工作流:一类场景一条流程

| File | Content | When to read |
| --- | --- | --- |
| [workflows/answering-contract.md](references/workflows/answering-contract.md) | 结论带字段与取值、该下判断就下、数量用总数、建议要可执行 | 组织最终回答 |
| [workflows/evidence-rules.md](references/workflows/evidence-rules.md) | 空值语义、量纲、极值与均值、查无此人、权限两批、失败态差异、多源印证 | 读到返回值之后 |
| [workflows/iot/device-offline.md](references/workflows/iot/device-offline.md) | 「离线」的三种含义与各自的路径 | 说设备离线 |
| [workflows/iot/data-not-updating.md](references/workflows/iot/data-not-updating.md) | 在线但没数据:全空 / 部分空 / 最近才停 | 数据不刷新 |
| [workflows/iot/never-reported.md](references/workflows/iot/never-reported.md) | 报「时序表不存在」时的排查:与「这段没上报」的区别、影子对照、编码核对 | 查时序或统计报表不存在 |
| [workflows/iot/shadow-analysis.md](references/workflows/iot/shadow-analysis.md) | 影子/时序/统计按跨度怎么选;带时间段返回原始行、快照值不能描述整段;空值三种读法 | 要基于影子取值做判断或算区间统计 |
| [workflows/iot/baseline-profile.md](references/workflows/iot/baseline-profile.md) | 建立运行基线的顺序与四个要回答的问题 | 要一个判断异常的参照 |
| [workflows/iot/anomaly-cross-check.md](references/workflows/iot/anomaly-cross-check.md) | 五源交叉定性;典型组合与结论 | 看到可疑读数要定真伪 |
| [workflows/iot/fault-triage.md](references/workflows/iot/fault-triage.md) | 现象 → 按可能性排序的排查清单 | 用户只描述了现象 |
| [workflows/rule/threshold-audit.md](references/workflows/rule/threshold-audit.md) | 阈值 / 实际区间 / 物模型量程 三者并排判误报 | 告警量异常多 |
| [workflows/rule/rule-misfire.md](references/workflows/rule/rule-misfire.md) | 没触发 / 触发没告警 / 触发过频 三种分法 | 说规则没生效 |
| [workflows/rule/bridge-failure.md](references/workflows/rule/bridge-failure.md) | 桥接清单 → 单条追踪定位卡在哪一步;死信优先 | 数据没进目标库 |
| [workflows/iot/ota-not-applied.md](references/workflows/iot/ota-not-applied.md) | 任务成功数与设备版本分布对不上时怎么查;逐台四分法 | 升级没到位 |
| [workflows/iot/command-not-effective.md](references/workflows/iot/command-not-effective.md) | 命令有没有下发、设备回没回、当前在不在线 | 说命令没反应 |
| [workflows/platform/permission-denied.md](references/workflows/platform/permission-denied.md) | 权限码 → 组织归属 → 配置组合体检 | 看不到菜单 / 不能做某事 |
| [workflows/platform/login-and-access.md](references/workflows/platform/login-and-access.md) | 企业到期 / 应用到期 / 账号状态 三个方向的分法 | 登不上、多人同时不可用 |
| [workflows/platform/change-forensics.md](references/workflows/platform/change-forensics.md) | 谁改的:筛选方式、查无此人、答不了新值 | 事故复盘 |
| [workflows/view/dashboard-no-data.md](references/workflows/view/dashboard-no-data.md) | 未发布 / 没填地址 / 外部数据源 / 转到数据侧 | 大屏空白 |

### 建设:造与接这个服务

> 这一组只给开发 agent。面向客户的 AI 运行时**不加载**本组内容。
>
> **两个版本同一份 MCP 服务**:开源版自 1.5.0 起带 `thinglinks-ai`(monorepo 的 `thinglinks-cloud/thinglinks-ai`),
> 与商业版(1.0.9)源码一致,凭证、作用域、网关凭证过滤也一致。差异只在商业版多一层
> **服务间签名**(服务端口只认网关与内部服务签名的请求;开源版待合入 `fix/security-sync-from-pro` 后同样具备),
> 见 [server/architecture.md](references/server/architecture.md)。

| File | Content | When to read |
| --- | --- | --- |
| [server/architecture.md](references/server/architecture.md) | 两个版本同一份源码、模块与三层分工、作用域三处落点、请求链路(含商业版服务间签名)、可观测与审计现状、预留包 | 上手改这个服务 |
| [server/protocol/transport.md](references/server/protocol/transport.md) | 无状态传输的理由、端点三处同步、SDK 2.0.1 与两个 BOM、同步执行与入参校验开关、静态 Bearer 偏离 | 改协议或路径 |
| [server/protocol/tool-registration.md](references/server/protocol/tool-registration.md) | instructions 同步约束与按作用域裁剪、索引与描述的已知漂移、annotations、description 写法、错误分流措辞 | 注册或修改工具 |
| [server/protocol/resources.md](references/server/protocol/resources.md) | 资源原语:物模型资源的 URI 模板、与工具同源取数与同一作用域、读失败语义、加资源要同步什么 | 加/改 MCP 资源 |
| [server/protocol/output-schema.md](references/server/protocol/output-schema.md) | 反射生成、强制校验、宽松策略与根节点例外、单测照不到的盲区 | 出参形状相关问题 |
| [server/development/steps.md](references/server/development/steps.md) | 加一个工具的五步(含作用域码)与必做验证 | 加工具 |
| [server/development/hard-rules.md](references/server/development/hard-rules.md) | 八条会造成静默错误的硬规则 | 加工具前通读 |
| [server/development/downstream.md](references/server/development/downstream.md) | /inner/mcp 端点约定与现状、产物命名、数据范围何时真正生效、facade 依赖、服务间签名 | 要在下游加接口 |
| [server/client-integration.md](references/server/client-integration.md) | 接入三步、凭证作用域与可改项、连不上的排查顺序(401/403/503)、工具清单缓存 | 接客户端、排查连通性 |
| [server/build-test.md](references/server/build-test.md) | 先装框架仓(两个版本各自的仓)、`-am`、测试分层、本地验证必须过网关、单测照不到的三处 | 构建与测试 |

## Assets 与 scripts

- `assets/playbook-template.md` —— 新增工作流的骨架,照着填
- `scripts/check_tool_drift.py` —— 拉 `tools/list` 与 `orchestration/domains/*.md` 对账,
  列出「代码有目录没写」与「目录写了代码没有」。不传 `--url` 时只做静态检查。
  **用「全部能力」作用域的凭证、走网关地址**:作用域没勾的工具不会出现在 `tools/list` 里,会被误报成「已过时」
- `scripts/check_evals.py` —— 校验 `evals/evals.json` 的 id 连续、name 不重复、
  `covers` 指向真实篇目,并打印覆盖矩阵
- **仓库根** `scripts/pack-playbooks.mjs` —— 把运行时篇目打成一份可直接粘进 Nacos 的纯文本,
  供**托管侧**运行时按需取用(自建客户端直接装 skill,不需要这一步):

  ```bash
  node scripts/pack-playbooks.mjs                              # 只打 workflows,输出到 stdout
  node scripts/pack-playbooks.mjs --out playbooks.txt          # 同时写文件
  node scripts/pack-playbooks.mjs --include orchestration --include boundaries
  ```

  产物用 `=== origin: <commit> <时间> ===` 与 `=== path: <相对路径> ===` 分隔,
  上限 80KB(Nacos 单配置 100KB,留出余量)。**正文里不能出现这两个标记**,
  出现会把一篇劈成两半且后半没有 front matter,脚本会直接报错拦下。
  脚本不访问 Nacos、不需要任何凭据,推送由人在后台完成。

## 扩展约定

这份 skill 按「一个文件 = 一个会独立增长的单元」组织,新增走加文件而不是改大文件:

| 新增什么 | 放哪 | 还要做什么 |
| --- | --- | --- |
| 一个能力域 | `references/orchestration/domains/<域>.md` | 在 routing 表和本页索引各加一行 |
| 一个工具 | 写进它所属的域文件 | 同步服务侧 `SERVER_INSTRUCTIONS`;在 `boundaries/identity-injection.md` 的作用域表里归到它的码下;跑一次 drift 脚本 |
| 一个排查场景 | `references/workflows/<域>/<场景>.md` | front matter 写 `requires`;在本页索引加一行 |
| 一条边界 | 归到 boundaries 四篇之一 | 只有当它不属于任何一篇时才新建 |

入口类工具(取标识的清单查询)与单步自检工具不单独写工作流,它们在 `chaining.md` 的入口表里。

运行时目录(orchestration / boundaries / workflows)里**不出现类名、模块路径、SQL 与表名** ——
那些属于 `server/`。写着写着冒出类名,说明这段内容放错了地方。

## 相关 skill

- **[`thinglinks-cloud`](../thinglinks-cloud/)** —— 这些字段是怎么产生的:上行链路、物模型、影子、规则引擎、多租户
- **[`thinglinks-util`](../thinglinks-util/)** —— 框架底座:协议编解码、缓存、租户上下文
- **[`thinglinks-web`](../thinglinks-web/)** —— 控制台页面与调试面板
- **[`thinglinks-workspace`](../thinglinks-workspace/)** —— 哪个仓、哪条版本线、什么不能提交
- **[`thinglinks-edge`](../thinglinks-edge/references/edge-mcp.md)** —— Edge Manager 自带的只读 MCP(`/api/mcp`,`tle_` 令牌)
  是**另一套服务**,工具、令牌与范围都与本 skill 的 Cloud MCP 不通用;现场侧证据走它,云端注册、影子与历史走这里

分工准则:**「这个字段是怎么来的」去上面那几个,「拿到这个字段能得出什么结论」在这里。**

---

> 📌 **最后核对**:2026-12-19,36 个工具 + 1 个资源模板(无 prompts)、9 个作用域码;第二轮逐工具核对了入参、缺省值、上限与返回字段。
> 规则执行统计的口径与「新规则不触发」2026-12-20 按 rule 侧写日志的代码修正(`2faf2f0bb` / `824e1c78`),与 `get_rule_trigger_stats` 工具描述不一致时以手册为准。
> 对照商业版 `thinglinks-cloud-pro-datasource-column` 与 `thinglinks-web-pro`(`feature/2026.12-feature-syncCode`,1.0.9)、
> 开源版 monorepo `thinglinks`(`feature/202612_v1.5`,1.5.0 发布候选);两边 `thinglinks-ai` 源码逐文件一致。
> 下游对照了 link / rule / view 的 `*McpInnerController`、oauth 的 `StpInterfaceBiz` / `PermissionHolderSupport`、
> system 的 `DefMcpCredential*` 与网关 `McpCredentialFilter`;开源版待合入分支 `fix/security-sync-from-pro` 单独标注。
> 工具清单以运行中的 `tools/list` 为准(且随凭证作用域裁剪);字段语义随版本演进,
> 落地前核对当前源码 `com.mqttsnet.thinglinks.ai.*` 与真实调用返回。

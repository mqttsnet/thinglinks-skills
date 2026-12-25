---
name: thinglinks-ai
description: >
  Use when an agent talks to ThingLinks through its read-only MCP server (tools like get_device,
  get_device_shadow, query_timeseries, list_rule_conditions, get_alarm_records) or when building that
  server. Decides which tool to pick, in what order, what returned fields mean, and what must never be
  claimed. Load it for device diagnosis (设备离线/数据不更新/没上报), alarm and threshold review
  (告警误报/规则不触发), OTA and version questions (升级成功了吗/设备都在什么版本), metric baselines,
  permission and audit lookups (我能不能/谁改的/谁有权限), questions that look answerable but are not
  (通知发没发/改成了什么值), a tool missing from the list (凭证作用域), and for adding tools
  (加一个工具/outputSchema/McpScope/MCP 接入). Trigger on ThingLinks MCP, tl_mcp 凭证, 设备诊断, 告警复核,
  even when no tool is named. Open Source 1.5.0+ and Commercial share the same service.
---

# ThingLinks AI · MCP 使用与建设

> 服务侧只声明「这个工具是什么」;「怎么用这些工具得出结论」在这里。
> 用户问平台怎么操作、概念是什么,查官网:每页地址加 `.md` 就是 Markdown,目录在 <https://thinglinks.mqttsnet.com/llms.txt>。

## 三条硬线

1. **只读。** 不下发命令、不执行脚本、不改配置;建议给到可执行的程度,落点是控制台。
2. **身份由服务端注入。** 工具不接受租户、用户参数,不能代表他人或跨企业查询。
3. **不要说「已按你的数据范围过滤」。** 返回里没有这个标记。商业版 1.0.9 起会按员工的数据范围收窄,开源版 1.5.0 默认是整个企业,措辞见 [data-visibility](references/boundaries/data-visibility.md)。

工具清单随凭证的作用域变化:用户要的能力不在清单里,是**这把凭证没勾**,不是账号没权限。

## 用法

归域([routing](references/orchestration/routing.md))→ 选工具(域文件)→ 串联([chaining](references/orchestration/chaining.md))→ 走场景流程 → 判读([evidence-rules](references/workflows/evidence-rules.md))→ 过边界 → 按 [answering-contract](references/workflows/answering-contract.md) 组织结论。

结论要有时间、范围和下一步。合格:「该设备 14:22 后未再上线,同网关另外 3 台同时离线,指向网关侧,建议先确认网关 G-07 的链路。」不合格:「设备离线了,建议检查网络。」

## References Index

### 调度

| File | When to read |
| --- | --- |
| [routing](references/orchestration/routing.md) | 每次开始:用户的话归到哪个域 |
| [chaining](references/orchestration/chaining.md) | 连续调几个工具:标识从哪来、缺省窗口与上限、`total` 与 `matched` |
| [identity](references/orchestration/domains/identity.md) | 我是谁、谁能做什么、企业与应用到期 |
| [org](references/orchestration/domains/org.md) | 组织架构与成员 |
| [audit](references/orchestration/domains/audit.md) | 谁改的、登录记录、站内信 |
| [device](references/orchestration/domains/device.md) | 设备详情、清单、物模型、影子、命令历史 |
| [metric](references/orchestration/domains/metric.md) | 时序、统计、横向对比 |
| [rule](references/orchestration/domains/rule.md) | 规则条件、告警记录、执行统计、桥接 |
| [ota](references/orchestration/domains/ota.md) | 升级任务、逐台记录、版本分布 |
| [view](references/orchestration/domains/view.md) | 大屏清单与结构 |

### 边界

| File | When to read |
| --- | --- |
| [read-only](references/boundaries/read-only.md) | 用户要求改、发、升、跑 |
| [identity-injection](references/boundaries/identity-injection.md) | 要求代表他人或换企业查;要的工具不在清单里 |
| [data-visibility](references/boundaries/data-visibility.md) | 要描述「范围」;控制台和这里看到的不一样 |
| [unanswerable](references/boundaries/unanswerable.md) | 看着能答但数据接不上的问题 |

### 场景流程

| File | When to read |
| --- | --- |
| [answering-contract](references/workflows/answering-contract.md) | 组织最终回答 |
| [evidence-rules](references/workflows/evidence-rules.md) | 读到返回值之后:空值、量纲、极值、失败态 |
| [device-offline](references/workflows/iot/device-offline.md) | 说设备离线 |
| [data-not-updating](references/workflows/iot/data-not-updating.md) | 在线但没数据 |
| [never-reported](references/workflows/iot/never-reported.md) | 查时序报「表不存在」 |
| [shadow-analysis](references/workflows/iot/shadow-analysis.md) | 基于影子判断,或算区间统计 |
| [baseline-profile](references/workflows/iot/baseline-profile.md) | 需要一个判断异常的参照 |
| [anomaly-cross-check](references/workflows/iot/anomaly-cross-check.md) | 可疑读数要定真伪 |
| [fault-triage](references/workflows/iot/fault-triage.md) | 用户只描述了现象 |
| [command-not-effective](references/workflows/iot/command-not-effective.md) | 说命令没反应 |
| [ota-not-applied](references/workflows/iot/ota-not-applied.md) | 升级没到位 |
| [threshold-audit](references/workflows/rule/threshold-audit.md) | 告警量异常多 |
| [rule-misfire](references/workflows/rule/rule-misfire.md) | 说规则没生效 |
| [bridge-failure](references/workflows/rule/bridge-failure.md) | 数据没进目标库 |
| [permission-denied](references/workflows/platform/permission-denied.md) | 看不到菜单、不能做某事 |
| [login-and-access](references/workflows/platform/login-and-access.md) | 登不上、多人同时不可用 |
| [change-forensics](references/workflows/platform/change-forensics.md) | 事故复盘:谁改的 |
| [dashboard-no-data](references/workflows/view/dashboard-no-data.md) | 大屏空白 |

### 建设(只给开发用,面向客户的运行时不加载)

官网先读:[MCP 服务与工具扩展](https://thinglinks.mqttsnet.com/develop/business/ai/mcp-tool.md)、[平台 MCP 服务](https://thinglinks.mqttsnet.com/ai/mcp-server.md)。

| File | When to read |
| --- | --- |
| [architecture](references/server/architecture.md) | 改服务本身:链路、作用域三处落点、SDK、日志 |
| [add-tool](references/server/add-tool.md) | 加或改工具:硬规则、描述写法、出参校验、验证 |
| [downstream](references/server/downstream.md) | 在下游加接口:命名、数据范围何时生效 |
| [client-integration](references/server/client-integration.md) | 接客户端、连不上、查出来的数据不对 |

## 维护

- 新增走加文件:能力域放 `orchestration/domains/`,场景放 `workflows/<域>/`(front matter 写 `requires`,骨架见 `assets/playbook-template.md`),并在本页加一行。
- `orchestration`、`boundaries`、`workflows` 三个目录**不出现类名、模块路径、SQL 与表名**(CI 检查)。
- 加工具后跑 `scripts/check_tool_drift.py`(走网关、用全部能力的凭证);改用例后跑 `scripts/check_evals.py`;打包给托管运行时用仓库根的 `scripts/pack-playbooks.mjs`。

相关:字段怎么产生的看 [`thinglinks-cloud`](../thinglinks-cloud/SKILL.md);Edge 自带的 MCP 是另一套,看 [edge-mcp](../thinglinks-edge/references/edge-mcp.md)。

---

> 📌 **最后核对**:代码 2026-12-25(商业版 `32ff0c7c9`、开源版 `fa656ad7`;36 个工具、1 个资源模板、9 个作用域码),官网比对 2026-12-22。工具清单以运行中的 `tools/list` 为准。

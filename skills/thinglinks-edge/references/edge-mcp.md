# Edge 只读 MCP 与工具协作

Edge Manager 自带一个只读 MCP 端点，让 AI 助手查看现场：实例、设备、点位、历史、告警与自动诊断。它与 Cloud 的 ThingLinks MCP（`thinglinks-ai`）是两套服务：Edge MCP 给现场侧证据，Cloud MCP 给设备注册、物模型、影子和云端历史。两者都不能写设备、改流程、启停实例或下发命令。

## 连接与令牌

- 管理员（`agent:manage`，只有 admin 角色有）在“对接 → Agent 接入”签发令牌：名称（有效令牌间不重名，审计显示为 `agent:名称`）、读取范围（现场数据 `field:read`、实例健康 `health:read`、运维告警 `alerts:read`，至少一项）、可访问实例（至少一台）、每分钟请求上限（1–600，默认 60，超出 429 + `Retry-After`，计数只在内存）、有效期（30 天 / 90 天 / 1 年 / 不过期）。
- 令牌形如 `tle_<16 位十六进制 id>_<43 位 base64url>`，只在签发时显示一次（同时给出 Claude Code 命令和通用 JSON 配置），服务端只存摘要，丢了只能吊销重签。不要让用户把令牌贴进对话；由用户自己配置到客户端。
- 实际可见范围 = 签发时所选实例与范围 ∩ 签发人当前权限。签发人停用/删除令牌即失效（403）；实例删除后自动移出；吊销或过期返回 401 并记“Agent 令牌被拒”审计。“运维告警”是全站信息，签发人需系统管理权限。
- 端点 `EXTERNAL_URL` 源地址 + 挂载前缀 + `/api/mcp`（页面“连接方式”显示完整地址），Streamable HTTP，只接受 POST、返回 JSON，GET/DELETE 405，不建会话、不推流；请求头 `Authorization: Bearer <令牌>`，浏览器登录会话不能用。支持协议版本 `2026-07-28`（`server/discover`，无握手）与 `2025-11-25` / `2025-06-18` / `2025-03-26`（`initialize`）。客户端须能访问该地址（内网网关在同网络运行客户端或经 HTTPS 反代）；带不在允许列表的 `Origin` 返回 403。

## 工具

共 13 个只读工具和 1 个资源（`apps/manager/src/core/agent/mcp-tools.ts`）。客户端只会看到令牌范围允许的工具。

| 工具 | 范围 | 用途 |
| --- | --- | --- |
| `get_site_overview` | 任意 | 全局计数：实例、健康结论、设备在线/离线/未确认、点位质量、活动告警；不含点位值 |
| `list_instances` / `get_instance_health` | 任意 / 实例健康 | 实例运行状态、三层健康 |
| `diagnose` | 实例健康（Manager 级项目另需运维告警） | 离线规则库给根因、依据与处理步骤；不含日志原文 |
| `list_devices` / `list_points` | 现场数据 | 设备在线与最近上报；某设备点位当前值与质量 |
| `find_points` / `read_points` | 现场数据 | 跨设备按编码/名称/单位/质量查点（≤500）；批量读当前值（≤100） |
| `query_history` / `summarize_history` | 现场数据 | 单点历史（1–1000 条，默认 200）；区间概况（默认 24 小时：首末/极值/时间加权平均、各状态时长、无数据秒数） |
| `list_alerts` / `list_alarm_rules` | 运维告警 | 运维告警与点位告警；规则条件、状态、异常检测学习状态 |
| `get_point_baseline` | 现场数据 | 异常检测学到的每小时正常范围 |
| 资源 `thinglinks://site/topology` | 现场数据 | 实例 → 设备 → 服务 → 点位结构，最多 5000 点 |

提示词模板 3 个（`mcp-prompts.ts`），同样按范围列出：`site_briefing`（任意范围，现场简报）、`diagnose_device`（需现场数据，`instanceId`、`nodeId` 必填；有实例健康范围时先走 `diagnose`）、`review_alarms`（需运维告警，`instanceId` 可选）；都可带 `language`（`zh-CN` 默认 / `en-US`）。客户端可请求补全实例与设备编码；参数里的实例超出令牌范围返回参数错误并记“失败”审计。模板只是写好的排查步骤，不给工具之外的能力。

## 推荐顺序

1. 不知道问题在哪：`get_site_overview` → `diagnose`（可带 `instanceId`）。规则库命中就先按根因处理。
2. 一台设备：`list_devices` → `list_points`（看质量码与更新时间）→ `summarize_history` 看断档和“没有数据”的秒数 → 需要时 `query_history`。
3. 告警：`list_alerts` → `list_alarm_rules` → `get_point_baseline`，判断真实越限、阈值过紧还是数据缺失。
4. 上云问题：Edge 侧确认有新样本后，换 Cloud MCP 查影子/历史/状态，见 [云边对齐](cloud-integration.md)。

## 结论边界

- 读到的是 Edge 最近一次收到的值，工具不向设备发请求；不能据此说“设备当前就是这个值”。
- 历史只在值变化或隔一段时间（默认 300 秒）才存一条；`summarize_history` 每条样本最多信 1.5 倍间隔，超出记为“没有数据”，不用旧值填补。区间样本超过 20 万条时报参数错误，缩小时间范围。
- 不提供设备地址、实例凭据、日志原文和健康检查原始错误；需要这些时转控制台或诊断包。
- `diagnose` 没有结论不等于没有问题，“未能检查”的项目没参与判断。
- 每次调用写审计（来源“AI Agent（MCP）”，操作人 `agent:令牌名`），不记录读到的点位值。

依据（2026-12-19 核对 Edge `origin/main` 36de00f）：`docs/guides/{agent-mcp,audit-log}.md`、`apps/manager/src/core/agent/{mcp-tools,mcp-prompts,tokens}.ts`、`apps/manager/src/http/agents/{mcp,tokens}.ts`、`apps/manager/src/core/auth/authz.ts`。

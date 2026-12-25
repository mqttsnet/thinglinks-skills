---
name: thinglinks-edge
description: >
  Use when onboarding devices through ThingLinks Edge, choosing and configuring Node-RED protocol
  templates (Modbus-TCP / RTU over TCP, OPC UA, S7, Mitsubishi MC, Omron FINS, EtherNet/IP,
  BACnet/IP, DL/T 645, IEC 60870-5-104, SNMP, CoAP, HJ 212, MQTT, TCP/UDP/HTTP), trial-reading
  points, mapping meter or PLC points to Cloud thing models, setting point alarms and anomaly
  detection, diagnosing missing data, offline devices or uncertain commands (automatic diagnosis,
  Edge read-only MCP), Cloud commands that never reach Edge, or maintaining Edge instances, node
  packages, upgrades, backups, users/roles, two-step verification, audit log and system settings.
  Trigger on ThingLinks Edge, 边缘网关, 设备接入, 点表, 试读, 串口服务器, 电表, 采集流程,
  点位告警, 异常检测, 自动诊断, 断网补传, 设备编码归属, 云边状态不一致, 命令下发无记录, 用户权限,
  审计日志, 运维通知, and Edge 配置/排障/升级/恢复.
  Cloud-only Java handlers and video integration belong to thinglinks-cloud.
---

# ThingLinks Edge · 设备接入与现场维护

帮助用户把现场设备接入 ThingLinks，并沿证据定位故障、完成配置与维护。先解决用户当前卡住的一步，再按需展开协议或源码细节。

**修改 Edge 源码前先读[通用规则](../thinglinks-cloud/references/coding-rules.md#通用规则)**，改控制台页面再读[默认 UI 规则](../thinglinks-web/references/ui-design.md)；接入和排障不需要。

> Edge 官网目前只有一页[概览](https://thinglinks.mqttsnet.com/develop/access/edge.md)，细节以本 skill 与 Edge 仓 `docs/` 为准。Cloud 侧的概念和控制台操作查官网[总目录](https://thinglinks.mqttsnet.com/llms.txt)，页面地址加 `.md` 可直接读。

## 工作方式

1. **识别任务和对象。** 新接入、已有设备排障、告警、控制、部署维护或开发；优先从现有页面/工具读取实例、设备、版本和故障时间，只追问会改变下一步的缺项。
2. **选择最短路径。** 新设备先试读一个真实点；故障先跑自动诊断、再查第一段异常；简单部署先给必要配置。不要让用户先理解 Topic、类名或整套基础设施。
3. **对齐云边身份。** 现场设备地址、Edge 实例、本地设备编码、Cloud 子设备标识、网关归属及设备编码归属实例分别核对；本地登记不等于 Cloud 注册。
4. **读取相关专题并执行授权内的动作。** 有 Edge 页面/宿主访问就读实际状态；有 Edge MCP 就按 [Edge MCP](references/edge-mcp.md) 只读查询；有 Cloud MCP 就按 `thinglinks-ai` 查询。两类 MCP 都不能写设备、改配置或下发命令；没有工具时给具体页面、字段、预期结果，不声称已操作。
5. **验证并交代结果。** 输出当前结论、支持它的字段/时间、建议或已做的最小改动、验证结果和剩余断点。一般只给下一步所需信息；完整交接使用信息表。

## 任务路由 / References Index

| 用户需要 | 读取 | 完成时应得到 |
| --- | --- | --- |
| 电表/PLC/传感器接上云、填写点位、试读 | [onboarding.md](references/onboarding.md) | 可核对的配置、试读结果、持续采集及云端证据 |
| 选协议模板、地址格式、字节序、控制范围 | [protocols.md](references/protocols.md) | 当前可用模板、必填参数、试读方式与具体限制 |
| 云连接、租户、物模型不匹配、影子/历史没数据 | [cloud-integration.md](references/cloud-integration.md) | 网关/子设备/绑定版本/编码归属对齐及云边证据 |
| 采集正常但离线、断连不下线、多来源 | [presence.md](references/presence.md) | 现场状态、来源状态、云状态分开判定 |
| 命令超时、没生效、重复执行、回执 | [commands.md](references/commands.md) | 命令在哪一段、是否确实执行、可否重试 |
| 阈值/变化率/失联告警、免阈值异常检测、Webhook | [alarms.md](references/alarms.md) | 合适的规则类型、学习进度判读与告警边界 |
| 让 AI 助手只读查看现场、令牌与工具边界 | [edge-mcp.md](references/edge-mcp.md) | 正确的令牌范围、工具顺序和结论边界 |
| 部署、代理、节点安装、编辑器、升级、备份恢复 | [operations.md](references/operations.md) | 最小操作步骤、影响范围、恢复验证 |
| 账号角色/实例授权、403、两步验证、系统设置、运维通知、审计、仪表盘与健康 | [admin-settings.md](references/admin-settings.md) | 谁有权做、在哪改全局策略、去哪查是谁改的 |
| 只给现象、需要定位责任层及维护措施 | [troubleshooting.md](references/troubleshooting.md) | 自动诊断结论、有顺序的检查和下一步 |
| 修改 Edge 源码、扩协议、验证实现 | [development.md](references/development.md) | 源码入口、模块边界与相应验证 |

## 产品分工

```text
现场设备 ⇄ Node-RED 协议节点/流程 ⇄ Edge Manager ⇄ ThingLinks Cloud
             读写与解析              台账、聚合、缓存    身份、物模型、状态
             模板生成与试读          告警、诊断、MCP     影子、历史与规则
                                     命令与状态同步
```

Node-RED 实例是独立容器；停止 Manager 不等于停止采集实例。Edge 控制台位于 Edge 仓的 `apps/web-console`，不套用 Cloud Vben 控制台的组件规范。Cloud 中名为 `ProtocolEdgeAdapter` 的类属于云端上行归一，不是这个 Edge 产品。

## 容易改变判断的约束

- 协议组件已入库、已批准、已安装、已加载、设备试读成功、持续采集、Cloud 接收成功是不同状态。MC/FINS/EtherNet/IP/BACnet/DL/T 645/IEC 104/CoAP/HJ 212/MQTT 模板只用 Node-RED 内置节点，不需要装第三方组件。
- 云端控制只在 TCP/UDP（约定 JSON 应答）、HTTP、S7 和 OPC UA 安全模板提供；Modbus 两个模板及其余新协议模板都只读。Modbus-RTU 直挂宿主串口仍 blocked，串口设备经串口服务器走 RTU over TCP 或 DL/T 645 模板。
- 上报按子设备**绑定版本**映射；Cloud 产品当前版本不一定是该版本。不要把网关默认模型给子设备使用。
- 一个设备编码首次被哪个实例使用就归属该实例；其他实例的数据只留本地并返回 409 `DEVICE_ID_NOT_GRANTED`，需在“云平台对接 → 设备编码归属”授权。
- `/datas` 不代替 `/topo/update`。有效实时采样、流程续约和历史补传不能混用为在线证据。
- 设备写入结果未知时不自动重写；可以独立重试回执。Cloud 收到回执不等于原下发记录已经更新。
- 当前商业版开发分支与开源版 1.5.0 RC 的子设备命令体带 `commandIdentification`。Edge 1.0.1 及更早不认该字段，会静默丢弃命令；1.0.2 起已修。联调控制前先读 [命令](references/commands.md#下行被-edge-丢弃的两种已知原因)，核对所用 Edge 构建，不要把“Edge 无记录”归因于现场。
- 自动诊断、点位告警和 MCP 只基于 Edge 收到的数据与状态；规则库没有结论不等于没有问题。
- 管理更新不会自动改写已部署流程，也不会让普通 Node-RED 镜像获得原生兼容构件；main 上的新能力是否在所选发行镜像中，按该 tag/digest 核对。
- 保留现有实例、密钥、绑定和数据；改变现场写入、停机或恢复范围前先明确具体对象及影响，已有授权内继续，不反复索要确认。

## 与 Cloud / AI 技能协作

- 现场接入和 Edge 配置以本 skill 为主。Cloud 数据工具可用时，按 [`thinglinks-ai`](../thinglinks-ai/SKILL.md) 的字段与只读约定查询；Edge 侧证据用 [Edge MCP](references/edge-mcp.md) 或 Edge 控制台。
- 云端处理与接口问题转 [`thinglinks-cloud` 云边协同](../thinglinks-cloud/references/iot/edge-integration.md)。只在进入云端源码排障时加载其 Java 实现专题。
- 仓库定位看 [`thinglinks-workspace`](../thinglinks-workspace/SKILL.md)。GB28181/ONVIF 等视频接入走 Cloud 视频域。
- 配套技能未安装时，仍可按本 skill 完成 Edge 引导；缺少工具则使用控制台核对，不虚构工具或接口结果。

## 可复用材料与维护

- [设备接入信息表](assets/device-intake.md)：汇总已知值、待确认字段、配置来源和逐段验收；不要求用户重新填写已获取的信息。
- [行为用例](evals/README.md)：检验接入、诊断、配置和维护决策，区别于产品运行测试。

本版核对日期：2026-12-24（命令收发与发布状态，Edge 1.0.4 已发布）；其余 2026-12-19（Edge `main` 36de00f，商业版 Cloud 2faf2f0bb，开源版 `feature/202612_v1.5` 与 1.4.0）。运行中的镜像、流程修订和已发布制品需另查。

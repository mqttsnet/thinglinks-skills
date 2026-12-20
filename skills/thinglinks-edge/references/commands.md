# 云控定位、结果与回执

## 先回答实际执行了没有

命令超时后，先找原命令标识、目标设备/服务/命令、时间和设备当前状态。重启不是重试依据；在不知道是否执行时，不能自动再次写入。

```text
Cloud 下发 → 网关 command → CommandBridge 校验/去重 → 唯一活跃消费者
→ 一次租约 → 协议写入 → 执行结果 → 独立发送 commandResponse
```

Cloud 标准 Topic、身份和回执合同见 [云端协同](../../thinglinks-cloud/references/iot/edge-integration.md)。普通用户只需选择设备、命令和参数，无需手写 Topic 或信封。

能接云控的只有 TCP/UDP（约定 JSON 应答）、HTTP、S7 和 OPC UA 安全模板。Modbus 两个模板、MQTT 设备接入及 MC/FINS/EtherNet/IP/BACnet/DL/T 645/IEC 104/CoAP/SNMP/HJ 212 都只读；用户要“遥控/设点/拉合闸/反控”时说明当前模板不提供，需另行设计自定义流程并单独验收，不承诺可用。

## 按状态定位

Edge 命令记录看 `GET /api/commands?instanceId=&nodeId=`（`field:view`，带实例时按 `instance:view`）；控制台在流程模板部署对话框里显示该设备最近 20 条。

| Edge 状态/现象 | 含义与下一步 |
| --- | --- |
| 找不到命令 | Edge 没有任何记录、也没回执，说明命令在进入 CommandBridge 之前就被丢了，先不归因于 PLC。按下面“[下行被 Edge 丢弃的两种已知原因](#下行被-edge-丢弃的两种已知原因)”逐项核对 Cloud 版本、网关日志与命令体；其余再查网关订阅、子设备身份和时间 |
| rejected | 进入队列前被拒，未下发设备：没有活跃的已声明命令目标、多个活跃消费者目标不明确、参数与声明不符（只接受声明的单个参数）、绑定版本模型校验失败、等待队列已满（1000 条），或部署变更后声明已移除 |
| queued | 已进入队列，检查目标流程声明、有效绑定与领取；不等于已交设备。60 秒内没有消费者领取会变成 failed（“等待执行器超时，命令未发给执行器”） |
| leased | 消费者已领取，租约 30 秒；核对协议请求和结果，不可并发重发。租约到期未回报结果即转 unknown |
| succeeded | 该协议适配已取得执行成功证据；需要业务效果时另看设备读回/状态 |
| failed | 执行器明确报告失败，或从未交给执行器（排队超时）；按具体错误处理，不无限重试 |
| unknown | 可能已执行但确认丢失（租约超时 errMsg 为“执行租约超时，设备执行结果未知，禁止自动重试”，或执行器自报未知）；先查设备结果、原请求和协议日志 |
| replyPending / replyError | 执行结果与回执传输分开；回执失败会持久重试，修复回执发送不重新执行写入 |

### 下行被 Edge 丢弃的两种已知原因

Edge `origin/main`（36de00f）及 1.0.2 镜像遇到这两种情况都不建命令记录、不回执、不写审计；只有第一种在 Manager 日志里留 `[gateway] 下行报文丢弃 topic=…：dataSign 校验失败`。

| Cloud 版本 | 现象与原因 | 处理 |
| --- | --- | --- |
| 开源版 1.4.x（`main`） | 子设备命令发到父网关 Topic，却用子设备密钥签名（`DeviceCommandServiceImpl.buildAndSendMessage` 取目标设备的 signKey），Edge 验签失败丢弃 | 升级到改由父网关身份签名的 Cloud（商业版与开源版 1.5.0 RC 已含，`801c5c6ea`，2026-09-14）；不关验签、不把父子密钥设成相同 |
| 商业版 `feature/2026.12-feature-syncCode`、开源版 `feature/202612_v1.5`（1.5.0 RC） | 命令体 `CommandIssueRequestParam` 自 2026-11-12（`ebae9536f`）多了 `commandIdentification` 字段。Edge `main` 的命令体字段白名单（`validation.ts`）不含它，抛出“未声明字段：commandIdentification”，订阅回调 `receive(...).catch(() => {})` 把错误吞掉，**没有日志** | 换用含 Edge PR #19 的构建（`dev` 已合入，2026-12-20，`4d70d67`）：白名单接受该字段，存进 `cloud_command.command_identification`（数据库 v31），回执原样带回。核对方法：Cloud 下发记录 `content` 里有 `commandIdentification`、Edge 命令页同一时间完全无记录。现场配置无法绕过，不要改流程或数据库“修复” |

2026-12-20 核对：PR #19 只在 Edge `dev`，`main` 仍是 36de00f；1.0.2 发行（2026-12-08）时白名单就是旧版，所以现场 1.0.2 镜像受影响。v31 迁移随下一次发行登记，按所选镜像核对。

Edge 分支 `fix/cloud-command-reject-trace`（`e9a4464`，基于 `dev`，未合入）把“静默”也去掉了：命令入库前被拒绝（字段不合规、`mid` 无效、去重账本已满等）时写一条审计 `command-rejected`（审计页显示“拒绝 Cloud 命令”，含网关标识、`mid` 与原因）；`mid` 与网关标识可用时同时回 `errCode: 1` 的失败回执，原因写在 `errMsg`。合入前的构建仍按上表“无记录、无回执、无审计”判读。

每个控制目标按设备、服务、命令和参数精确映射。同目标多条活跃流程会被视为歧义，不会自动选其中一条。停用流程的绑定需等待有效期/清理，不靠复制流程抢占。设备编码不归属本实例（未授权）时该实例不能声明这台设备的命令；授权后多实例同时声明同一命令仍按歧义拒绝。
去重记录和执行状态持久化，有容量/历史窗口。不要删命令记录、恢复旧库或改 `mid` 来绕过去重；未知的外部设备动作无法靠数据库回滚撤销。

## 配置和协议检查

- 先读该设备绑定版本的命令定义，确认参数编码、单位、类型、范围和必填项。MCP 当前模型不等于任意历史绑定版本，见 [云边对齐](cloud-integration.md)。
- 控制值按 `(工程值 - 偏移) / 倍率` 反算。倍率为零、整数写入出现小数、超范围或不明确映射时拒绝，不“修正成大概能用”的值。
- TCP/UDP 控制模板要求设备返回匹配的 `requestId` 与明确 `ok:true`；厂商协议不符合时需专门适配。
- HTTP 200 还需约定的执行确认字段为布尔 true；202 只表示接受/排队，不能作执行成功。
- S7 等待写节点驱动完成，不能把请求入队当成功。
- OPC UA 要对应目标和 Good 写结果；明确 `BadWriteNotSupported` 为失败。不匹配或不完整结果仍为 unknown。组件相对超时不能保证取消已发出的设备写入。
- Modbus-TCP 新内置控制被禁用。旧保存快照和已部署流程不会自动撤销迟到写请求，应按明确的维护范围停用/替换并验证。

## 回执与 Cloud 命令历史

### 两边各用什么标识（2026-12-20 核对）

| 位置 | 取值 | 证据 |
| --- | --- | --- |
| Cloud 下发记录与命令体的 `commandIdentification` | 每台目标设备一个 Snowflake（#1），写进命令体，下发记录从实际发出的命令体取同一值 | 商业版 `thinglinks-link/.../device/service/impl/DeviceCommandServiceImpl.java:285`（生成）、`:345-347`（写记录）；开源版 1.5 RC 同一行号 |
| Cloud 信封 `head.mId` | 另一个 Snowflake（#2），**不写进下发记录** | 同文件 `:402` |
| Edge 去重与本地命令记录 | 按“网关 + 子设备 + 信封 `mid`”去重；`dev` 起另存 #1，但去重键仍是 `mid` | Edge `bridge.ts` `receive` |
| Edge 回执 `dataBody.commandIdentification` | `dev` 起原样带回 #1，Cloud 没发时退回填 `mid`（`bridge.ts` 的 `correlation`）；`main` 与 1.0.2 镜像填 `mid`（#2） | Edge PR #19 |
| Cloud 回执处理 | `CommandResponseHandler → EventCommandService.convertToSaveVO` **另存**一条 COMMAND_RESPONSE 记录：`commandIdentification` 取回执值，`errCode == 0` 记 SUCCESS、否则 FAILURE；原下发记录不更新。响应记录的设备当前取 Topic 路径的网关 | 商业版 `thinglinks-mqs/.../uplink/service/EventCommandService.java` |

Edge 回执其余字段：`deviceIdentification`（子设备）、`serviceCode/cmd`、`errCode`（只有 succeeded 为 0，failed、rejected、**unknown 都是 1**）、`errMsg`、`params`（执行结果）。去重窗口之外的旧 `mid` 收到拒绝回执（errMsg“mid已超出去重结果保留窗口，拒绝重新执行”）；`dev` 起这条回执也带 #1。

Cloud 侧有两条待合入的分支：商业版 `hotfix/2026.12-command-response-attribution`（`2c2ddd6fa`）、开源版 `fix/command-response-attribution`（`ca420e02`）。它们把网关替子设备发的回执记到子设备名下，只认挂在该网关下、同租户的子设备，其余仍记在网关名下。合入后，子设备命令历史里能同时看到下发记录和响应记录。Cloud 的设计是两条记录共用 #1 关联，不会用回执去改写下发记录。

### 人工关联方法

1. **Edge 含 PR #19 时**：Cloud 下发记录、Cloud 响应记录、Edge 命令记录的 `commandIdentification` 是同一个值（#1），直接按它对齐；Edge 记录再按 `mid` 对 broker 报文。
2. **Edge `main` / 1.0.2 镜像（若命令能到达）**：Edge 命令记录的 `mid` = 响应记录 `remark`（回执 dataBody 原文）里的 `commandIdentification`；Cloud 下发记录不存信封 `mId`，只能按子设备标识 + `serviceCode/cmd` + 参数 + 时间窗（下发记录 `createdTime` 与 Edge `createdAt`）对齐；需要确切 `mId` 时查 Cloud 下行投递日志或 broker 侧报文。
3. 对齐后再看 Edge 状态、`errMsg` 和设备读回下结论；同一时间窗内有多条同命令同参数时说明无法唯一关联，不挑一条凑结论。

### 由此得出的判读

- 子设备命令历史里没见响应，不能直接推出“设备从未回应”：Cloud 未含上面的归属修复时，响应记录在网关名下。原记录 `respondedTime`（取记录更新时间）为空也不能单独证明 PLC 未执行。
- Cloud 响应记录 FAILURE 不等于设备没执行：结果未知也回 `errCode:1`，看 `errMsg` 是否为“执行租约超时，设备执行结果未知，禁止自动重试”，排队超时则是“等待执行器超时，命令未发给执行器”（确实没下发）。SUCCESS 也只代表 Edge 的适配层拿到成功证据，业务效果另看读回。
- 开源版 1.4.x 的响应记录一律记 SUCCESS，`errCode` 只在 `remark` 里，要读原文判断。
- 内容截断或脱敏时明确缺少关联证据，不宣称已自动关联。

## 可交给用户的下一步

给出一条具体动作及验收值，例如：“这条命令为 unknown，现场读回已经是目标 52℃，先保留原记录并查回执错误，不重发设备写入。”
若确需新控制动作，明确目标、工程值、动作影响和现有授权；Cloud MCP 只能查询定义/历史，Edge MCP 也没有任何写设备或下发工具。用户可在正式控制台操作，随后继续核对实际执行和回执。

依据（2026-12-19 核对，命令标识部分 2026-12-20 复核）：Edge `origin/main` 36de00f 与 `origin/dev` 4d70d67 的 `apps/manager/src/core/cloud/commands/{bridge,validation,types,model-validation}.ts`、`apps/manager/src/core/cloud/{gateway,envelope,mid}.ts`、`apps/manager/src/http/edge/commands.ts`、`apps/manager/src/core/flows/templates/{control-flow,control-*}.ts`、`docs/guides/{protocol-components,cloud-edge-diagnostics}.md`；商业版 Cloud `feature/2026.12-feature-syncCode`（2faf2f0bb）`thinglinks-link/.../device/service/impl/DeviceCommandServiceImpl.java`、`thinglinks-link-entity/.../protocol/vo/param/CommandIssueRequestParam.java`、`thinglinks-mqs/.../uplink/service/EventCommandService.java`，开源版 `feature/202612_v1.5` 与 `main`（1.4.0）同名文件。服务端入口见云端协同篇。

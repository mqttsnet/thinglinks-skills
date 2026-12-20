# 云边对齐与 Cloud 诊断

## 先核对身份和版本

| 身份/配置 | 含义 | 常见错误 |
| --- | --- | --- |
| 平台租户 ID | 一套 Edge 固定归属的 Cloud 租户（十进制字符串，首次保存后只读） | 默认填 1；clientId 的 `@` 后缀与之不一致 |
| Edge instanceId | 执行流程的实例 | 当作 Cloud 设备标识 |
| 本地 nodeId / 模板设备标识 | 受管模板中对应 Cloud deviceIdentification | 使用设备名称或现场 IP |
| 设备编码归属 | 该编码首次用于上报/状态/命令声明的实例 | 复制流程到另一实例后数据只留本地 |
| 网关 deviceIdentification | Edge MQTT 连接身份、Topic 路径身份 | 用子设备身份配置网关连接 |
| 子设备 gatewayId | Cloud 拓扑归属 | 绑定其他网关却向当前网关上报 |
| productIdentification + boundProductVersionNo | 该设备的模型快照 | 使用产品最新版本或网关默认模型 |
| serviceCode/propertyCode/commandCode | 模型编码 | 用中文名称替代编码 |

`tl-device` 建立本地台账，不自动创建 Cloud 子设备。缺设备或拓扑时，引导到 Cloud 正式控制台登记/绑定并核对，不能用假标识先“报上去再说”。

### 租户与设备编码归属

- 租户 ID 与 clientId 同事务保存；“清除云连接”只清连接与凭据，不解除租户归属，本版没有跨租户迁移。
- 页面显示“归属待核验”时 Cloud 联动暂停、数据保留：旧库无法解析租户且留有云端痕迹（云配置保存/清除审计、云命令、子设备云端状态、断网记录、云告警），或有无法认领的旧补传积压。没有在线修复入口，需维护人员核验原平台归属。只跑过本地实例、从未接云的旧部署升级后可首次绑定租户（Edge `c13a94d`，2026-12-16 合入 main）。
- 云端只按设备编码识别设备。其他实例再用同一编码时，`POST /api/edge/uplink` 返回 409、`code: DEVICE_ID_NOT_GRANTED`、`cloud: conflict`；数据记在本实例台账但不上云，在线状态不同步，命令也不能声明。确需多实例采集同一设备时，管理员在“设备编码归属”授权（`GET/PUT/DELETE /api/device-identities/<编码>/instances/<实例>`）；误复制就改编码。`_gateway` 共用。升级时已存在的“编码 + 实例”组合自动授权。

## 有 MCP 时怎样协作

Edge 侧证据（台账、点位质量、本地历史、告警、自动诊断）用 [Edge MCP](edge-mcp.md)；Cloud 侧证据按 [`thinglinks-ai`](../../thinglinks-ai/SKILL.md) 解释返回字段，只使用当前工具清单和 schema 中真实存在的参数。

| 要确认 | Cloud MCP 最少查询 | 接着做什么 |
| --- | --- | --- |
| 工具连接有疑问 | `check_mcp_connection` | 只证明 MCP 通路，不代表 Edge MQTT 可用；正常时不重复自检 |
| 不知道设备标识 | `list_device_groups` / `list_devices` 收敛 | 名称不能当任意搜索参数；重名由用户确认目标 |
| 子设备是否存在、属于谁、什么版本 | `get_device` | 读取 `deviceIdentification/productIdentification/boundProductVersionNo/gatewayId`，有网关再查该网关 |
| 属性/单位/量程 | `get_thing_model` | 与设备绑定版本对照；模型截断时不能断定缺属性 |
| 当前值是否到了 | `get_device_shadow` | 对比具体属性值和采样/记录时间，旧值不证明本次接入 |
| 持续上报或断档 | `query_timeseries`；统计用 `get_metric_stats` | 固定设备、服务属性和时间窗；聚合数据不证明每个原始点都到了 |
| 参数是否正确、执行有无证据 | `get_command_definition` + `get_device_command_history` | 再对照 Edge 命令状态、现场读回；见 [命令](commands.md) |
| 同一网关是否批量异常 | 按已确认清单选少量同网关设备 | 区分单流程、单设备和整个网关问题 |

两边 MCP 都只读，不提供设备注册、网关配置、模板部署或下发命令，也不返回设备凭据。缺哪半边证据就指出需要的页面/字段；MCP 不可用时用控制台完成同样核对，不把连接失败写成“设备不存在”。

## 模型查询有两种语义

当前 Cloud MCP `get_thing_model(productIdentification)` 给出产品的 `activeVersionNo`，没有指定子设备历史绑定版本的参数。若与 `get_device.boundProductVersionNo` 不同，**不能据此自动迁绑、覆盖映射或判旧属性不存在**。

在 Edge 模板第 3 步按子设备的产品标识和绑定版本执行“读取物模型”。管理接口 `POST /api/cloud/model/query` 只接受 `productIdentification` 和 `versionNo` 两个字段，通过 MQTT `model/query` 读取对应快照；不能省略成网关自己的模型。该 POST 是查询动作，但仍使用管理会话与 CSRF。
离线使用已取得的相同版本缓存/手填配置时，标注缓存来源和未完成的云端校验。服务分片未取全、产品/版本不一致应停止使用该结果。

## 数据链路的四个确认点

1. **现场 → Edge：** 有效样本、质量、目标实例/设备、时间。原生节点自己采到的值，若没有接入 `tl-uplink`，不会进入统一上云链路，也不参与点位告警。
2. **Edge 本地接收：** 台账/当前值与聚合、spool 接收情况、是否被编码归属拒绝（409）。现场“未纳管”探测只是从流程反推，不等于可靠台账。
3. **Edge → broker：** 云连接实际状态与最近错误、发布错误、积压与补传进度。QoS/PUBACK 只到消息传输确认，不是 Cloud 模型处理或落库确认。broker 端口接了 TCP 却在 CONNACK 前断开时，错误为 `connection closed before CONNACK (host:port)`，多是端口后面不是 MQTT 服务；云连接是 MQTT，不经 HTTP 代理。
4. **Cloud 消费与保存：** 相同子设备、版本、编码、时间窗的影子与历史数据。必要时转 Cloud 源码/服务日志，见 [云端协同契约](../../thinglinks-cloud/references/iot/edge-integration.md)。

`GET /api/cloud` 的脱敏响应提供 `tenant`、`config`、`status`、`spool`、`replay`、`outages`。pending 持续增长先定位连接/发送/磁盘问题。`replay.etaSec` 为 null 时看稳定原因码 `replay.reasonCode`：`storage-error`、`nothing-pending`、`link-down`、`no-samples`、`zero-rate`（有 ETA 时为空），不编造完成时间。spool 排空仍不证明 Cloud 保存了每个点。
缓存出现损坏记录时，补传在损坏位置前停止、不跳段，页面不给 ETA；按离线维护步骤处理，不删分段或 `index.db`（见 [排障](troubleshooting.md)）。新分段创建失败（`EACCES/ENOSPC/ENOTDIR`）时状态保留在原段，目录恢复后可继续写。
Manager 入队时的 eventTime 保留用于补传；当前流程不通用地还原设备原始采样时刻（IEC 104 时标、HJ 212 `DataTime` 也按接收时间上报，后者可另映射为字符串属性）。对账时先确认时间语义，不能拿补传时刻冒充新采样。

## 下行命令的跨版本现状

**下行命令要同时核对 Cloud 和 Edge 两边的版本**（上行字段以 `thinglinks-cloud` 云边协同篇为准）：

- 商业版开发分支与开源版 1.5.0 RC 的命令体带 `commandIdentification`。Edge `main`（36de00f）及 1.0.2 镜像不认这个字段，命令被静默丢弃（无记录、无回执、无日志）。Edge `dev` 已合入 PR #19（2026-12-20）：接受该字段，回执原样带回，于是 Cloud 下发记录、Cloud 响应记录和 Edge 记录三者共用同一个值。开源版 1.4.x 不带该字段，但子设备命令用子设备密钥签父网关 Topic，Edge 报 `dataSign 校验失败`。
- Cloud 为回执另存一条响应记录、不更新原下发记录，两条按 `commandIdentification` 关联。响应记录当前挂在网关名下；Cloud 分支商业版 `hotfix/2026.12-command-response-attribution`、开源版 `fix/command-response-attribution`（未合入）把它改记到子设备名下。
- Edge 分支 `fix/cloud-command-reject-trace`（未合入）起，Edge 拒收的命令写 `command-rejected` 审计，并回失败回执。

证据行号、判读和人工关联方法见 [命令](commands.md#下行被-edge-丢弃的两种已知原因)。这是代码层问题，不能用改点表、改流程或改数据库解决。

## 推荐结论形状

“Edge 在 10:05 接受该温度点 26.5℃；Cloud 同设备影子仍停在 09:40，网关连接在线。因此已确认现场采集正常，上云之后的处理尚未确认。下一步核对该子设备绑定版本下的服务/属性编码、该编码是否归属当前实例，并查看这段时间的发布错误与积压。”

证据充分时直接定位；不足时指出第一段未证明的链路和具体检查，不堆出一页无优先级的可能原因。

依据（2026-12-19 核对 Edge `origin/main` 36de00f、商业版 Cloud `feature/2026.12-feature-syncCode` 2faf2f0bb）：Edge `docs/guides/{cloud-tenant,instance-isolation,spool-recovery,cloud-edge-diagnostics}.md`、`apps/manager/src/http/cloud/{config,model,presence}.ts`、`apps/manager/src/http/edge/{identities,ingest}.ts`、`apps/manager/src/core/edge/device-identity.ts`、`apps/manager/src/core/cloud/{gateway,runtime,platform-tenant}.ts`、`apps/manager/src/core/cloud/commands/{bridge,validation}.ts`、`apps/manager/src/core/spool/drainer.ts`；Cloud `ThingModelTool`、`DeviceDetailResultVO`、`DeviceCommandServiceImpl`、`EventCommandService`，源码路径见 [云端协同契约](../../thinglinks-cloud/references/iot/edge-integration.md)。

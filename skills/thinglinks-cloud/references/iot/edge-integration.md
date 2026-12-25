# ThingLinks Edge 与 Cloud 协同(云端契约)

> 官网:[边缘网关接入](https://thinglinks.mqttsnet.com/develop/access/edge.md)、[网关与子设备](https://thinglinks.mqttsnet.com/develop/mqtt/gateway.md)、[命令下发与响应](https://thinglinks.mqttsnet.com/develop/mqtt/command.md)、[设备消息链路](https://thinglinks.mqttsnet.com/develop/business/iot/device-message.md)。本篇只写官网没有的代码细节。

现场接入、点表、实例与维护用 [`thinglinks-edge`](../../../thinglinks-edge/SKILL.md)。Cloud 查询结果不能当 PLC / 容器诊断。Cloud 的 `ProtocolEdgeAdapter` 只是上行总线的归一适配类,与 Edge 产品无关。

## 身份与模型

- 连接和 Topic 用网关标识;`devices[].deviceId` 和命令体 `deviceIdentification` 是子设备标识。
- Edge 本地登记设备不等于在 Cloud 注册。子设备要存在、挂在该网关下并绑定已发布版本。`topo/add` 建的子设备默认沿用网关的产品,商业版可带 `productIdentification` 另指定(产品要有已发布版本)。
- `/datas` 里的 `deviceId` 只能是上报网关自身或挂在它下面的子设备。子设备数据没入库时,核对它的 `gatewayId`,商业版再看网关的设备动作里有没有拒绝记录。
- 版本看设备的 `boundProductVersionNo`,不是产品 `activeVersionNo`。MCP `get_thing_model` 只返回 activeVersionNo,不能当旧版本设备的依据。Edge 读模型走 `model/query` 并带子设备产品与 `versionNo`:不带产品会落到网关的产品,不带版本会落到子设备产品的当前稳定版。
- Snowflake `mid` 在 JS 里不能经 Number,Edge 用 `ProtocolMid` / `serializeEnvelope`。

## 确认点

- `/datas` 发布成功不代表保存成功;影子新值与同一时间窗的历史分别确认。补传保留入队时的 eventTime,不保证 exactly-once。
- 子设备在线状态:Edge 合并来源后发 `topo/update`(`deviceStatuses` 每条报文 1–100 项),见 [Edge 状态](../../../thinglinks-edge/references/presence.md)。开源版 1.5.0 的 `/datas` 不改状态;商业版写入子设备数据后会把它置为在线(一分钟最多一次)。⚠️ 商业版看的是报文到达平台的时间,不是 `eventTime`,所以断网恢复后的补传也会把已离线的子设备改成在线,直到下一次 `topo/update`。

## 命令下发与回执:按 Edge 构建判读

两版 Cloud 的命令体都带 `commandIdentification`。

| Edge 构建 | 行为 |
| --- | --- |
| 2026-12-20 之前的构建(含已发布的 1.0.1 镜像) | 静默丢弃带 `commandIdentification` 的子设备命令 |
| 1.0.2 及以后(2026-12-22 起发布) | 接受该字段并在回执原样带回;入库前被拒的命令写 `command-rejected` 审计并回失败回执 |

遇到这种情况升级 Edge 即可(2026-12-24 最新是 1.0.4)。判据与人工关联办法见 [Edge 命令](../../../thinglinks-edge/references/commands.md)。

## Cloud 侧回执记录

- `CommandResponseHandler` → `EventCommandService` 另存一条 COMMAND_RESPONSE,不回写下发记录;关联键是 `commandIdentification`,不是 `head.mid`。下发记录 `status=1` 只表示消息服务已接收;商业版的 `status=3` 是**网关**(Edge)签收,子设备有没有执行看响应(`responded`、`responseErrCode`),见 [downlink-command.md](downlink-command.md)。
- 网关替子设备发的回执:商业版 1.0.9 按体内 `deviceIdentification` 记到子设备(要挂在该网关下且同租户,否则记在网关名下);开源版 1.5.0 记在 topic 上的网关名下。

## 源码锚点

| 职责 | 路径 |
| --- | --- |
| 上行处理器 | `thinglinks-mqs-biz` 的 `mqs/uplink/handler/`:`DeviceDatasHandler`、`UpdateSubDeviceHandler`、`ModelQueryHandler`、`CommandResponseHandler`(落库在 `mqs/uplink/service/EventCommandService`) |
| 拓扑与下发 | `thinglinks-link-biz` 的 `device/service/impl/`:`DeviceServiceImpl`、`DeviceCommandServiceImpl`、`DeviceShadowServiceImpl` |
| MCP | `thinglinks-ai-biz` 的 `ai/tool/iot/device/ThingModelTool`;`thinglinks-ai-entity` 的 `DeviceDetailResultVO`、`DeviceCommandHistoryResultVO`(历史可能截断、不含完整载荷) |

---

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);Edge 构建与发布状态沿用 2026-12-24;官网比对 2026-12-22。

# ThingLinks Edge 与 Cloud 协同

本篇负责云端身份、Topic、模型、数据与状态/回执契约。现场设备接入、点表、Node-RED 模板、实例和维护使用 [`thinglinks-edge`](../../../thinglinks-edge/SKILL.md)；通过 MCP 取数据使用 [`thinglinks-ai`](../../../thinglinks-ai/SKILL.md)。没有 Edge 本地观测时不把 Cloud 查询结果当成 PLC/容器诊断。

核对基线见页脚。代码存在、运行中已加载、协议/Cloud/物理设备验收和已发布是不同证据层。

## 职责与身份

Edge 复用 Node-RED 进行现场协议读写，Manager 统一聚合、持久缓存、MQTT、命令与状态；Cloud 管产品/设备/拓扑、模型快照、消息消费、影子/时序和业务规则。
Cloud `ProtocolEdgeAdapter` 是上行总线的归一适配类，不等于独立 Edge 产品，不能套用到 Node-RED 流程生成。

- MQTT 连接和 Topic 路径使用**网关 deviceIdentification**。
- 数据载荷 `devices[].deviceId` 和命令体 `deviceIdentification` 保留**目标子设备标识**。
- Edge instanceId 是本地执行实例；受管模板的本地设备标识需与 Cloud 子设备标识对齐。
- 本地 `tl-device` 登记不自动完成 Cloud 注册；子设备应存在、归属于该网关，并绑定已发布的产品版本。
- Edge 归属预校验不替代 Cloud 服务端授权。不要因为请求来自网关就信任任意载荷子设备归属。
- ⚠️ Cloud 现状:`/datas` 处理(`DeviceDataProcessingServiceImpl.resolveDeviceCache`)只按载荷 `devices[].deviceId` 在**当前租户**的设备缓存里查,**不校验**它是 topic 上的设备本身或其子设备;MQTT ACL 与 WS 越权门都只看 topic。排查「数据写到了别的设备」时别假定 Cloud 已拦截。待合入的商业版 `hotfix/2026.12-cloud-security-batch`、开源版 `fix/cloud-security-batch` 起只接受上报设备自身及挂在它下面的同租户子设备(`nodeType=SUBDEVICE` 且 `gatewayId` 指向上报设备),其余条目记日志丢弃,同批合法条目照常写入。拓扑与 OTA 上行的同类校验在 `cloud-ownership-audit` 分支(见 [device-access.md](device-access.md));Edge 的子设备注册、查询、状态更新本来只涉及自己的子设备,不受影响。

## Topic 与确认点

以下相对前缀为 `/v1/devices/{gatewayIdentification}`，协议版本以连接配置为准。

| 相对 Topic | 方向 | 业务用途与确认 |
| --- | --- | --- |
| `/datas` | Edge → Cloud | 批量子设备/服务数据；MQTT 发布成功不证明保存成功 |
| `/model/query`、`/model/queryResponse` | 请求/响应 | 读取指定产品、版本的模型，按服务分片续拉 |
| `/topo/query`、`/topo/queryResponse` | 请求/响应 | 查询指定子设备及网关归属 |
| `/topo/update`、`/topo/updateResponse` | 请求/响应 | `deviceStatuses`(1–100 项)中指定子设备 `deviceId` 与 `ONLINE/OFFLINE`；逐设备确认 |
| `/command` | Cloud → Edge | 目标子设备命令；进入已声明的唯一活跃控制消费者 |
| `/commandResponse` | Edge → Cloud | 契约要求回带下发体里的 `commandIdentification`、目标子设备、服务/命令结果与 `errCode`；与写入重试分离。Edge `dev`(PR #19)起两端对得上,Edge `main` / 1.0.2 镜像仍对不上,见下文「命令下发与回执:按 Edge 构建判读」 |

数据体示意（脱敏示例，非完整信封）：

```json
{
  "devices": [{
    "deviceId": "meter-example",
    "services": [{
      "serviceCode": "electrical",
      "data": {"voltage": 230.1},
      "eventTime": 1789344000000
    }]
  }]
}
```

完整 `head/dataBody/dataSign`、cipherFlag 和序列化沿用 [protocol-envelope.md](protocol-envelope.md)。实际配置用户无需逐流程拼主题/签名。
Cloud Long/Snowflake `mid` 在 Edge 不能经 JS Number 取值；使用 Edge `ProtocolMid` 与 `serializeEnvelope` 保留精度和协议要求的数值 token。

## 绑定版本和模型引导

先从设备详情取得 `productIdentification`、`boundProductVersionNo`，再核对服务、属性、命令及参数。产品 `activeVersionNo` 不等于每台设备的绑定版本。
MCP `get_thing_model` 当前按产品查询并返回 activeVersionNo，不支持请求任意历史绑定版本；不能把这个结果直接当成旧版本设备的完整配置依据。
Edge 模板页的模型查询明确提交子设备产品与 `versionNo`，走 MQTT `model/query`；省略两项会落到发起网关自己的默认模型。配置接口因此禁止省略。
查询失败、分片缺失、返回版本变化或未发布，不作为空模型继续配置。离线手填/缓存与已取得相同版本的在线校验分开呈现。
配置错误时修正目标映射；不要为了接入方便擅自发布产品、迁绑设备或改共享模型。

## 数据落库排障

按相同子设备、服务属性、时间窗串联：现场样本 → Edge 台账/质量 → 聚合/spool → MQTT 发布 → Cloud 消费 → 绑定模型匹配 → 影子/历史。

1. 先核对 gateway/child 身份、设备存在与归属、绑定版本/编码/类型；物模型名称不能代替编码。
2. 云连接失败走 [device-access.md](device-access.md) / [acl-topic-match.md](acl-topic-match.md)。Edge Manager 到 broker 的诊断不代替采集实例到 PLC 的网络检查。
3. MQTT 已确认但 Cloud 无新值时，检查 DeviceDatasHandler 的协议/解密/设备缓存与数据处理错误；进入 [uplink-pipeline.md](uplink-pipeline.md)、[device-data.md](device-data.md)。
4. Cloud 新影子值与对应窗口历史分别确认。旧影子、补传排空和页面渲染不作为本次数据保存证明；时间转换与聚合方式需要对齐。
5. 已确认数据进入 Cloud 后，再按用户问题查规则或告警，避免没有采集证据就调整告警阈值。

数据缓存是有界补传，不承诺每次发送即最终落库或 exactly-once。Manager 保留入队时的 eventTime；不通用还原原设备采样时刻。

## 在线状态与多来源

`/datas` 不自动替代子设备 `topo/update`。Edge 依据真实采样/协议状态，按来源合并后查询归属，再上报状态，只有该设备业务响应明确成功才确认。
同设备另一来源仍在线时，单来源失败不能覆盖整设备；没有在线且存在未知来源时不猜。网关重连、流程续约、台账恢复、历史补传不单独建立新在线证据。
故障定位分别看网关连接、观察者/运行代次/序号、现场状态、Cloud 逐项结果。详细行为及旧流程升级见 [Edge 状态](../../../thinglinks-edge/references/presence.md)。

## 命令下发与回执:按 Edge 构建判读

> Cloud 两版开发分支的命令体都带 `commandIdentification`。能不能执行、回执能不能关联,取决于 Edge 构建(2026-12-20 核对)。Edge 侧的同一问题见 [Edge 云端对接](../../../thinglinks-edge/references/cloud-integration.md)。

| Edge 构建 | 下发 | 回执 `commandIdentification` |
| --- | --- | --- |
| `main`(36de00f)及 1.0.2 镜像 | 命令体字段白名单不含 `commandIdentification`,`validateDownlink` 抛「未声明字段」,订阅回调把异常吞掉:不落 Edge 命令记录、不回执、不记日志。现场配置绕不过去 | 填信封 `head.mid`,和下发记录对不上 |
| `dev`(PR #19,`4d70d67`,2026-12-20 合入) | 接受该字段,存进 `cloud_command.command_identification`(数据库 v31),正常入队执行 | 原样带回 Cloud 的值;Cloud 没发时退回 `head.mid` |
| 分支 `fix/cloud-command-reject-trace`(基于 `dev`,未合入) | 另外:入库前被拒绝的命令写 `command-rejected` 审计,`mid` 与网关标识可用时回 `errCode: 1` 的失败回执 | 同 `dev` |

`main` 构建的判据:Cloud 下发记录 `content` 里有 `commandIdentification`,同一时间 Edge 命令页完全无记录。细节见 [Edge 命令](../../../thinglinks-edge/references/commands.md)。

`CommandResponseHandler` 按 Topic 网关解析设备,再交 `EventCommandService` 另存**独立 COMMAND_RESPONSE 记录**,不更新原下发记录(下发记录挂在子设备上)。响应记录的设备当前取 Topic 里的网关;商业版 `hotfix/2026.12-command-response-attribution`、开源版 `fix/command-response-attribution`(未合入)改为按 `dataBody.deviceIdentification` 记到子设备名下,只认挂在该网关下、同租户的子设备,其余仍记在网关名下。
两条记录靠 `commandIdentification` 关联:Cloud 下发时给每台目标设备生成一个,写进 cloudReq 体和下发记录;响应体带回的值写进响应记录。`head.mid` 是另一个独立 Snowflake,不是关联键。
响应记录状态按体内 `errCode` 判定:`errCode == 0` 为 SUCCESS,其它值或缺失为 FAILURE;serviceCode/cmd 等仍在响应内容(remark)中。下发记录的 SUCCESS 只表示 broker 派发成功。不能凭原记录 respondedTime 为空断言设备未回应。
Edge `main` 构建若命令能到达,只能按时间窗 + 子设备 + serviceCode/cmd 人工对齐(下发记录挂子设备、响应记录挂网关);去重窗口外的旧 `mid` 收到的拒绝回执也不带 Cloud 的 `commandIdentification`。
开源版 1.4.x(`main`)不同:响应记录一律 SUCCESS,`errCode` 只在 remark 里由前端解析;子设备命令发到父网关 topic,但用的是**子设备自己的** signKey / 加密参数(`DeviceCommandServiceImpl` 按目标设备缓存构造 `EncryptionDetailsDTO`)。
对子设备检查原下发、网关响应、载荷里的子设备标识与 `commandIdentification/serviceCode/cmd/errCode`、Edge 结果和必要的设备读回。只读 MCP 历史截断/不含完整载荷时明确缺口，使用正式 Cloud 调试页或授权日志补证。
Edge 持久去重和一次租约不允许自动重做 unknown 写入；回执传输失败可以重试。Cloud 记录、Edge 状态和物理效果分别描述，见 [Edge 命令](../../../thinglinks-edge/references/commands.md)。

## 源码锚点

以下 Cloud 路径相对对应 Cloud 仓根；Java 类路径按当前包结构核对。

| 职责 | 路径 |
| --- | --- |
| 数据、状态、模型、回执 Topic | `thinglinks-mqs/thinglinks-mqs-biz/src/main/java/com/mqttsnet/thinglinks/mqs/uplink/handler/` 下 `DeviceDatasHandler.java`、`UpdateSubDeviceHandler.java`、`ModelQueryHandler.java`、`CommandResponseHandler.java` |
| 响应独立保存 | `thinglinks-mqs/thinglinks-mqs-biz/src/main/java/com/mqttsnet/thinglinks/mqs/uplink/service/EventCommandService.java` |
| 数据处理/绑定版本 | `thinglinks-mqs/thinglinks-mqs-biz/src/main/java/com/mqttsnet/thinglinks/mqs/service/impl/DeviceDataProcessingServiceImpl.java` |
| 拓扑状态与设备业务 | `thinglinks-link/thinglinks-link-biz/src/main/java/com/mqttsnet/thinglinks/device/service/impl/DeviceServiceImpl.java` |
| 下发与影子 | 上述 impl 目录内 `DeviceCommandServiceImpl.java`、`DeviceShadowServiceImpl.java` |
| MCP 当前模型语义 | `thinglinks-ai/thinglinks-ai-biz/src/main/java/com/mqttsnet/thinglinks/ai/tool/iot/device/ThingModelTool.java` |
| MCP 设备/历史字段 | `thinglinks-ai/thinglinks-ai-entity/src/main/java/com/mqttsnet/thinglinks/ai/vo/result/` 下 `DeviceDetailResultVO.java`、`DeviceCommandHistoryResultVO.java` |

Edge 对应 `apps/manager/src/core/cloud/`、`core/edge/presence-observers/`、`http/edge/`（后两项在 `apps/manager/src/` 下）。进入源码前读取该仓 AGENTS.md，保留其他工作；没有证据不修改共享 Nacos、重置凭据或重启其他服务。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)mqs / link / ai 与开源版 `thinglinks`(`feature/202612_v1.5`)本篇涉及的处理器及 Facade 一致;Edge 以 `thinglinks-edge` `origin/main`(`36de00f`,2026-12-16)为准。

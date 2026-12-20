# 协议选择与配置边界

以下为 Edge main 2026-12 的内置模板能力。落地前核对所选发行镜像是否含该模板（流程模板页能否按协议筛到）、组件加载状态与模板修订；模板可部署不代表每种设备/固件都已验收。

## 先按现场设备选模板

| 现场情况 | 选用 | 说明 |
| --- | --- | --- |
| Modbus TCP 设备，寄存器基本连续 | Modbus-TCP 寄存器采集 | FC3/FC4，空隙也会被读 |
| 地址稀疏、多站号、要读线圈/离散输入、设备不许跨空洞 | Modbus-TCP 点表采集 | FC1–4，按站号/功能码/周期分组 |
| RS-485 Modbus 经串口服务器“透传”（无 MBAP 头） | 任一 Modbus 模板选“RTU over TCP” | 站号 1–247；串口参数在串口服务器上设 |
| RS-485 直接挂 Edge 宿主串口 | 暂不支持 | Modbus-RTU blocked，改用串口服务器 |
| 国标多功能电能表（DL/T 645-2007/1997） | DL/T 645 电能表采集（串口服务器） | 一模板一块表；Modbus 电表仍用 Modbus |
| 西门子 S7 | S7 | 可选单点写入 |
| 三菱 Q/L/iQ-R/iQ-F；欧姆龙 CS/CJ/CP/NJ/NX | 三菱 MC；欧姆龙 FINS | 只读 |
| Rockwell ControlLogix/CompactLogix/Micro800 | EtherNet/IP（Logix 标签） | 按标签名读，只读 |
| OPC UA 服务器 | 不需证书、只采集 → 兼容采集；需证书身份或控制 → 安全采集与控制 | 两模板组件不同 |
| 楼宇 BACnet/IP；变电/配电 104 子站 | BACnet/IP；IEC 60870-5-104 | 只读 |
| 网络设备/UPS/机房（SNMP v1/v2c）；CoAP 传感器 | SNMP；CoAP | 只读 |
| 环保数采仪按 HJ 212 上传 | HJ 212 环保数采仪接收 | Edge 当上位机，只接收 |
| 设备把数据发布到外部 MQTT Broker | MQTT 设备接入 | 只订阅 |
| HTTP JSON 接口 / 设备主动 POST | HTTP 定时采集 / HTTP 设备推送 | 推送配合签名设备入口 |
| 私有 TCP/UDP 报文 | TCP / UDP 模板 | 需要请求帧才回数据的要另补请求逻辑 |
| 设备能直连 ThingLinks Cloud（MQTT/WS），或视频 GB28181/ONVIF | 不经 Edge | 按 Cloud 对应域处理 |

一个模板对应一台云端逻辑设备：最多 300 点、32 个服务、64 条命令映射。跨设备聚合、复杂多参数控制或厂商私有握手用自定义流程。

## 模板能力矩阵

| 模板（id） | 组件 | 试读方式 | 控制 |
| --- | --- | --- | --- |
| TCP `builtin:tcp` | 内置 | 接收一条数据（监听或主动连接） | 约定 JSON 请求/应答 |
| UDP `builtin:udp` | 内置 | 接收一条数据报 | JSON 应答 + 独立应答端口 |
| HTTP 定时采集 `builtin:http-poll` | 内置 | 发一次 GET | 向设备接口 POST，等明确确认 |
| HTTP 设备推送 `builtin:http-receive` | 内置 | 不试读 | 同上 |
| MQTT 设备接入 `builtin:mqtt` | 内置 | 接收一条消息 | 无 |
| Modbus-TCP 寄存器 `builtin:modbus-tcp` | node-red-contrib-modbus 5.60.2 | “试读一次” | **禁用** |
| Modbus-TCP 点表 `builtin:modbus-points` | 同上 | 生成读取计划，按组或“读取全部组” | 禁用 |
| OPC UA 兼容 `builtin:opcua` | node-red-contrib-opcua 0.2.355 | 整表分批（仅匿名 None） | 关闭 |
| OPC UA 安全 `builtin:opcua-controlled` | @tier0/opcua-client 0.6.0 | 整表分批（复用已备证书） | 限定目标 + Good 写结果 |
| S7 `builtin:s7` | node-red-contrib-s7 3.1.3 | 整表分批 | 已验证范围内单点写 |
| SNMP `builtin:snmp` | node-red-node-snmp 2.1.0 | 发一次 GET | 无 |
| 三菱 MC / 欧姆龙 FINS `builtin:mc` / `builtin:fins` | 内置 + 模板状态机 | 状态机读一轮 | 无 |
| EtherNet/IP `builtin:enip` | 内置 + 状态机 | 状态机读一轮 | 无 |
| BACnet/IP `builtin:bacnet` | 内置 + 状态机 | 状态机读一轮 | 无 |
| DL/T 645 `builtin:dlt645` | 内置 + 状态机 | 状态机读一轮 | 无（不含校时/拉合闸） |
| IEC 104 `builtin:iec104` | 内置 + 链路状态机 | 总召唤后取当前值 | 无（不发遥控/设点） |
| CoAP `builtin:coap` | 内置 + 状态机 | 状态机读一轮 | 无 |
| HJ 212 `builtin:hj212` | 内置 | 临时监听收一包（照常回 9014 应答） | 无（不下发反控） |

试读细节与逐点结论见 [接入引导](onboarding.md#试读怎么做怎么判)。

## 各协议的关键参数

| 协议 | 先确认 | 点位源地址示例 |
| --- | --- | --- |
| Modbus | 端口（默认 502）、站号、FC、报文格式（Modbus-TCP 或 RTU over TCP） | 连续模板写相对偏移；点表模板写 0 起始绝对地址 |
| S7 | IP、Rack/Slot、PUT/GET 权限、数据块访问方式 | `DB1,REAL0`（逗号属于地址，CSV 加双引号） |
| OPC UA | 端点地址、安全策略、证书/身份、实际 NodeId 和类型 | `ns=2;s=Temperature`，不是显示名 |
| 三菱 MC | SLMP 端口（须选二进制代码）、PLC 系列（决定 X/Y 进制） | `D100`、`D100,REAL`、`D100,STR10`、`M10`、`X1F` |
| 欧姆龙 FINS | IPv4、FINS/UDP 端口（默认 9600）、实例本地应答端口，必要时节点号 | `D100`、`D100.05`、`CIO0.01`、`E0_100` |
| EtherNet/IP | IP、端口 44818、控制器类型、ControlLogix 槽号、标签外部访问权限 | `Tank_Level`、`Motor1.Speed`、`Program:Main.Counter`；BOOL 数组写 `Flags[1].5` |
| BACnet/IP | IPv4、端口 47808、实例本地 UDP 端口（同实例多模板不同） | `AI:1`、`BV:3`、`AV:7/status-flags` |
| DL/T 645 | 串口服务器 TCP 服务器+透明传输、串口参数（常见 2400 8E1）、12 位表地址、规约版本 | 2007：`00010000`、`02010100`；1997：`9010`、`B611` |
| IEC 104 | 子站 IP/端口（默认 2404）、公共地址；子站已登记本机为允许主站 | 信息对象地址 `1001`、`0x4001` |
| SNMP | 版本 v2c/v1、只读团体名、UDP 161 可达 | 数字标量 OID `1.3.6.1.2.1.1.3.0` |
| CoAP | 设备 IPv4、UDP 端口（默认 5683）；不支持主机名/DTLS | `/sensors/temperature`、`/env#data.humidity` |
| HJ 212 | 实例 TCP 入站映射；数采仪上位机地址填 Edge 现场地址+映射端口；版本、MN | `a34004-Rtd`、`2061:a34004-Avg`、`SB1-RS` |
| MQTT 设备接入 | Broker 地址/端口、设备发布的主题 | 消息 JSON 路径或二进制偏移 |
| TCP/UDP | 连接方向、分帧（LF/CRLF/定长）、实例端口映射 | `data.temperature` 或字节偏移 |
| HTTP | GET 接口与证书；推送时实例 `httpNodeRoot` 下路径 | 从 JSON 根对象开始的路径 |

使用要点：

- 这些新协议模板“设备有应答（含错误应答）即判可达，连续超时/连接失败才判离线”；单个点被拒只跳过该点，超时、校验错或连接断开时整轮不上报。HJ 212 和 MQTT 按“多久无有效数据判离线”的静默时限判断，建议填上传间隔的 3–5 倍。
- DL/T 645：同一 RS-485 总线上多个模板的请求互不协调，确认串口服务器支持多连接排队，或每条总线只部署一个模板；不支持数据块标识和后续帧。总线只有一块表时可用 `AAAAAAAAAAAA`。
- IEC 104：时标不使用，按接收时间上报；品质无效（IV）值暂停上报；双点 1 分、2 合。
- MQTT 设备接入：模板生成 MQTT 3.1.1 clean session 连接，默认丢弃订阅时补发的保留消息（Edge 按接收时间上报，旧保留值会冒充新值）；Broker 账号或 TLS 部署后在编辑器 Broker 配置节点补。连上 Broker 不等于设备在线。
- SNMP：每周期一次 GET，最多 40 个 OID；团体名明文存在流程里，只填只读团体名；不支持 v3、Trap、表遍历。
- 32 位浮点按最短十进制上报，不带二进制尾数（21.3 不会变成 21.299999237…）：Modbus `float32*`、S7 REAL、OPC UA **安全模板**的 Float、MC/FINS/BACnet/EtherNet/IP/IEC 104 都按此处理（`float32.ts`）；OPC UA 兼容模板不做这一步。
- Modbus 类型编码：`uint16be/le`、`int16be/le`、`uint32be/le`、`int32be/le`、`float32be/le/swap`（斜杠表示各个完整后缀）。uint32 + ABCD 写 `uint32be`，不能直接填 `uint32` 或 `ABCD`。
- Modbus 连续模板一份配置最多 600 个连续寄存器，单请求 125 个，超出自动串行分批，整轮全部成功才上报；寄存器数不是点数，32 位点占两个寄存器。
- TCP 主动连接模板默认等待设备发数据；TCP/UDP 监听需要对应传输类型的实例端口映射。设备填 Edge 现场网卡地址；`0.0.0.0` 是监听范围，容器里的 `127.0.0.1` 是该容器自己。
- 上报 `工程值 = 原值 × 倍率 + 偏移`；控制反算 `(工程值 - 偏移) / 倍率`。拒绝类型不符、非有限值、越界和无法精确表示的数据，不静默截断/限幅；超出 JS 安全整数的计数映射为字符串。

## 组件是否真的准备好

固定组件核对入口：Edge `apps/manager/src/core/protocols/catalog.ts`。离线种子（`scripts/protocol-seed/package-lock.json`）当前含 modbus、opcua、s7 与 snmp 四个组件（snmp 于 2026-12-09 加入；`docs/guides/protocol-components.md` 仍写“三个”，以锁文件为准）；`@tier0/opcua-client@0.6.0` 及其依赖、原生运行环境需另行准备。

核对顺序：原包版本/完整性 → 完整依赖 → 批准 → 实例有效策略 → 安装版本 → 必需节点类型实际加载。内置节点模板则只需确认基础节点（如 `tcp request`、`udp in/out`）已加载。
固定版本不匹配或缺节点时先解决组件层，不调整设备点表“试运气”。批准/策略修改对已有实例的生效方式见 [运维](operations.md)。

## OPC UA 证书与原生构件

先区分节点未加载、原生构件不匹配、TCP 不通、信任/身份/吊销失败和 NodeId 权限问题。
原包的完整 DER 链互操作缺陷有独立兼容构件 `thinglinks-opcua-native 0.6.0-chain.1`；不修改原 npm 包的版本或完整性。修复是否生效取决于**实际运行镜像**：检查镜像标签与只读构件清单，而不是只看 npm 安装成功。

当前 `scripts/opcua-native/manifest.json` 的构建组合：5.0.4-24-minimal 的 Linux musl ARM64/x64，5.0.7-24-minimal 的 Linux musl ARM64；5.0.7 x64 不在此构建配置内（默认 Compose 的实例镜像是 Node-RED 5.0.7）。这张表是构建范围，不是全型号现场验收。
普通官方 Node-RED 镜像不会自动带此构件。不要关闭证书校验、降级安全模式，或把可写实例目录中的二进制当作受信覆盖。

需要检查的实际证据：服务器地址、端点安全策略、应用 URI、CA/CRL、证书有效期、账号权限、节点质量、运行镜像与架构。私钥留在正式凭据存储中。
兼容镜像的定位：从目标部署的镜像清单取得完整镜像引用，再核对其 `com.mqttsnet.thinglinks-edge.opcua-native` 标签和构件 manifest（构建来源 `scripts/opcua-native/README.md`）。本 skill 没有确认一个可供所有环境直接拉取的公开兼容镜像 tag，不能把文档中的 `local/…` 构建示例说成已发布制品。

## HTTP 推送与设备入口

- 推送模板只在 Manager 接受该样本全部有效点位后返回 202；未就绪、超时或拒绝返回 503。202 不是 Cloud 落库确认。
- 设备不要直接打 Node-RED 路径或管理接口：管理员为“实例 + 设备”创建设备 HTTP 绑定（`POST /api/instances/{id}/device-http-bindings`，需 `instance:operate`），设备调用 `POST /api/device-ingress/{bindingId}`，带 `X-ThingLinks-Timestamp/Nonce/Signature`（HMAC-SHA256，签名输入为方法、完整入口路径、绑定 ID、设备 ID、时间戳、nonce、请求体 SHA-256 的换行拼接）。密钥只在创建时返回一次，轮换用 `…/{bindingId}/rotate`。默认每分钟 60 次、请求体 1 MiB（可调 1–6000 次、1 KiB–8 MiB）；超限 429、慢发 408、转发超时 504、响应过大 502，同实例正在执行生命周期操作时 409。用 HTTPS 发布入口，HMAC 不加密数据。
- 绑定前先部署纳管推送模板；实例任意流程变化会让入口返回 409，核对后在设备入口页“确认当前流程”（`…/revalidate`）即可沿用原密钥。
- 每次请求用新 nonce；已开始转发的 nonce 不能重用。用新 nonce 重试可能产生重复样本——当前没有设备事件 ID 去重合同，不能擅自加 `eventId` 声称平台会去重。

依据（2026-12-19 核对 Edge `origin/main` 36de00f）：`docs/guides/protocol-components.md`、`docs/guides/device-http-ingress.md`、`apps/manager/src/core/protocols/catalog.ts`、`apps/manager/src/core/flows/templates/{catalog,control-flow}.ts` 与 `builtin/`、`scripts/opcua-native/manifest.json`、`scripts/protocol-seed/package-lock.json`、`apps/manager/src/core/flows/templates/{float32,transform,limits,service-mapping}.ts`。修改协议见 [开发入口](development.md)。

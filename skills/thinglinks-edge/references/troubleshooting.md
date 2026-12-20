# 按证据定位与维护

## 第一步：先跑自动诊断

只有现象、不知道在哪一层时，先跑一次自动诊断：离线规则库，只读，不需要模型和联网，按可能性给出根因、依据和处理步骤。

- 控制台“远程诊断”页打开即自动运行一次，可选单个实例，随时“运行诊断”重来。
- 接口 `POST /api/diag/diagnose`，正文 `{ "locale": "zh-CN", "instanceId"?: "…" }`，需 `diag:run`（管理员、运维），只覆盖本人可见实例。
- [Edge MCP](edge-mcp.md) 工具 `diagnose`：只给结论和计数，不含日志原文。

读结论的规则：严重 > 警告 > 提示，根因在前；**根因会吸收它解释的症状**（如实例被 OOM 杀掉会吸收“反复重启/实例停止/设备离线”，`NO_PROXY` 漏写吸收各实例对应症状），所以先处理第一条根因再看剩余项。日志只看与本次运行相关的窗口：凭据与网络保护只看最近一次启动，端口冲突只看最近一次整体启动，已改好并重启的问题不再报。

规则库共 31 条（`core/diagnosis/rules.ts`），按 Manager 与云链路、实例、现场设备三组：

| 规则 | 说明与处理方向 |
| --- | --- |
| `proxy-no-proxy-internal` / `proxy-unreachable` | 出网代理配置错或连不上；代理只影响节点商店/公共源安装、升级检查、经代理的 Webhook，不影响 MQTT 云连接与本地采集。容器里不要填 `127.0.0.1` 当代理 |
| `clock-skew` | 与 `NTP_SERVER` 差 ≥30 秒，云侧验签失败、表现像密钥填错；未配 `NTP_SERVER` 时列入“未能检查” |
| `cloud-auth-rejected` / `cloud-tls-failed` / `cloud-dns-failed` / `cloud-unreachable` | 分别核对设备标识/密钥/clientId、CA 与证书（`wrong version number` 是 TLS 打到明文端口）、容器 DNS、地址端口与防火墙（含 CONNACK 前被关） |
| `cloud-offline` | 不在线且错误不属于上面几类；用远程诊断的连通性探测和云平台页继续 |
| `spool-corrupt` / `spool-write-failed` / `spool-dropping` / `disk-full` | 缓存损坏按离线步骤恢复；`ENOSPC/EROFS/EACCES` 分别是盘满/只读/权限；写满先恢复链路再调策略；`disk-full` 是数据盘占用 ≥90% 或剩余 <5 GB，不要手工删缓存段 |
| `device-id-not-granted` | 设备编码归属其他实例，数据只记本地；授权或改编码 |
| `host-memory-high` | 宿主内存 ≥90%，不能再建实例、实例更易被杀；删不用的实例或调低内存上限 |
| `instance-oom` / `npm-install-killed` | 调高实例内存（大包如 opcua 安装至少 512 MiB） |
| `network-guard-blocked` / `image-arch-mismatch` / `credentials-decrypt-failed` | 网络保护未确认（退出码 78，不要绕过）/ 镜像架构不符（`exec format error`）/ 凭据用别的密钥加密 |
| `node-migration-manual` | 节点迁移停在 `manual_required` / `rolled_back_dirty`；先备份实例数据，按升级手册人工处理 |
| `missing-node-types` / `npm-package-missing` / `npm-registry-unreachable` / `npm-install-failed` | 节点未批准下发（流程整体不运行）、私有源缺包、实例到 Manager 私有源不通、其他安装失败（多为原生依赖与架构不符） |
| `port-in-use` / `flows-not-started` / `instance-app-unreachable` | 端口冲突改端口并同步映射；启动 2 分钟仍无 `Started flows`；容器运行超过 1 分钟编辑器入口不应答 |
| `instance-restart-loop` / `instance-down` | 近 15 分钟重启 ≥3 次或运维告警“反复重启”、容器不在运行；都是没匹配到已知根因时才单独给出 |
| `field-devices-unreachable` / `flow-errors` | 实例下有离线设备时按日志主类给原因：超时（地址/站号/帧格式）、拒绝连接、不可达、Modbus 异常 1–3、S7 PUT/GET、OPC UA 证书未信任；其余未认出的 `[error]` 只按提示级列常见几类 |

规则库只认得这些已知问题。**没有结论不等于没有问题**；“未能检查”的项目没参与判断。仍有异常时按下面的表继续，或导出诊断包交给支持人员。诊断不执行修复，也不保存历史结果。

## 再确定范围，选一条最短检查链

记录目标实例、设备/网关标识、故障起点和时区、最近变更。比较一台正常设备或同网关少量设备，判断是单点、单流程、单设备、实例还是整个网关故障；不要一开始导出全库或扫描整网。
读取现有证据后，提出能区分两个最可能原因的下一步。检查成功继续往后，检查失败就在该层修正并回读验证。

| 现象 | 优先证据 | 下一步/维护方向 |
| --- | --- | --- |
| 模板不可部署、缺节点 | 组件固定版本、批准/有效策略、实例加载类型 | 修复具体缺项，不重装整个 Edge；内置节点模板只查基础节点 |
| 设备连接失败 | 执行实例、连接方向、端口映射、实际端点和错误 | 先用该模板试读；宿主/Manager 能通不证明实例能通 |
| 试读被直接拒绝 | 实例里是否已有流程连同一设备地址端口或占同一本地 UDP/监听端口 | 去“现场设备”看已部署流程的读数，或换本地端口；不要停生产流程去试读 |
| TCP 连上没有数据 | 设备主动上报还是请求应答、分帧、原始报文 | 需要查询帧的设备补相应请求流程 |
| RTU over TCP / DL/T 645 一直超时 | 报文格式选择、站号或表地址、串口服务器模式与串口参数 | 串口服务器须 TCP Server + 透明传输；格式选错表现为超时 |
| 数值偏大/偏小/乱码 | 原始寄存器/字节、地址基准、宽度、符号、字节序、倍率、试读可信度提示 | 先修解码再改模型；不拿调倍率掩盖错误类型 |
| 一个点停止更新、其余正常 | 各点所属采集来源、最近样本/质量、流程变化 | 定位该来源，不把设备总体在线当每个点健康 |
| Edge 有值、Cloud 没值 | 子设备/网关归属、绑定版本/编码、编码归属 409、发布与积压 | 按 [云边对齐](cloud-integration.md) 查第一段未确认链路 |
| Edge 有新值、Cloud 离线 | 网关状态、观察者来源、`GET /api/cloud/presence` 逐设备证据 | 按 [状态](presence.md) 查独立状态通路 |
| 设备断开却仍在线 | 其他健康来源、旧模板、协议错误分类、租约 | 不把任意 Catch 错误变成整设备 OFFLINE |
| 重连后积压不下降 | 云配置实际状态、`replay.reasonCode`、损坏告警、发送错误、磁盘 | 查补传失败原因；不清空缓存“修复”积压 |
| 缓存显示损坏 | 损坏分段、偏移、发现时间 | 停 Manager、完整备份 `<DATA_DIR>/spool`（含 `index.db` 与 WAL/SHM）、离线恢复原始字节；不删段、不重建索引、不改进度 |
| 云配置保存返回冲突 / 归属待核验 | `GET /api/cloud` 的 `tenant` | 核验原平台租户；没有在线迁移入口，不靠清除重配绕过 |
| 本地历史为空 | history.enabled、时间窗、点位标识 | 未启用历史不是采集故障；Cloud 历史另查 |
| 告警一直不触发或页面写“不做检测” | 规则类型、学习进度、点位类别、质量码 | 学习期不报警；开关量/枚举/恒定值不做异常检测，见 [告警](alarms.md) |
| Cloud 显示命令已下发，Edge 命令记录里什么都没有 | Cloud 版本与下发记录 `content` 是否含 `commandIdentification`、Edge 构建是否含 PR #19；Manager 日志有无 `下行报文丢弃 … dataSign 校验失败`；含拒绝留痕修复的构建再看审计里的“拒绝 Cloud 命令” | 两种已知的代码层丢弃原因见 [命令](commands.md#下行被-edge-丢弃的两种已知原因)；不关验签、不改父子密钥 |
| 云控超时/重复消费者 | 原命令与租约、绑定冲突、设备读回、回执状态 | 按 [命令](commands.md) 处理 unknown，避免再次写入 |
| OPC UA 安全连接失败 | 节点/原生构件、CA/CRL、URI、证书时间、策略 | 区分构件与信任问题，不关闭校验 |
| HTTP 推送返回 503 / 设备入口 409 | 流程运行代次、有效点位、Manager 接收；入口绑定是否需“确认当前流程” | 查接受失败；设备按约定重试可能产生重复样本 |
| 登录 429 或整批用户被锁 | 是否在反代后、`TRUST_PROXY` 与 `X-Forwarded-For` | 反代后不配 `TRUST_PROXY` 时所有请求看似同一来源，会一起锁定 |
| 升级后编辑器 401/403/502 | 用户/实例授权、编辑器解锁、实际来源端口、代理网络 | 先分认证与连通，不盲目改全局 CORS 或重建实例 |
| 某个页面/按钮 403 或菜单不见 | 账号角色（admin/operator/viewer）、实例授权档位（view/operate）、是否强制两步验证未绑定 | 对照 [管理与系统设置](admin-settings.md) 的权限表；例如备份、审计、设备编码归属、Agent 令牌只有管理员能用 |
| 旧实例启动/重启/重置口令被拒 | 是否网络隔离前创建（缺启动门禁/归属标签） | 维护窗口“同镜像重建”，见 [运维](operations.md) |
| 实例记录在但容器缺失 | 数据目录、实际容器 ID、状态/操作记录 | 保留数据，核对受支持恢复/重建路径 |
| 恢复后 Manager 拒绝启动 | 原密钥、目录布局、事务状态、库版本是否比程序新 | 走受支持 recover 或回退步骤；不删事务/数据库绕过 |
| Mac 上 tar 打的包导入报 `PAX record 含 NUL` | Manager 版本 | `8eb74b6`（2026-12-11）起接受 macOS bsdtar 的二进制 xattr；旧版本在 Linux 上重打包 |

## 可用的观测入口

优先使用用户已登录的 Edge 控制台或 Edge MCP。下列 API 前缀以实际 basePath 为准，沿用正式会话和权限，不从数据库提取令牌。

| 入口 | 用于核对 | 边界 |
| --- | --- | --- |
| `GET /healthz` | 管理服务健康 | 不证明实例或协议健康 |
| `GET /api/health`、`GET /api/instances/:id/health` | 三层健康：容器（运行、重启、OOM）、应用（HTTP 探针）、业务（流程已启动、近期节点报错） | 容器在跑但 HTTP 不通判 down；流程未启动或有近期报错判 degraded |
| `GET /api/instances/:id/logs`（`/logs/stream` 实时） | 实例容器日志 | 日志轮转单文件 10 MiB、最多 3 个 |
| `POST /api/diag/diagnose` | 自动诊断 | 需 `diag:run`；只读 |
| `GET /api/cloud` | 脱敏云配置、tenant、status、spool、replay、outages | 不暴露/重建设备密码 |
| `GET /api/cloud/presence` | 逐设备云端状态证据 | 只读，不触发查询或重发 |
| `GET /api/field/devices`、`/api/field/tags` | 可见实例的台账、值、质量与状态 | 带实例参数仍受实例权限校验 |
| `GET /api/field/history` | 指定 instanceId/nodeId/tagId 的本地历史 | enabled=false 与无数据区分 |
| `GET /api/field/southbound?instanceId=…` | 原生流程的尽力设备探测 | managed=false，不与可靠台账相加 |
| `GET /api/device-identities` | 设备编码归属与授权 | 系统管理权限；最近被拒记录只在内存（≤64 条） |
| `GET /api/nodes/inventory/:id` | 指定实例的实际组件清单 | 核对版本、必需节点类型和健康状态 |
| `GET /api/commands` | Edge 命令及回执状态 | 使用管理会话与可见实例范围 |
| `GET /api/alarms`、`/api/alarms/events` | 活动点位告警与记录 | 按实例授权过滤 |
| `GET /api/instances/:id/protocol-diagnostics` | 已有试读任务与清理状态 | 需 `instance:operate`；读取不会重新试读 |

单次动作（均为 POST，要求相应权限与 CSRF）：试读 `/api/instances/:id/protocol-diagnostics/{modbus-tcp|modbus-points|s7|opcua|template}`（`instance:operate`；点表模板先 `modbus-points/plan`）；DNS/TCP/时钟探测 `/api/diag/probe`；安装前检查 `/api/diag/preflight`（含 `CORPORATE_CIDRS` 与 Docker 网段重叠检查）；诊断包 `/api/diag/bundle`（按调用人的实例授权裁剪）。`diag:run` 管理员与运维都有。
端点探测由 Manager 执行，只证明该位置的 DNS/TCP/时钟结果；不能替代 Node-RED 实例到 PLC 的协议读写。试读会创建临时流程并连接指定设备，需处于用户所要求的接入/诊断范围。
诊断包可能含业务信息，只提取当前问题需要的脱敏片段；不公开上传整包、环境变量、数据库或完整容器 inspect。

## 修复与交接的闭环

一次只修改能解释现象的配置，记录前值、后值及作用对象；涉及重启/替换/恢复时说明影响。回读保存值并验证运行结果，区分“文件改了”“服务加载了”“设备恢复了”。修完再跑一次自动诊断，确认该根因不再出现。
如果现有入口不足以证明根因，给维护者：对象、时间窗、最后正常/首次异常、原始错误、已排除层、诊断结论、下一条证据请求。源码定位见 [开发入口](development.md)。
不要把现场维护演变为全量安装、刷新全部凭据、删除实例或修改共享 Cloud 配置；确有需要时以具体证据提出最小操作。

依据（2026-12-19 核对 Edge `origin/main` 36de00f）：`docs/guides/{diagnosis,spool-recovery,system-settings,instance-isolation}.md`、`apps/manager/src/core/diagnosis/{rules,engine,facts}.ts`、`apps/manager/src/http/diag/`、`apps/manager/src/http/edge/{field,identities}.ts`、`apps/manager/src/http/cloud/{config,presence}.ts`、`apps/manager/src/http/instance/protocol-diagnostics.ts`、`apps/manager/src/core/archive/tar.ts`、`apps/manager/src/core/health/probes.ts`、`apps/manager/src/core/cloud/commands/validation.ts`。

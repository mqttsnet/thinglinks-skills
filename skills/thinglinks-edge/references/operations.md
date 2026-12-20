# 部署、实例与维护

## 新部署尽量简单

先确认目标主机、Docker/Compose（Engine 24+，Compose v2）、CPU 架构（amd64/arm64；不支持 32 位 ARM）、现场网络与所选发行。部署版本以实际发布制品及配套 Compose 为准；源码有新服务不代表旧发布镜像含该入口，不能混用工作树 Compose 和未确认的镜像。

已有 Docker 的用户，先给三步：**取得所选发行配套 Compose → 顶部填写访问地址及初始管理员密码（至少 12 位，含 `$` 写 `$$`）→ `docker compose up -d`**。高级变量只在实际场景需要时展开。
首次初始化自动准备数据目录、密钥和默认 Node-RED 5.0.7 实例镜像；不用让用户手工生成整套配置。已有管理员升级不重置密码，已有密钥不能重新生成。用 `admin` 和所填密码登录。

发行入口是项目 [GitHub](https://github.com/mqttsnet/thinglinks-edge) 与 [Docker Hub](https://hub.docker.com/r/mqttsnet/thinglinks-edge)。当前配套 Compose 默认镜像为 `mqttsnet/thinglinks-edge:1.0.2`；发版改为 main 合并后由 Release 工作流发布，版本 tag 不覆盖，GitHub release 附发行说明、镜像 digest、离线包与 `SHA256SUMS`。
1.0.2 发行说明（2026-12-08）之后合入 main 的能力——SNMP/MQTT/MC/FINS/EtherNet/IP/BACnet/DL/T 645/IEC 104/CoAP/HJ 212 模板与扩展试读、点位告警/异常检测、自动诊断、Edge MCP、设备编码归属、同镜像重建——是否在用户的镜像里，按所选 tag/digest 的发行说明或控制台实际菜单（“告警”“Agent 接入”、流程模板列表）核对，不默认已有。2026-12-19 核对时 `origin/main` 的 `package.json` 仍是 1.0.2，Release 工作流遇到已存在的 tag 不发布，所以这些能力还没有对应的正式版本号；以 GitHub Release / Docker Hub 实际为准。
需要命令时，先将 `EDGE_RELEASE_IMAGE` 设为**已核验的完整发行镜像引用**，在空部署目录提取（不要求用户克隆源码）：

```sh
docker run --rm --pull=always --entrypoint cat "$EDGE_RELEASE_IMAGE" /app/docker-compose.yml > docker-compose.yml
```

已有部署先比对文件，避免覆盖配置。核对提取成功后填写顶部两项，再 `docker compose up -d`；查不到发布证据时说明尚未确认版本，不编造 tag。
**不要整份复制 `.env.example` 当 `.env`**：它的 `MANAGER_IMAGE` 仍写 `mqttsnet/thinglinks-edge:1.0.1`（`origin/main` `.env.example:8`），`.env` 优先于 Compose 默认的 1.0.2，照抄会把已升级的库交给没有版本检查的 1.0.1 运行。只挑需要的高级变量写进 `.env`。
离线现场用发行附带的 `thinglinks-edge-offline-<版本>-linux-<架构>.tar.gz`：先核对 `SHA256SUMS`，解包后 `./install.sh`（校验包与架构 → `docker load` → 准备访问地址与初始密码 → 等三个服务健康；Docker Engine 20.10+ 且有 Compose v2，不含 Docker 本体）。包内 `manifest.json` 列出随包 Node-RED 版本，离线现场只能用这几个建实例。

检查：`docker compose ps -a`、实际管理入口和 `/healthz`；Manager、Docker 策略（`docker-proxy`）、网络保护（`network-isolation`）三种控制服务须对应同一发行，均为 healthy。初始化容器（`init-data`、`node-red-image`）`Exited (0)` 表示完成，不按服务崩溃处理。默认端口：管理 19100、编辑器 19200–19263（`EDITOR_PORT_MIN/MAX`）、实例宿主端口映射 30000–30999（`INSTANCE_PORT_MIN/MAX`）、网络保护健康 31555；数据根默认 `/data01/mqttsnet/thinglinks-edge`，须专用（macOS Docker Desktop 要改到共享路径下）。

## 现场环境变量（按需）

| 场景 | 配置 | 要点 |
| --- | --- | --- |
| 必须经企业代理出网 | `.env` 的 `EDGE_HTTP_PROXY`、`EDGE_HTTPS_PROXY`、`EDGE_NO_PROXY` | 只影响升级检查、关于页“更新记录”、节点商店搜索与公共源安装、经代理的 Webhook；Manager 访问实例、Docker 端点和自身一律直连；云连接是 MQTT，不走 HTTP 代理，防火墙需直接放行 broker 端口。变量名带 `EDGE_` 前缀是为了不把宿主 shell 的代理带进容器；不要填 `127.0.0.1`，宿主代理填宿主内网 IP 或 `host.docker.internal`；代理须放行 CONNECT |
| 校对时钟 | `NTP_SERVER`（主机名或 IP，UDP 123） | 远程诊断与自动诊断用它比对时钟；差 30 秒以上云侧验签失败。离线现场填内网 NTP；不填则诊断列为“未能检查” |
| 时区 | `TZ`（默认 `Asia/Shanghai`） | Manager 与实例共用；影响定时节点、日志和异常检测的钟点 |
| 反向代理后登录 | `TRUST_PROXY`（代理 IP/CIDR）+ 代理透传 `X-Forwarded-For` | 否则全部请求看似同一来源而一起被锁；填 `true`、`/0` 或非法值 Manager 拒绝启动。登录失败默认 5 次锁定 5 分钟（系统设置可调，按来源 IP + 用户名计，同一来源换用户名累计到 4 倍锁该来源）；口令校验排队满时返回 429 + `Retry-After`，不计失败 |
| 升级提示 | `UPDATE_CHECK_URL`（默认空 = 不联网检查）+ 系统设置“升级检查”开关 | 只提示有新版，不下载不安装；升级仍由运维 `docker compose pull && up -d` |
| 子路径反代 | `EXTERNAL_URL` 写完整地址含路径（如 `https://portal.corp.com/nodered`） | 同一镜像运行期挂载前缀，无需重建；它也是 Cookie 与对外链接的唯一来源 |

Manager 收到 SIGTERM/SIGINT 会在 8 秒内关闭服务后退出（Docker 默认 10 秒停止窗口内），关闭时补写异常检测基线、释放编辑器来源和观察者；`docker stop` 不再中途杀掉。

## 实例与节点包

- 实例是独立 Node-RED 容器，有自己的流程、数据和网络。先清点记录与实际容器的对应关系；“容器缺失”不能靠删除数据库记录当修复。
- 使用组件目录的固定版本。`EDGE_NODE_INSTALL_POLICY` 的 open/allowlist 是不同策略（默认 allowlist：新现场节点面板空白、什么都装不上，多半是还没批准）；批准、有效策略、安装、加载分别看。节点类型以实例运行状态为证，不以 npm 下载成功为证。
- “节点管理”分四块：**离线包库**（Manager 私有 npm 源里有什么，随离线包发的节点安装时自动入库）、**批准清单**（允许装哪个包的哪个版本；`node:manage` 只有管理员）、**已装台账**（`GET /api/nodes/inventory[/:id]`，各实例实际装了什么、必需节点类型是否加载）、**节点源/在线搜索**（有启用中的源才可搜；库里没有的包按源顺序回源下载并入库）。运维与只读角色能看不能批。
- 平台节点 `tl-device` / `tl-tag` / `tl-uplink` 由固定包 `@mqttsnet/thinglinks-edge-nodes@0.0.1`（依赖 `@mqttsnet/thinglinks-node-red-common@0.0.1`）提供，镜像预置并核对完整性；早期实例用的 legacy 节点副本（`/app/nodes`）与它不能混作一份包，按下面“迁移”切换。
- 容器内 npm 下载经 Manager registry/cache。`EDGE_NPM_UPSTREAM` 只在全新安装时作为节点源初始值，之后节点源存在 Manager 库里（“节点管理”增删、启停，`/api/nodes/sources`），再改环境变量不生效；没有启用中的源就是纯离线。搜索目录可见不代表容器能下载或安装。
- 首批协议离线种子、平台节点包、其他协议原生构件是不同制品。修改批准清单后，已有实例需策略下发（会重启该实例）才生效；先说明具体实例影响。
- 实例可在控制台升级 Node-RED 版本（只能选 `ALLOWED_IMAGE_TAGS` 内且本机已有的镜像，默认 `5.0.7-24-minimal,5.0.4-24-minimal,4.1.13-22-minimal`），失败自动回原版本；升级在“删旧容器、建新容器”之间没有持久中间状态，Manager 恰在此刻退出时需手动启动该实例。仍用 legacy 节点的实例可“迁移”到平台 npm 节点（`POST /api/instances/:id/nodes/thinglinks-migration`，会关闭编辑器会话并写迁移记录；停在 `manual_required` / `rolled_back_dirty` 时先备份实例数据再人工处理，自动诊断规则 `node-migration-manual` 会指出）。
- 实例资源：内存 64–65536 MB、CPU (0, 64]、进程数 512，禁用额外 swap；创建时按已登记实例（含已停止的）的配额总量预留宿主余量，停止实例仍占预算。
- 普通 Node-RED 镜像没有 OPC UA 兼容构件；选用前核对实际镜像清单和可信策略范围，见 [协议](protocols.md)。

## 编辑器和网络

每个实例使用独立编辑器端口与口令（≥12 位，30 分钟解锁有效）；主管理入口、实例编辑器和设备 HTTP 入口分开，以页面及部署配置显示的端口为准。
HTTPS 反代需为实际编辑器端口提供对应 TLS 和 WebSocket 转发。主机名应与 `EXTERNAL_URL` 一致；localhost、IP、域名之间切换会改变 Cookie 主机。
同一实例内的第三方节点仍共享进程与可写数据，不是每个节点各有沙箱。撤销网页会话也不会撤销已部署的定时控制流程。
实例以 1000:1000 非 root、只读根、禁止提权及受限挂载运行；网络保护不能用 privileged、裸 Docker socket 或宿主目录解决兼容问题。需要访问宿主上某个设备服务时用 `ALLOWED_HOST_ENDPOINTS` 限定单个地址/端口/协议，并验证实例到设备的路径。

## 升级的最小维护流程

1. 记下当前版本：关于页版本与 `.env` 的 `MANAGER_IMAGE`、`POLICY_IMAGE`、`NETWORK_IMAGE`、`PROXY_IMAGE`；确认“节点管理”没有迁移中或“需要人工处理”的实例。
2. 在“备份”页创建并下载备份存到别处，主密钥（默认 `<数据根>/.master.key`）另有副本；数据盘剩余至少为 `manager/edge.db` 的 2 倍。离线现场先核对交付包校验和与架构。
3. 修改镜像版本后 `docker compose pull && docker compose up -d`（离线用交付包 `install.sh`）。不要 `docker compose down -v`。Manager 升级不重启采集实例，但管理/上云/状态通路可能短暂不可用。
4. 库比程序旧时，Manager 先把旧库复制到 `<数据根>/manager/pre-upgrade/edge.<时间>.v<旧版本>.db`（保留最近 3 份）再逐版本迁移，并写 `schema-upgrade` 审计；快照写不出就不迁移并退出。**库比程序新（换回了旧镜像）时拒绝启动**——1.0.1 及更早没有这道检查，直接换回会写坏数据。
5. 验证：三个服务 healthy、原账号登录、关于页新版本、仪表盘实例/设备/云连接与升级前一致、抽查采集仍在更新。新模板需要重新预览/部署；镜像升级不自动修改旧流程。

回退：**先恢复升级前的数据，再换回旧镜像**。推荐用升级前下载的完整备份（停 Manager 和全部实例、保留策略服务，`.env` 改回旧镜像，用旧镜像先 `restore --check` 再正式恢复）；升级刚完成且实例文件未被改动时，可停 Manager 后把 `edge.db`、`edge.db-wal`、`edge.db-shm` **三个一起**移走，复制对应快照为 `edge.db`（属主 1000:1000、0600）再启动旧镜像。

### 网络隔离前创建的实例

这类实例缺执行策略注入的网络启动门禁、网络缺部署归属标签，启动、重启和重置口令会被拒绝（停止、看状态、日志、编辑器不受影响），原地改不了。在维护窗口用实例列表“更多 → 同镜像重建”（`POST /api/instances/<实例>/rebuild`，需该实例操作权限 + CSRF）：

- 按当前容器的不可变镜像 ID 重建；镜像已删、已移出 `ALLOWED_IMAGE_TAGS` 或 tag 指向别的镜像时直接报错不动，改用“升级版本”。
- 数据目录不动，资源、端口、路径和上报凭据不变；`settings.js` 按实例记录重新生成，手工修改会被覆盖。原来运行的重建后启动，停止的保持停止。
- 失败自动重试一次并恢复原镜像与运行状态；两次失败标记 `manual_required`，之后的实例操作都被拒绝。审计动作为 `same-image-rebuild`。重建前确认 `network-isolation` 健康。
- 仍用 legacy 节点的实例直接执行节点迁移即可，迁移预检会在同一租约内先完成重建。

（同镜像重建与“只跑过本地实例的旧部署可首次绑定租户”均于 2026-12-16 合入 main，核对所选发行是否已包含。）

### 只改一台设备的采集

“现场设备”展开设备 →“修改采集配置”：选中一个采集来源，改地址、周期、点表或映射，“预览本次变更”后只重部署该来源（会短暂断连，同实例其他流程不动），可“恢复上一版”。目标节点被手工改过、被其他流程引用、启用了控制或没有参数档案的旧流程会被拒绝，继续在编辑器维护或从新模板重新部署。

盘点旧模板时，在“流程模板”查看内置模板版本和“我的模板”的来源/内置副本修订；这只描述库中模板，不能证明实例正在跑同一修订。再在目标实例读取实际流程，核对连接、点位和采集来源。按设备及其全部采集来源分批迁移，预览后部署并验证；控制流程尤其不能保留新旧两个活跃消费者。

## 备份与恢复

新备份为 `.tle-backup`，AES-256-GCM 认证加密完整 TAR/清单。恢复必须持有**原密钥**；`<EDGE_DATA_ROOT>/.master.key` 不包含在业务备份中，需单独保管。`--force` 不跳过加密认证；丢失密钥不能靠生成替代密钥恢复。

“备份”页（需 `backup:run`，三种角色中只有管理员有）先做元数据清点估算，“创建备份”后台依次快照、流式加密、认证与结构校验，同时只跑一个任务，离开页面不取消；只有校验成功的文件可下载。服务器只保留最近一次成功备份且与数据同盘，应及时下载到别处。API：`POST /api/backup/inspect`（元数据估算，**不验证此前下载的归档**）、`POST /api/backup/jobs`、`GET /api/backup/status`、`GET /api/backup/jobs/:id/download`；旧 `POST /api/backup` 仍可用。空间至少为估算大小 3 倍加 32 MiB。页面没有在线恢复，恢复走离线 CLI。

| 内容 | 当前恢复范围 |
| --- | --- |
| Manager SQLite 与 WAL/SHM | 数据库快照切换及旧 WAL/SHM 处理 |
| instances 目录 | 整体替换；备份没有的旧实例文件也会移除 |
| npm/npm-seed/spool 等 | 不随本次目标整体恢复；不是完整机器镜像 |
| 主密钥、网络控制/策略状态卷、Compose/.env、证书 | 不包含在业务备份；另行保管和核对 |

**恢复前停止 Manager、所有目标 Node-RED 实例和其他数据写入者，保持 `docker-proxy` 与 `network-isolation` 运行，并确保只有一个恢复进程。** `docker compose stop manager` 不停止兄弟实例；不要用 `docker compose down` 代替停止。CLI 经策略代理核查写入者，实例仍运行、暂停或状态不明时拒绝恢复。

使用**该部署原来的 Compose 项目、数据根与密钥配置**。`EDGE_BACKUP_FILE` 是已核对且恢复进程可读的备份绝对路径；先预检（只在私有临时目录认证扫描，不切换数据，有阻断项非零退出），通过后去掉 `--check` 正式恢复：

```sh
docker compose stop manager
docker compose run --rm --no-deps --volume "$EDGE_BACKUP_FILE:/restore/input.tle-backup:ro" --entrypoint node manager dist/index.js restore /restore/input.tle-backup --check
docker compose run --rm --no-deps --volume "$EDGE_BACKUP_FILE:/restore/input.tle-backup:ro" --entrypoint node manager dist/index.js restore /restore/input.tle-backup
```

若已有中断事务（`.restore-transaction` 会阻止 Manager 开库），继续保持停机，在同一部署执行，可重试；不能手删事务目录绕过：

```sh
docker compose run --rm --no-deps --entrypoint node manager dist/index.js restore --recover
```

执行前提供确切目标目录、会被替换内容、停机范围和回退条件；用户已明确授权对应范围时继续执行，不重复索要同一批准。`--no-deps` 防止拉起依赖服务；它不代替停止独立实例。标准布局为 `DATA_DIR=<EDGE_DATA_ROOT>/manager`、`INSTANCE_DATA_ROOT=<EDGE_DATA_ROOT>/instances`，非标准布局在读归档前就被拒绝。

恢复后核对数据库/实例目录、实际容器和网络归属、端口、密钥、组件、流程与实际采集。恢复旧数据库可能倒退命令去重信息或实例来源记录，需单独核对，不能把物理动作也当成可回滚。
1.0.1 的 v1 明文归档只能显式加 `--allow-legacy-plaintext` 恢复（不能与 `--force` 同用），升级后应立即重新备份。运行中实例的跨文件一致性无保证，需要时先停实例再备份；ACL、扩展属性和属主不完整保真。
普通升级不使用 `docker compose down -v`，它会移除控制/策略状态卷。清理仅针对已清点、用途确认且在授权范围内的资源，不按名称前缀批量删生产资源。

依据（2026-12-19 核对 Edge `origin/main` 36de00f）：`docker-compose.yml`、`.env.example`、`package.json`、`.github/workflows/release.yml`、`scripts/offline/README.md`、`docs/architecture/deployment.md`、`docs/guides/{upgrade,backup-restore,instance-isolation,acquisition-updates,system-settings}.md`、`apps/manager/src/{shutdown.ts,core/proxy-route.ts,core/config.ts,core/archive/,core/auth/authz.ts}`、`apps/manager/src/core/nodes/{sources,platform-contract,platform-migration}.ts`、`apps/manager/src/core/instance/container-spec.ts`、`apps/manager/src/http/instance/crud.ts`。

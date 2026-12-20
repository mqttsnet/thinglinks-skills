# 产品配置与运行命名空间

## 三类配置不要混用

| 配置 | 权威入口 | 作用 |
| --- | --- | --- |
| 产品身份、版本、发行与授权 | 根目录 `.thinglinks-product.env` | 构建和发布元数据；Cloud/Util 版本键分别为 `THINGLINKS_COMPONENT_VERSION` / `THINGLINKS_UTIL_VERSION` |
| Nacos 命名空间 | 部署变量 `NACOS_NAMESPACE` | 服务注册与配置隔离 |
| Seata 命名空间 | 部署变量 `SEATA_NAMESPACE` | Seata 注册与配置隔离 |

Nacos/Seata 命名空间属于运行环境，可以取相同值，但没有自动联动关系，排障时不要互相替代。
MQ 路由**不在**清单里（见下文「MQ 路由」）；清单中的 `THINGLINKS_MQ_NAMESPACE` 只存在于开源版 1.4.x 及以前。

## 产品清单是唯一写入口

`.thinglinks-product.env` 纳入 Git，只存可公开的产品元数据，**不要写密码、令牌、客户端密钥或环境地址**。产品/组件稳定编码不带发行版本词；发行差异只放在 `THINGLINKS_EDITION_*`、授权字段和同步保护路径中。不要从仓库目录名、README 标题或 Maven 坐标推断产品身份。

清单只认 15 个登记的键(`MANIFEST_KEYS`),多一个、少一个、重复都直接失败;每个键上方必须紧贴一行中文注释;
值含空格要加双引号,不允许 `$(`、`${`、反引号、`;`、`|`、`&`、`<`、`>`。两版当前取值:

| 键 | 开源版(monorepo `thinglinks-cloud/`) | 商业版 |
| --- | --- | --- |
| `THINGLINKS_COMPONENT_VERSION` / `THINGLINKS_UTIL_VERSION` | `1.5.0` / `1.5.0` | `1.0.9` / `1.0.9` |
| `THINGLINKS_EDITION_CODE` / `_NAME_ZH` / `_NAME_EN` | `community` / 开源版 / `"Open Source"` | `commercial` / 商业版 / `Commercial` |
| `THINGLINKS_LICENSE_MODEL` / `THINGLINKS_LICENSE_FILE` | `open-source` / `../LICENSE` | `commercial` / `LICENSE` |

`scripts/product-config.sh render` 受管以下目标：

- 根 `pom.xml`：组件 `artifactId` 和名称；
- `thinglinks-dependencies-parent/pom.xml`：Cloud 版本与 Util 依赖版本；
- `thinglinks-sdk/pom.xml`：Cloud 版本，以及打包随附 `LICENSE`、`NOTICE` 的目录 `thinglinks.license.root`（开源版 monorepo 为 `${maven.multiModuleProjectDirectory}/..`，独立仓库为 `${maven.multiModuleProjectDirectory}`；Cloud 根目录的 `.mvn/` 用于固定该目录）；
- 上述 POM 中的许可块：按 `THINGLINKS_LICENSE_MODEL` 生成名称、地址和说明（开源版 `Apache License, Version 2.0`，商业版 `thinglinks Commercial License`）；依赖父 POM 和 SDK POM 必须声明；
- `docs/config/nacos/DEFAULT_GROUP/common.yml`：Swagger 的 `license`、`licenseUrl`，与 POM 许可名称和地址一致。

修改清单后执行 `render`，**不要分别手改这些派生值**。

## 命令与验证顺序

```bash
# 只读一致性检查
./scripts/product-config.sh check

# 查询或更新版本；更新命令会自动 render + check
./scripts/product-config.sh get-component-version
./scripts/product-config.sh set-component-version <cloud-version>
./scripts/product-config.sh set-util-version <util-version>

# 手工修改清单的其他字段后渲染
./scripts/product-config.sh render
```

- `check` 依次校验:清单格式与中文注释、必填值与稳定编码(产品/组件编码不得含 `pro`/`community`/`commercial`/`enterprise`,展示名不得含发行版本词)、
  发行与授权组合(只允许 `community:open-source`、`commercial:commercial`)、同步保护路径、授权一致性、根 POM 坐标与名称、
  依赖父 POM 的 `revision` / `thinglinks-util.version` / `thinglinks-parent` 版本、SDK POM 的 `revision` 与 `thinglinks.license.root`、Swagger 许可;
  源码归档没有 `.git` 时也能运行。
- `render` 和两个版本更新命令使用 Git ref 写锁、原子替换和失败回滚，只能在 Git 工作区执行；不要并发运行，也不要删除活动进程持有的锁。
- 完整回归顺序：`scripts/tests/product-config-test.sh` → `scripts/product-config.sh check` → Maven 构建 → `git diff --check`。
- 同时升级 Util 时，先在 `thinglinks-util` 仓完成安装/发布，再更新 `THINGLINKS_UTIL_VERSION` 并构建 Cloud。

## MQ 路由

平台内部消息只走 **Kafka**；Topic 与 Consumer Group 是 `thinglinks-common` 的 `common/mq` 包里的**固定常量**，不由清单渲染：

| 常量类 | 内容 |
| --- | --- |
| `KafkaTopicConstant` | 业务 Topic `thinglinks-device-event`、`thinglinks-bridge-ingress`；broker/插件产生的 `mqtt.*`、`websocket.*`、`tcp.*` 事件 Topic |
| `KafkaConsumerGroupConstant` | `CID_THINGLINKS_BUS_MQTT` / `_BUS_TCP` / `_BUS_WS`、`_AUDIT`、`_DEVICE_EVENT_BRIDGE`、`_DEVICE_EVENT_RULE_TRIGGER`、`_BRIDGE_INGRESS` |

- 消费者直接引用这些常量（如 `@KafkaListener(groupId = KafkaConsumerGroupConstant.BUS_MQTT)`），改名就是改代码 + 迁移位点。
- 平台自身不再用 RocketMQ：WS 下行的跨节点投递改为「Redis 注册表定位 + 每节点一条 Redis Stream」
  （`thinglinks-websocket-ext` 的 `WsNodeRegistry` / `WsClusterPusher` / `WsStreamConsumer`，设备侧入口 `WsDeviceClusterHolder`）；
  WS 心跳只在持有连接的节点本地跟踪（`WsHeartbeatTracker`），不跨节点同步。
  Nacos 里的 `rocketmq.yml` 仍在模板中，但没有服务导入它；规则桥接里的 RocketMQ 是**用户配置的外部目标**，与平台路由无关。
- 改 Topic / Group 是运行标识迁移：所有生产者、消费者、外部集成（BifroMQ 事件插件产生 `mqtt.*`）和预创建的资源必须一起切换。
  先清点旧资源与消费位点，不要为「修复收不到消息」直接删除 Group 或重置 offset。
- 开源版 1.4.x 及以前曾由清单 `THINGLINKS_MQ_NAMESPACE` 派生 `ConsumerGroupConstant` / `BizMqRouteConstant`，并用 RocketMQ `BROADCASTING` 做 WS 广播；维护旧版时以 `main` 分支为准。

## 跨发行同步边界

只有两个发行版本：开源版（`community` / `open-source`）与商业版（`commercial` / `commercial`）。`enterprise`、`dual-license` 和 `LICENSE-COMMERCIAL` 已停用，`check` 会直接拒绝。

- **授权文件各自维护。** 每个仓库只有一个 `LICENSE`：开源版为未经修改的 Apache License 2.0 原文；商业版为《thinglinks 商业版许可协议》。开源版 monorepo 中的 Cloud 引用根目录 `../LICENSE`。
- **保护路径双向排除。** 源仓和目标仓清单中 `THINGLINKS_SYNC_PROTECTED_PATHS` 列出的路径都不参与同步：不覆盖目标仓的同名文件，也不把源仓的这些文件带进目标仓(这是同步约定,`product-config.sh` 本身不做同步)。
  `check` 实际强制的是:清单里的每个路径都必须存在、不得重复、必须是明确的相对路径;必须包含 `.thinglinks-product.env`、`LICENSE`(存在时)与 `THINGLINKS_LICENSE_FILE`;
  `README.md` / `README.zh-CN.md` / `README.ja.md` / `README.ko.md` / `licenses/README.md` / `NOTICE` 中**存在的**都必须列入。
  商业版清单另外列了 `CHANGELOG.md`、`changelogs`、`SUPPORT.md`、`CONTRIBUTING.md`、`.github/SECURITY.md`,但脚本不强制这几项
  (仓库 `docs/产品配置快捷操作.md` 写成「check 要求」,以脚本为准);开源版 Cloud 清单是清单、`../LICENSE`、四个 README 与 `changelogs`。
- **同步后先 render。** 代码同步后，在**目标仓**先执行 `render`，把同步带入的 POM 许可块改回目标仓的授权模型，再按“配置回归 → `check` → Maven 构建 → `git diff --check`”完成验证。
- **授权一致性。** `check` 校验 `LICENSE` 与授权模型一致：开源版须为 Apache License 2.0 原文（去 BOM、统一换行后比对 SHA-256），商业版首行须为「thinglinks 商业版许可协议」，且存在的 README 与 `licenses/README.md` 须引用该许可（中/英/日/韩任一写法）。
  扫描 README、`licenses/README.md`、`NOTICE`:开源版出现商业版许可名称或已停用名称即中止;商业版只拒绝已停用名称(`thinglinks 开源许可协议` / `Open Source License` 等与 `LICENSE-COMMERCIAL`),
  提到 Apache 等第三方许可不受影响。受管 POM 的许可块必须与授权模型逐项一致(商业版 `distribution=manual`、带 `comments`;开源版 `repo`、无 `comments`),其他 POM 不得声明 thinglinks 许可。
- Cloud 的 `check` 不扫描共享源码；共享代码和文档中不要写发行版本名称，发行差异只放在清单、授权文件和保护路径中。

## 部署与排障

`src/main/filters/config-*.properties` 不保存 Nacos/Seata 命名空间默认 UUID(`nacos.namespace=` / `seata.namespace=` 留空)；服务启动时环境变量优先于构建期占位值。Docker Compose 要求显式提供 `NACOS_NAMESPACE`、`SEATA_NAMESPACE`、Nacos 凭据和 Actuator 凭据（商业版另加 `THINGLINKS_INTERNAL_AUTH_SECRET`；开源版另加 `XXL_JOB_ACCESS_TOKEN`、`THINGLINKS_SECURITY_AES_KEY/IV`），先运行 `docker compose -f docker/docker-compose.yml config` 做变量展开检查。

- 商业版开发分支 compose 把 `NACOS_IP`、`NACOS_DISCOVERY_IP` 写死 `127.0.0.1`,`common.yml` 的 AES 密钥与 `XXL_JOB_ACCESS_TOKEN` 是空默认值 —— 容器里 `127.0.0.1` 指向容器自己,要自行覆盖。
  待合入:`hotfix/2026.12-deploy-templates`(`c98e23a50` 等)起 compose 从部署环境读取并强制 `NACOS_IP`、`NACOS_DISCOVERY_IP`、AES 密钥/IV、MySQL / TDengine 凭据、
  `BIFROMQ_API_SERVER`、`XXL_JOB_ACCESS_TOKEN`,执行器另要 `JOBS_IP`(`EXECUTOR_IP` 默认取 `NACOS_DISCOVERY_IP`),新增 `docker/.env.example`;
  服务镜像补装 `curl`、健康检查带 `ACTUATOR_USERNAME/PASSWORD`;`kafka.yml` 默认改为单节点 `127.0.0.1:19092`。
- 开源版 1.5.0 compose 中 `NACOS_IP` / `NACOS_DISCOVERY_IP` 用 `${…:-127.0.0.1}` 默认值;待合入:`fix/security-sync-from-pro` 起再强制 `THINGLINKS_INTERNAL_AUTH_SECRET`。

1. 先执行产品配置 `check`，确认 POM 版本与清单一致。
2. 核对进程实际收到的 `NACOS_NAMESPACE` / `SEATA_NAMESPACE`，以及 Nacos 地址和凭据；确认服务注册与配置拉取落在同一 Nacos 命名空间。
3. 按 `KafkaTopicConstant` / `KafkaConsumerGroupConstant` 核对 Kafka Topic、Group 和外部生产者配置；不要拿 Nacos 命名空间拼 MQ 路由。
4. WS 跨节点投递失败时查 Redis：注册表是否有该设备所在节点、目标节点的 Stream 是否有积压；不是查 MQ。
5. 商业版还要核对每个服务都拿到了同一把 `THINGLINKS_INTERNAL_AUTH_SECRET`（compose 已设为必填），见 `../security/internal-api-governance.md`。

---

> 核对基线 2026-12-19：清单、`scripts/product-config.sh`(两版逐字相同)、渲染与 MQ 部分对照商业版 `thinglinks-cloud-pro-datasource-column`（`feature/2026.12-feature-syncCode`,已合入授权规范化 `4a17b7a06`）与开源版 monorepo `feature/202612_v1.5`(已合入 `ef460ba1`)；
> 部署待合入项对照商业版 `hotfix/2026.12-deploy-templates` 与开源版 `fix/security-sync-from-pro`。

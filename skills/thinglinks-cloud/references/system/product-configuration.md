# 产品清单与发行版本(`.thinglinks-product.env`)

> 官网:[代码结构](https://thinglinks.mqttsnet.com/develop/architecture/project-structure.md)、[消息主题参考](https://thinglinks.mqttsnet.com/develop/reference/kafka-topic.md)、[配置体系](https://thinglinks.mqttsnet.com/develop/architecture/configuration.md)。本篇只写官网没有的代码细节。

Cloud 根目录的清单是产品身份、版本、发行与授权的**唯一写入口**(版本键 `THINGLINKS_COMPONENT_VERSION` / `THINGLINKS_UTIL_VERSION`);
不要从目录名、README 标题或 Maven 坐标推断。Nacos / Seata 命名空间是部署变量(`NACOS_NAMESPACE`、`SEATA_NAMESPACE`),两者不联动,也和 MQ 路由无关。

## 清单规则

- 只认 15 个登记键(`MANIFEST_KEYS`),多、少、重复都失败;每个键上方紧贴一行中文注释;含空格的值加双引号;不允许 `$(`、`${`、反引号、`;`、`|`、`&`、`<`、`>`。
- 纳入 Git,只放可公开元数据,不写密码、令牌、地址。产品 / 组件编码不含发行版本词,展示名也不含。

| 键 | 开源版(monorepo `thinglinks-cloud/`) | 商业版 |
| --- | --- | --- |
| 两个版本键 | `1.5.0` | `1.0.9` |
| `THINGLINKS_EDITION_CODE` / `_NAME_ZH` / `_NAME_EN` | `community` / 开源版 / `"Open Source"` | `commercial` / 商业版 / `Commercial` |
| `THINGLINKS_LICENSE_MODEL` / `_FILE` | `open-source` / `../LICENSE` | `commercial` / `LICENSE` |

## `render` 受管的目标(改清单后跑它,不要手改派生值)

- 根 `pom.xml` 的组件 `artifactId` 和名称;
- `thinglinks-dependencies-parent/pom.xml` 的 Cloud 版本与 Util 依赖版本;
- `thinglinks-sdk/pom.xml` 的版本与 `thinglinks.license.root`(开源版指向 `${maven.multiModuleProjectDirectory}/..`,靠 Cloud 根的 `.mvn/` 固定);
- 商业版 `bifromq-plugin/pom.xml` 的 `<revision>`,和 Cloud 同一个版本号;
- 上述 POM 的许可块(依赖父 POM、SDK POM 和商业版的插件 POM 必须声明);
- Nacos `common.yml` 的 Swagger `license` / `licenseUrl`。

```bash
./scripts/product-config.sh check                              # 只读;无 .git 的源码归档也能跑
./scripts/bump-version.sh <version>                             # 商业版发版号:插件和 cloud 一起改
./scripts/product-config.sh set-component-version <version>    # 商业版和上一条效果相同;开源版由根脚本调用
./scripts/product-config.sh set-util-version <version>         # 先在 util 安装/发布
./scripts/product-config.sh render                             # 手改其他字段后
```

`render` 与版本更新命令用 Git ref 写锁、原子替换和失败回滚,只能在 Git 工作区跑;不要并发,不要删活动进程持有的锁。
回归顺序:`scripts/tests/product-config-test.sh` → `check` → Maven 构建 → `git diff --check`。

## 跨发行同步

只有 `community:open-source` 与 `commercial:commercial` 两种组合;`enterprise`、`dual-license`、`LICENSE-COMMERCIAL` 已停用,`check` 直接拒绝。

- `THINGLINKS_SYNC_PROTECTED_PATHS` 里的路径**双向**不参与同步(是约定,脚本本身不做同步)。
  `check` 强制:路径存在、不重复、相对路径;必须含清单、`LICENSE`、授权文件;存在的四语 README、`licenses/README.md`、`NOTICE` 都要列入。
  仓库 `docs/产品配置快捷操作.md` 说 `SUPPORT.md`、`CONTRIBUTING.md`、`.github/SECURITY.md` 也由 `check` 强制,脚本并没有查。
- 同步后在**目标仓**先 `render`,把带过来的许可块改回来,再走回归顺序。
- 授权一致性:开源版 `LICENSE` 须是 Apache 2.0 原文(比对 SHA-256),商业版首行须为「thinglinks 商业版许可协议」,README 须引用对应许可;
  开源版文档出现商业许可名称即中止,两版都拒绝停用名称;受管 POM 许可块逐项匹配(商业版 `distribution=manual` 带 `comments`,开源版 `repo` 无),其他 POM 不得声明 thinglinks 许可。
- `check` 不扫共享源码:共享代码和文档里不要写发行版本名称。

## MQ 路由

内部消息只走 Kafka,Topic / Group 是 `thinglinks-common` `common/mq` 下的固定常量,**不由清单渲染**。
Kafka 关掉自动建主题时,商业版 1.0.9 要先建新增的 `mqtt.downlink.receipt.topic`、`mqtt.diagnostic.topic`、`mqtt.broker.control.topic`、`mqtt.metrics.topic`。

- `THINGLINKS_MQ_NAMESPACE`、`ConsumerGroupConstant` / `BizMqRouteConstant`、RocketMQ 广播只存在于开源版 1.4.x 及以前(`main`)。
- `rocketmq.yml` 仍在模板里但没有服务导入;规则桥接的 RocketMQ 是用户配置的外部目标。
- WS 跨节点投递走 Redis 注册表 + 每节点一条 Stream(`thinglinks-websocket-ext` 的 `WsNodeRegistry` / `WsClusterPusher` / `WsStreamConsumer`,设备侧 `WsDeviceClusterHolder`);
  投递失败查 Redis,不查 MQ。心跳只在持有连接的节点跟踪。
- 改 Topic / Group 是运行标识迁移(含 BifroMQ 插件产生的 `mqtt.*`):先清点位点,不要为「收不到消息」删 Group 或重置 offset。

`src/main/filters/config-*.properties` 的 `nacos.namespace`、`seata.namespace` 留空,环境变量优先。部署变量与 compose 差异见 [`../build-run.md`](../build-run.md)。

> 📌 **最后核对**:2026-12-25,商业版 `e791790da`(1.0.9)与开源版 `fa656ad7`(1.5.0),`product-config.sh` 对照商业版 `550b39fd4`(多了插件版本的渲染与检查);官网比对 2026-12-22。

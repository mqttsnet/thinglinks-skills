# 构建 / 运行 / 跨仓库

## 源码树与 skill 的对应

| 源码树 | 内容 | skill |
| --- | --- | --- |
| Cloud | broker / mqs / rule / link / video / ai / public 等 21 个一级模块 | `thinglinks-cloud`(本) |
| Util | `protocol-starter` / `groovy-engine-starter` / `thinglinks-core` / `thinglinks-cloud-starter` 等 | `thinglinks-util` |
| Web | Vue3 前端控制台 | `thinglinks-web` |
| Job | XXL-Job 调度中心(执行器仍在 cloud) | 本 skill 的 `system/job-scheduling.md` |
| BifroMQ 插件 | broker 侧认证 / ACL / 事件采集 | `bifromq-plugin` |

商业版是各自独立的 `*-pro` 仓;开源版 1.5.0 起是一个 monorepo,六个组件(cloud / job / bifromq-plugin / web / web-visualize / util)
版本统一,由根目录 `scripts/bump-version.sh` 编排。具体检出路径见 `thinglinks-workspace`。
检出目录名不是产品契约;产品身份、版本与同步边界以 Cloud 根目录 `.thinglinks-product.env` 为准,操作见 `system/product-configuration.md`。

## 本地启动

各模块 Spring Boot 主类继承 `common` 的 `ServerApplication`;服务注册/配置走 **Nacos**(29 个 dataId,模板在 `docs/config/nacos/DEFAULT_GROUP/`)。

| 模块 | 主类 | 端口 | 服务名 |
| --- | --- | --- | --- |
| gateway | `GatewayServerApplication` | 18760 | `thinglinks-gateway-server` |
| link | `LinkServerApplication` | 18782 | `thinglinks-link-server` |
| mqs | `MqsServerApplication` | 18784 | `thinglinks-mqs-server` |
| rule | `RuleServerApplication` | 18786 | `thinglinks-rule-server` |
| broker | `BrokerServerApplication` | 18790 | `thinglinks-broker-server` |

其他端口以 Nacos 中各服务 yml 的 `server.port` 为准(base 18764、oauth 18773、system 18778、generator 18780、tds 18788、view 18792、card 18794、video 18796、mobile 18798、ai 18800、
monitor 18762、sop-admin 18765、openapi 18766、sop-gateway 18750、执行器 18900/18910、调度中心 18767)。

**依赖中间件**:Nacos(配置/注册。**端口两个值都会遇到**:Maven filter 四个 profile 的默认都是 `nacos.port=8848`,而 `docker-compose` 用环境变量覆盖成 `NACOS_PORT: 18848` —— 连不上时先看这次是怎么起的)、Kafka(上行事件流、设备事件、桥接入站)、Redis(缓存/会话/指标,以及 WS 跨节点投递的注册表与 Stream)、TDengine(时序,扩展库也可换 ClickHouse / IoTDB)、BifroMQ(MQTT broker,外部固定地址客户端 `spring.http.serviceclient.bifromq-api.base-url`,默认 `…:18091`)、MySQL(元数据)。平台内部不再使用 RocketMQ(Nacos 里的 `rocketmq.yml` 无服务导入);RabbitMQ 也不用装(`rabbitmq.yml` 缺省 `enabled: true`,但两版都没有服务标 `@EnableRabbitmqStarter`)。部署必须显式提供 `NACOS_NAMESPACE` / `SEATA_NAMESPACE`。

**起法**:`cd docker && docker compose up -d` 一键拉全栈(`docker/docker-compose.yml`,先 `docker compose config` 检查必填变量);或 IDE 跑各模块主类 + 指向本地 Nacos。`SPRING_PROFILES_ACTIVE=test`。

**必须提供的环境变量**(缺了服务起不来,而不是运行时报错):

| 变量 | 谁要 | 说明 |
| --- | --- | --- |
| `THINGLINKS_INTERNAL_AUTH_SECRET` | 商业版网关 + 所有服务 | 服务间签名密钥,≥32 字符且各进程同一把(`openssl rand -hex 32`);以 `replace-with` 开头视为未配置。开源版待合入 `fix/security-sync-from-pro` 后同样必填 |
| `XXL_JOB_ACCESS_TOKEN` | 两个执行器 + 调度中心;base-server 调调度中心 API(定时消息)也用它(`thinglinks.http-service.job.access-token`) | 非空且两端相同;执行器为空直接拒绝启动 |
| `NACOS_NAMESPACE`、`SEATA_NAMESPACE`、Nacos 凭据 | 全部 | compose 用 `:?` 强制 |
| `ACTUATOR_USERNAME` / `_PASSWORD` | 引入 `thinglinks-common-config` 的全部服务 | `ActuatorSecurityConfig` 取不到就启动失败;compose 强制,健康检查用它 |
| `THINGLINKS_SECURITY_AES_KEY` / `_IV` | 全部 | 数据库敏感字段加解密,须与初始化数据库时一致。开源版 `common.yml` 无默认值、compose 强制;商业版 `common.yml` 是空默认值,开发分支 compose 未强制 |

商业版开发分支 compose 还把 `NACOS_IP` / `NACOS_DISCOVERY_IP` 写死 `127.0.0.1`;待合入 `hotfix/2026.12-deploy-templates` 后改为从部署环境读取并强制,
另外强制 AES、MySQL / TDengine 凭据、`BIFROMQ_API_SERVER`、`XXL_JOB_ACCESS_TOKEN`、执行器 `JOBS_IP`,模板见 `docker/.env.example`(细节见 `system/product-configuration.md`)。
新建员工不填密码时用 `THINGLINKS_DEFAULT_PASSWORD`,为空会报「系统默认密码未配置」(不影响启动)。

**新装环境的库**(开源版 1.5.0 / 商业版 1.0.9,2026-12-20 核对):

- TDengine 的库不随 MySQL 基线导入:`database.yml` 扩展库缺省连接指向 `thinglinks_ds_c_defaults`,它和租户 1 的 `thinglinks_extend_1` 要手工建,选项与 `tdengineCreateDatabaseOptions` 一致(必须 `precision 'ns'`,见 `thinglinks-util` 的 tds-extend-db);之后开通的企业由 system 自动建。
- 开源版 1.5.0 默认库基线 `docs/db/mysql/default/baseline/thinglinks_ds_c_defaults.sql` 还预置了状态 `05` 的「MqttsNet演示企业」(`483305815051076198`),租户基线却只有 `thinglinks_base_1.sql`。启动时 `loadSystemDataSource` 会为 05 / 15 状态的企业建连接池,库不存在时建池抛错(按代码推断,未实测)。新装时给它建空的 `thinglinks_base_483305815051076198`(TDengine 再建 `thinglinks_extend_483305815051076198`),或先改掉它的状态。商业版仓内没有全量初始化基线。

### 本地调试的 403(商业版)

商业版服务端口只接受网关或内部服务签名的请求:IDE 里起了 link,用 Swagger / Postman 直接打 `127.0.0.1:18782` 会得到
**403「请通过网关访问」** —— 这是预期行为,不是权限配置问题。

- 经网关访问:`http://127.0.0.1:18760/<服务前缀>/...`(如 `POST /link/device/page`),带登录令牌。
- 只起了一两个服务、确需直连:在**本机**该服务上设 `thinglinks.security.internal-auth.enabled=false`,
  或按 `security/internal-api-governance.md` 的脚本手工生成签名头。不要把关闭开关带进任何共享环境。
- `/actuator/**` 不需要签名(有独立 Basic 认证)。
- 经网关仍 403「无权访问该接口」是另一回事:新接口未登记权限,见 `system/gateway.md`。

## 编译

- 后端 **JDK 25**(两条线一致;开源版 1.4.x 及以前为 JDK 17);
- **先构建安装 Util 再构建 Cloud**:`com.mqttsnet.basic:*` 不在公开仓。商业版改了 `thinglinks-util-pro` 要先 `mvn install`,
  开源版在 monorepo 的 `thinglinks-util/` 下 `mvn install`;否则主库拉到的是旧 jar;
- 产品配置先跑 `scripts/tests/product-config-test.sh` + `scripts/product-config.sh check`;无 `.git` 的源码归档可执行后一个只读检查;
- 后端 `mvn clean package -P test`(或 `-P prod`);`mvn -pl <模块> test` 一定要带 `-am`;整库校验用 IDEA MCP `build_project`;
- **单元测试默认执行**,要跳过就显式加 `-DskipTests`。连真实 Nacos / TDengine / 外网的手动工具类
  (`CityParserTest` / `TDengineTest` / simple-sdk 示例)已由各模块 surefire `excludes` 排除,它们不是单测
  (部分 pom 注释仍写着「dependencies-parent 把 surefire 全局关掉了」,那是过时注释);
- 前端 `npx eslint --fix` + `npx eslint`。

## 跨仓库联动(改一处要同步)

- `DeviceActionTypeEnum`(`thinglinks-common` 的 `common/enums`;link-entity 里那份同名类已 `@Deprecated`、无引用,别改它)改 → bifromq-plugin `EventTypeEnum` + DBA 字典 SQL + rule 规则 JSON + mqs README 第 7 节(联动清单见 mqs README 第 11 节);
- Kafka topic / `BridgeMessageEnvelope` 改 → 见 `references/iot/extension-points.md`;
- util 的 `LampJacksonModule` / `SnowflakeIdUtil` / `MqttTopicMatcher` / `HttpServiceHeaderInterceptor` 是全局行为,改动影响所有下游(谨慎,细节见 `thinglinks-util` skill);
- 新增对外接口 → 资源维护里登记接口权限并写进数据库升级脚本(网关默认拒绝未登记接口,见 `system/gateway.md`)。

## XXL-Job 调度任务

执行器在 `thinglinks-support`,任务清单、令牌与排查见 `system/job-scheduling.md`。链路相关的 `flushAnyTenant*CacheJobHandler` **只做预热**;
版本发布失败重跑是独立任务 `flushProductVersionPublishRetryJobHandler`(调 `LinkJobHandlerFacade.retryProductVersionPublish(tenantId)`,
与缓存预热解耦,建议 2~5 分钟一次覆盖 1h 兜底窗口),机制见 `iot/product-version-publish.md`。

## 提交规范(本仓约定)

- **不自动 commit**(改完先展示,等用户分批指令;"继续/完成"≠ commit 授权);
- commit 信息 `type(scope): 描述` + 正文,**不加** `Co-Authored-By`;
- 代码里**不写任务规划标记**(v7 / P1 / P2.x / `@since vX PY` 等);
- 注释只写**读代码的人长期用得上**的内容(设计理由、约束、协议/版本事实);**不写**验证过程("实测/真机上炸过")、事故经过与时间点、变更史("原先/此前/迁移前")、验收或需求文档编号。"原先 X 导致 Y" 改写成 "不能 X,否则 Y";实测得到的事实去掉口吻、保留数据(版本号、量级);
- README/注释**不用 `§` 章节符号**(用 `1.`/`第 N 节`;引用外部标准 `RFC xxxx §Y` 例外);
- 移动目录用 `git mv`。

---

> 核对基线 2026-12-19:商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`,1.0.9)与开源版 monorepo `thinglinks`(`feature/202612_v1.5`,1.5.0);
> compose 待合入项对照商业版 `hotfix/2026.12-deploy-templates`、开源版 `fix/security-sync-from-pro`;「提交规范」是团队约定,代码仓里没有对应文件可核对。
> 「新装环境的库」与 RabbitMQ 一句 2026-12-20 复核:商业版 `2faf2f0bb`(`database.yml`、`rabbitmq.yml`、`docs/db/mysql/1.0.9/`)、开源版 `824e1c78`(两份 MySQL 基线、`DynamicDataSourceServiceImpl.loadSystemDataSource`)。

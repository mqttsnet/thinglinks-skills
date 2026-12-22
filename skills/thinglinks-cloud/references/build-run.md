# 构建 / 运行 / 跨仓库

> 官网:[代码结构](https://thinglinks.mqttsnet.com/develop/architecture/project-structure.md)、[启动后端](https://thinglinks.mqttsnet.com/deploy/local-backend.md)、[启动后端服务](https://thinglinks.mqttsnet.com/deploy/backend.md)、[初始化数据库](https://thinglinks.mqttsnet.com/deploy/database.md)。本篇只写官网没有的代码细节。

## 源码树与 skill

| 源码树 | skill |
| --- | --- |
| Cloud(21 个一级模块;开源版 1.4.x 是 20 个,无 ai) | `thinglinks-cloud` |
| Util(`com.mqttsnet.basic.*`:`ContextUtil`、插件、starter,**不在 Cloud 源码树里**) | `thinglinks-util` |
| Web / BifroMQ 插件 | `thinglinks-web` / `bifromq-plugin` |
| Job 调度中心(执行器在 cloud) | `system/job-scheduling.md` |

检出目录名不是产品契约,路径见 `thinglinks-workspace`,产品身份见 `system/product-configuration.md`。

## 构建

- JDK 25(开源版 1.4.x 及以前 JDK 17)。改了 util 先 `mvn install`,否则 Cloud 用旧 jar。
- `mvn -pl <模块> test` 一定带 `-am`;整库校验用 IDEA MCP `build_project`。
- **单元测试默认执行**。连真实 Nacos / TDengine / 外网的手动类(`CityParserTest`、`TDengineTest`、simple-sdk 示例)已被各模块 surefire `excludes`;
  部分 pom 注释仍说 surefire 被全局关掉,是过时注释。
- 前端 `npx eslint --fix` + `npx eslint`。

## 运行时的版本差异

- 启动必填(缺了起不来):`NACOS_*`、`SEATA_NAMESPACE`、`ACTUATOR_USERNAME/PASSWORD`(引 `thinglinks-common-config` 的服务)、
  `XXL_JOB_ACCESS_TOKEN`(执行器;base-server 调调度中心 API 也用它)、`THINGLINKS_SECURITY_AES_KEY/IV`。
- `THINGLINKS_INTERNAL_AUTH_SECRET`:商业版网关和所有服务必填,≥32 字符、同一把,`replace-with` 开头视为未配置。
- AES:两版 compose 都强制提供 key 与 IV,缺了不启动。
- `NACOS_IP` / `NACOS_DISCOVERY_IP`:商业版 compose 必填;开源版默认 `127.0.0.1`,跨机部署要改。起之前先 `docker compose -f docker/docker-compose.yml config`。
- Nacos 端口两个值都会遇到:Maven filter 默认 `8848`,compose 用 `NACOS_PORT: 18848`。

## 本地调试的 403(商业版)

IDE 起了服务后用 Swagger / Postman 直打服务端口得到 **403「请通过网关访问」**,是预期行为。

- 走网关 `http://127.0.0.1:18760/<服务前缀>/...` 并带令牌。
- 确需直连:在**本机**该服务设 `thinglinks.security.internal-auth.enabled=false`(别带进共享环境),或按 `security/internal-api-governance.md` 的脚本生成签名头。
- 经网关 403「无权访问该接口」是另一回事:接口没登记,见 `system/gateway.md`。

## 跨仓库联动

- 改 `DeviceActionTypeEnum`(`thinglinks-common` 的 `common/enums`;link-entity 里同名类已 `@Deprecated`,别改它)→ bifromq-plugin `EventTypeEnum` + 字典 SQL + rule 规则 JSON + mqs README 第 7 节(清单见其第 11 节)。
- 改 Kafka topic / `BridgeMessageEnvelope` 是跨服务与外部消费方的契约,字段只增不改,见官网[消息主题参考](https://thinglinks.mqttsnet.com/develop/reference/kafka-topic.md)。
- util 的 `LampJacksonModule`、`SnowflakeIdUtil`、`MqttTopicMatcher`、`HttpServiceHeaderInterceptor` 是全局行为,改动影响所有下游。
- 新增对外接口 → 资源维护登记并写进升级脚本。

## 提交规范(团队约定,代码仓无对应文件)

- **不自动 commit**:改完先展示,等分批指令;「继续 / 完成」不等于授权。
- `type(scope): 描述` + 正文,**不加** `Co-Authored-By`。
- 代码里不写任务规划标记(v7 / P1 / `@since vX PY`);注释只写长期有用的设计理由和约束,不写验证过程、事故经过、变更史、需求编号(「原先 X 导致 Y」改成「不能 X,否则 Y」)。
- README / 注释不用 `§`(引用 RFC 章节例外)。移动目录用 `git mv`。

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19/20(两版);官网比对 2026-12-22。

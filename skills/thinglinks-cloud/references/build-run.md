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
- **单元测试默认执行**。连真实环境的手动类由 surefire `excludes` 排除(`TDengineTest`,开源版还有 `CityParserTest`);simple-sdk 的联调用例没配环境变量时自动跳过。
- 前端 `npx eslint --fix` + `npx eslint`。

## 运行时的版本差异

- 启动必填(缺了起不来):`NACOS_*`、`SEATA_NAMESPACE`(商业版可不填)、`ACTUATOR_USERNAME/PASSWORD`(引 `thinglinks-common-config` 的服务)、
  `XXL_JOB_ACCESS_TOKEN`(执行器;base-server 调调度中心 API 也用它)、`THINGLINKS_SECURITY_AES_KEY/IV`。
- 商业版 1.0.9 另需 `THINGLINKS_BROKER_TOKEN`,和 BifroMQ 插件的 `brokerToken` 相同;不填时服务能起,但设备全部连不上(link 日志 `[device-access] 没有配置平台和 BifroMQ 的通讯密钥`)。服务间签名由 AES 密钥算出,所以**所有服务的 AES 密钥必须一致**。
- 商业版的 Nacos 模板只留部署时要填的项,环境变量见 `docker/.env.example`。模板里没有的键(登录限制、代理层数等)已有默认值,不要从旧环境抄回来。
- AES:两版 compose 都强制提供 key 与 IV,缺了不启动。
- `NACOS_IP` / `NACOS_DISCOVERY_IP`:商业版 compose 必填;开源版默认 `127.0.0.1`,跨机部署要改。起之前先 `docker compose -f docker/docker-compose.yml config`。
- Nacos 端口:商业版统一是 `18848`;开源版 Maven filter 默认 `8848`,compose 用 `18848`。

## 本地调试的 403(商业版)

IDE 起了服务后用 Swagger / Postman 直打服务端口得到 **403「请通过网关访问」**,是预期行为。

- 走网关 `http://127.0.0.1:18760/<服务前缀>/...` 并带令牌。
- 内部接口用它的业务入口或单元测试验证,没有关闭签名的开关。
- 经网关 403「无权访问该接口」是另一回事:接口没登记,见 `system/gateway.md`。

## 跨仓库联动

- 改 `DeviceActionTypeEnum`(`thinglinks-common` 的 `common/enums`;开源版 link-entity 里还有同名旧类,别改它)→ BifroMQ 插件的事件类型 + 字典 SQL + rule 规则 JSON + mqs README 第 7 节(清单见其第 11 节)。
- 改 Kafka topic / `BridgeMessageEnvelope` 是跨服务与外部消费方的契约,字段只增不改,见官网[消息主题参考](https://thinglinks.mqttsnet.com/develop/reference/kafka-topic.md)。
- util 的 `LampJacksonModule`、`SnowflakeIdUtil`、`MqttTopicMatcher`、`HttpServiceHeaderInterceptor` 是全局行为,改动影响所有下游。

注释、验证和提交的要求见 [coding-rules.md](coding-rules.md)。

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

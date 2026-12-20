# 系统基础架构 + 部署双实现

ThingLinks 云端是多模块工程(两条线当前都是 21 个一级模块,含 `thinglinks-ai`),**系统基础**(网关/认证/系统/基础业务)与 **IoT**、**视频**并列。
共享基建(租户上下文、DB 插件、Sa-Token 基类、HTTP Interface 透传)在 `thinglinks-util`(`com.mqttsnet.basic.*`,见 `thinglinks-util` skill),
**不在 Cloud 源码树里**:商业版是独立仓 `thinglinks-util-pro`;开源版 1.5.0 起源码在 monorepo 的 `thinglinks-util/` 目录,
两条线都要先 `mvn install` util 再构建 Cloud。

## 系统基础模块

| 模块 | 职责 |
| --- | --- |
| `thinglinks-gateway`(server/biz) | 响应式 WebFlux 网关:认证、路由、限流、CORS、灰度;商业版还负责给转发请求签名(见 `gateway.md`) |
| `thinglinks-sop-gateway-server`(gateway 子模块) | 独立**开放平台**网关(SOP,ISV 签名,Dubbo 泛化调用 openapi,18750;平台网关不路由到它,见 `open-platform.md`) |
| `thinglinks-sop-admin` / `thinglinks-openapi` / `thinglinks-sdk` | 开放平台管理端(18765)/ 北向 `@Open` 实现(18766,Dubbo 提供方)/ ISV 用的 Java 客户端 |
| `thinglinks-oauth` | 登录/登出/令牌/验证码/注册、切换企业与机构、权限码查询(Sa-Token,见 `auth.md`) |
| `thinglinks-system` | **平台级 `Def*` 实体**:租户、用户、客户端、应用/资源(菜单+API)、字典、区域、登录日志、数据源配置、MCP 凭证、会话撤销(`UserSessionService`);细节见 `platform-admin.md` |
| `thinglinks-base` | **租户级 `Base*` 业务**:组织/部门、员工、岗位、角色+资源关系、字典、参数、文件、消息/通知/模板、操作日志;细节见 `platform-admin.md` |
| `thinglinks-public/thinglinks-common` | 共享属性/常量/缓存 key、`IgnoreProperties`(网关访问名单)、Kafka Topic/Group 常量、会话版本 `UserSessionVersion`、`ResourcePermissions`、商业版签名工具 `InternalAuthToken` / `InternalAuthRequestInterceptor` |
| `thinglinks-public/thinglinks-common-config` | 全局异常、Web 配置、日志切面、**actuator Basic 认证**(`ActuatorSecurityConfig`,缺 `ACTUATOR_USERNAME/PASSWORD` 启动失败);引入它的 server 同时带上 sa-token-ext |
| `thinglinks-public/thinglinks-login-user-facade` / `-file-sdk` / `-model` | 从请求头还原登录用户(`@LoginUser`)/ 业务附件 `Appendix` 读写 / 通用 VO、枚举、常量 |
| `thinglinks-public/thinglinks-sa-token-ext` | 下游入口:`HeaderThreadLocalInterceptor`(请求头 → `ContextUtil`);商业版 `InternalAuthFilter` 校验服务间签名 |
| `thinglinks-public/thinglinks-datasource-config` / `-tenant-datasource-init` / `-data-scope-sdk` | Mybatis 租户列与数据权限插件、动态数据源与租户建库、行级数据范围(见 `multi-tenant.md`) |
| `thinglinks-public/thinglinks-websocket-ext` | WS 握手鉴权(`WebSocketAuthGuard`)与集群推送(Redis 注册表 + Stream) |
| `thinglinks-support`(monitor-server / base-executor / iot-executor) | Spring Boot Admin 监控;XXL-Job 执行器(平台侧 base-executor,IoT/视频 iot-executor;调度中心在独立工程,见 `job-scheduling.md`) |

> `Def*`(system,全局身份)vs `Base*`(base,租户内投影)的关系见 `multi-tenant.md`。

## 部署双实现(boot vs cloud)—— 与 IoT 下行 Facade 同一范式

base/oauth/system 的 `-facade` 各拆 3 个 Maven 子模块:
- **`-api`**:纯接口(如 `DefUserFacade extends LoadService`)。
- **`-boot-impl`**:单体部署 —— impl 直接调本地 `@Service`(进程内)。
- **`-cloud-impl`**:微服务部署 —— impl 委托 **`*Api` 客户端** + fallback。
  两条线当前都是 Spring HTTP Interface(开源版 1.4.x 及以前是 OpenFeign),写法见 `service-rpc.md`。

两个 impl **注册同一个 Spring bean 名**(如 `@Service(EchoApi.DEF_USER_ID_CLASS)`),调用方与部署无关,每种部署只打包其中一个 impl jar。
例 `DefUserFacade.findAllUserId()`:boot 直调 `defUserService`,cloud 调 `defUserApi`(**`@Autowired @Lazy` 注入,否则 gateway 启不来**)。
网关 server 依赖 base/system 的 `*-cloud-impl`(gateway-biz 依赖 oauth-cloud-impl),故网关总是通过 HTTP 访问它们。

部署形态也决定商业版的服务间签名:微服务模式(`thinglinks.webmvc.header=true`,`common.yml` 默认)装配签名与校验;单体没有服务间 HTTP 调用,不装配。
网关自己的配置写 `webmvc.header: false`,且排除了 sa-token-ext,签名由 `GatewayInternalAuthConfig` 单独装配。

> 与设备下行 `DeviceDownlinkFacade`(见 `../iot/downlink-command.md`)是**同一套 Facade 双实现机制**。

## ⚠️ 反幻觉

- 共享基建在 `thinglinks-util`(`com.mqttsnet.basic.*`),不在 Cloud 源码树 —— 找 `ContextUtil`、`LampTenantLineInnerInterceptor`、`HttpServiceHeaderInterceptor` 去那边;
  `HeaderThreadLocalInterceptor`、`MybatisAutoConfiguration`、`DsThreadProcessor` 则在本仓 `thinglinks-public`。
- 一接口两实现、同 bean 名,按部署只上一个;别假设只有一个实现类。
- 类名/行号随版本演进,核对真实代码。

---

> 核对基线 2026-12-19:商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)与开源版 monorepo `feature/202612_v1.5`,一级模块清单(21 个)一致;
> 系统基础模块两版源码只差商业版服务间签名(开源版待合入 `fix/security-sync-from-pro`)。

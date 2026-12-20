# 安全基线(硬性指标)

跨工程红线检查表:写码/评审/发版前逐条核。每条都是 **MUST / 禁止**,违反即阻断,不是建议。

## 1. 凭证与密钥

- [ ] **禁止**硬编码口令/密钥/token 进源码与配置模板;模板一律中性占位符(`your-mysql-password` 风格,见 SKILL 第 6 节)
- [ ] **禁止**把本机环境值提交进入库的本地模板:cloud `src/main/filters/config-dev.properties`、web `.env.development` 只保留 `127.0.0.1` 与默认值
- [ ] 真实凭证进过 git 历史 = 已泄露,**必须轮换**;删文件/改库存救不了历史。从示例配置或 SQL 里照抄过的口令、密钥同样视为已公开,升级时轮换
- [ ] 设备密钥、SIP 认证密码等敏感字段**加密落库**(如 AES),禁止明文存储
- [ ] 服务间签名密钥 `THINGLINKS_INTERNAL_AUTH_SECRET`(商业版):网关与所有服务用同一把,≥32 字符,不得用示例占位值;轮换走 `secondary-secret` 三步法,每步全部服务生效后再做下一步
- [ ] 调度中心与执行器必须配置一致且非空的 `XXL_JOB_ACCESS_TOKEN`;空令牌时执行器拒绝启动、调度中心拒绝调度 API

## 2. 多租户隔离(平台最高红线)

- [ ] 数据访问必须带租户上下文(DATASOURCE_COLUMN 动态库 + `created_org_id` 租户列),新表必须含租户列
- [ ] 动态数据源必须 `strict: true`:目标库不存在即报错,**禁止静默回落 primary**——跨租户串库是最高严重级缺陷
- [ ] clientId / deviceIdentification 解析租户必须取**真实租户**,禁止硬编码 `@1` / 默认租户兜底

## 3. 鉴权与越权

- [ ] 对外端点默认过网关 Sa-Token 鉴权;放行白名单必须显式声明并经评审
- [ ] 网关对**未登记的接口默认拒绝**:新增后端接口必须同步登记资源与接口权限(开源版见 cloud `docs/接口权限配置规范.md`);不得为了让接口能通而把它加进放行表
- [ ] 下游上下文(租户、用户、员工)只能来自网关**已验证的身份**,禁止信任客户端自带的同名 header;商业版服务端口只接受网关或内部服务签名的请求(`X-Thinglinks-Internal-Auth`)。无论哪个版本,服务端口与 `/inner/**` 都不得对公网开放
- [ ] 账号禁用、员工离职、授权变更必须让已有会话失效(会话版本校验),不能只改库
- [ ] 设备 connect / publish / subscribe 必过 BifroMQ ACL;ACL 校验异常一律 **DENY(fail-closed)**,禁止 fail-open
- [ ] 权限以**后端校验为准**;前端 `v-hasPermission` / `v-hasAnyPermission` 只是体验层,不得作为唯一关卡
- [ ] 数据范围:员工没有所属机构时按本人过滤,树形/聚合查询同样要套数据范围,禁止"查不到机构就放开全部"
- [ ] AnyUser / AnyTenant / Open 类端点与公开分享是高危面:新增必须说明暴露原因、返回字段最小化与限流/校验手段
- [ ] 能改变平台行为的运维操作(规则脚本保存与在线调试等)必须校验运营权限;禁止新增绕过业务链路直接往总线/Kafka 注入消息的手工接口

## 4. 注入与输入校验

- [ ] SQL 一律 MyBatis 参数绑定,**禁止字符串拼接**;生产保持 wall filter 与 `isBlockAttack` 开启
- [ ] 上行 topic / payload / 设备标识入库或路由前校验合法性;非法与乱码 topic **安全拒绝**,不放行不崩溃
- [ ] Groovy 规则脚本只可来自可信配置面(控制台/北向),执行必须有超时与资源边界;禁止执行外部来源脚本
- [ ] 脚本可用类型走白名单(商业版 util 1.0.9 起;开源版 1.5.0 尚未合入,移植在 `fix/security-sync-from-pro`):补充类型只能通过 `thinglinks.groovy.engine.security.allowed-types` 并经评审;文件、网络、进程、反射、类加载、脚本引擎类即使配置了也无效,不要尝试绕过

## 5. 传输与存储加密

- [ ] 协议报文按 `cipherFlag` 走 SM4/AES 加解密 + SHA256 `dataSign` 验签;**验签失败拒绝处理**,不降级
- [ ] 生产对外流量 TLS;MySQL / Redis / TDengine / MQTT 端口**不裸暴露公网**(内网或防火墙白名单)

## 6. 日志与信息泄露

- [ ] **禁止**日志输出口令、token、含凭证的完整 URL(TAOS URL 内嵌密码是典型反例);异常日志只打必要上下文
- [ ] 高 TPS 链路(上行/事件/发送回调)的成功日志降 `debug`,防日志洪峰
- [ ] 对外错误响应统一错误码,**不回传堆栈**、SQL、内部路径

## 7. 运维面加固

- [ ] 生产 `p6spy: false`
- [ ] Druid 监控页:强口令 + IP 白名单 + `reset-enable: false`;Actuator 端点必须鉴权(服务间签名对 `/actuator/**` 豁免,靠 Actuator 自身的 Basic 认证),管理端口不对公网开放
- [ ] 网关与开放平台网关**自身**的 `/actuator/**` 同样要 Basic 认证(网关基于 WebFlux,不走业务服务的 `ActuatorSecurityConfig`;商业版 `hotfix/2026.12-gateway-actuator-auth`、开源版 `fix/gateway-hotfix-from-pro` 合入前,经网关 `/api` 前缀即可匿名访问,部署层必须挡住);不开放 shutdown 端点,停机用进程信号 + `server.shutdown: GRACEFUL`
- [ ] 令牌只经请求头或 URL 参数传递;同一域名部署多个前端时关闭 Sa-Token 读 Cookie(`sa-token.is-read-cookie=false`,待合入商业版 `hotfix/2026.12-gateway-tenant-init`、开源版 `fix/gateway-hotfix-from-pro`),否则旧 Cookie 与请求头令牌冲突被网关以 400 拒绝
- [ ] 容器编排里的 Nacos 地址、中间件口令、AES 密钥等一律从部署环境注入,不写死 `127.0.0.1` 或示例值(待合入 `hotfix/2026.12-deploy-templates` 起改为必填变量)
- [ ] 连接池 `removeAbandoned` 只是泄漏**兜底**,出现 abandon 日志必须修代码根因(借连接未归还)
- [ ] OTA 升级包必须带签名校验字段(`sign_method`:MD5/SHA256),下发前校验完整性

---

> 使用方式:改动涉及哪组就核哪组;评审/发版前全表过一遍。各机制的实现细节见对应工程 skill(`thinglinks-cloud` / `bifromq-plugin` / `thinglinks-util` / `thinglinks-web`)。
> 标注"商业版"的条目在开源版尚未合入时,开源版部署要靠网络隔离等手段兜住同一风险。最后核对 2026-12-19。

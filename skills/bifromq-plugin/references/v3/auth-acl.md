# 认证与 ACL

**只适用于开源版(BifroMQ 3.3.5)**;商业版看 [v4](../v4/plugin.md)。

> 官网:[Topic 访问控制](https://thinglinks.mqttsnet.com/develop/mqtt/acl.md)、[BifroMQ 插件](https://thinglinks.mqttsnet.com/develop/extend/bifromq-plugin.md)。本篇只写官网没有的代码细节。

类 `BifromqAuthProviderPluginAuthProvider`(BifroMQ 3.3.5 `IAuthProvider`):`auth(MQTT3AuthData)`、`auth(MQTT5AuthData)`、
`extendedAuth`、废弃的 `check(ClientInfo, MQTTAction)`(`checkPermission` 走 SPI 默认实现包装它)。

## 认证

- 只有 2xx 且 `certificationResult=true` 放行。超时、网络错误、非 2xx、空体、解析失败一律拒绝,原因记为「认证服务无响应」。
- **所有拒绝原因在设备侧长一样**(MQTT 3.1.1 返回码 5,MQTT 5 原因码 `0x87`),包括乱填的 clientId。看 Link 日志 `设备认证失败: …` 区分。
- OkHttp 快速失败:连接 2s、读 3s、写 2s、整体 10s、不重试、只用 HTTP/1.1。
- 成功后写入属性 `deviceInfo`、`aclRule`;`userId` = 设备标识。ACL 从这里读,事件插件会把 `aclRule` 带进 Kafka 消息体。

## MQTT 5 增强认证:不支持

平台不支持带 Authentication Method 的 CONNECT,客户端用账号密码或证书。改 `extendedAuth` 时一律返回 `NotAuthorized`,不要留占位的成功返回。

## ACL 判定与缓存(代码细节)

- 缓存键 `clientId|动作|归一化 topic`,**不含 `tenantId`**,所以 clientId 必须全局唯一(平台生成的 `雪花@租户` 满足)。
- 元数据里**有适用规则但没有 Topic 匹配 → 直接拒绝,不回退 HTTP**;规则列表缺失、为空、没有适用动作、解析/匹配抛错才走 HTTP。
  只有 200 允许,网络失败记状态 `-1`。占位符键见 util `TopicPlaceholders`。
- **拒绝结果也缓存**,包括 HTTP 失败造成的拒绝:Link 短暂不可用,这个键会一直被拒到过期。
- `refreshAfterWrite` 只是配置字段,builder 没有应用;`invalidateAclCache(clientId)` 无人调用。规则变化只靠过期。
- `acl.enabled`:打包的 `config.yaml` 是 `false`,Java 字段默认是 `true`(覆盖配置给了 `acl` 却没写 `enabled` 时)。

## 线程与错误语义

- `auth-worker`:core = 核数×50,max = 核数×200,队列 10000,`CallerRunsPolicy`。打满后会在 broker 线程或 OkHttp 线程上跑,
  不保证脱离事件循环。OkHttp dispatcher 上限 10000,单主机 5000。
- `check()` 异常完成时 SPI 默认包装成 `CheckResult.Error`,而 3.3.5 的 `ByPassPermCheckError` 默认 `true`。
  **保留 `.exceptionally(e -> false)`,不要在 `check()` 里同步抛异常**(broker 对 Error 的处理需对照 3.3.5 验证)。

## 改动与测试

- 日志不写 clientId 以外的认证信息:用户名、证书、`attrsMap`、增强认证数据都不要打。
- 没有自动化测试:`auth-provider/src/test` 是 `main()` 脚本和 JMH,`mvn test` 什么都没验证。
  手工至少覆盖:认证超时/非 2xx/false、无匹配拒绝、非 200 与超时、ACL 关闭、租户白名单、Link 故障期间的拒绝缓存。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19/20(开源版 `feature/202612_v1.5`),官网比对 2026-12-22。

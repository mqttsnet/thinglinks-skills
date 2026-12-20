# IoT 运行时调试

## 设备连接与 ACL

连接认证和 ACL 预加载是两件事:
- `authClient` 决定设备是否合法;先看 `certificationResult`。
- ACL 在 BifroMQ 认证插件的 `check` 里判:插件默认 `acl.enabled: false`(不校验);开启后先用连接时随认证结果下发的规则本地匹配,没有适用规则才回退 `clientAclValidation`,结果在插件内缓存(打包配置 10 分钟)。详见 `acl-topic-match.md`。
- 连接阶段 ACL 拉取失败可降级为空列表,不应否决已认证成功的设备。
- ACL 缓存读列表时用 typed-list helper;不要靠 `instanceof List` 直接信任 Redis 反序列化结果。

排查顺序:
1. `clientId` 是否形如 `{deviceSnowflake}@{tenantId}`,`ContextUtil` 是否设置租户。
2. 设备缓存/DB 是否能查到,`username/password/authMode/status` 是否通过。
3. 插件是否开启 ACL、租户是否在白名单;ACL 规则是否存在,topic pattern 是否带前导 `/`;刚改过规则时插件缓存可能还没过期。
4. Redis ACL list 反序列化异常时,回源 DB 并记录 key/field。

## 命令调试闭环

命令下发与响应要按同一设备和 topic 对齐:
- 下发 topic:`/{version}/devices/{deviceId}/command`,payload `msgType=cloudReq`(由调用方填,`CommandIssueRequestParam.msgType` 必填,平台不改写)。
- 响应 topic:`/{version}/devices/{deviceId}/commandResponse`,payload 约定 `msgType=deviceRsp`(平台不校验),体内**原样带回 cloudReq 的 `commandIdentification`**(这是关联键,不是 `head.mid`)与 `errCode`。
- 子设备命令的下发与响应 topic 都是父网关的;下发记录挂子设备,响应记录挂 topic 上的网关,两条靠 `commandIdentification` 对上。经 ThingLinks Edge 网关时现状对不上(Edge 拒收该字段、回执填 `head.mid`),按 [edge-integration.md](edge-integration.md) 的人工对齐办法查。
- `device_command` 记录下发(0)、响应(1)、OTA(2);响应记录 `errCode==0` 才是 SUCCESS,缺 `errCode` 记 FAILURE。调试台历史(`debugHistory`)只取 0/1,可按设备 / topic(在 content / remark 里模糊匹配)过滤,默认 100 条、上限 500 条。OTA 下发不走 `DeviceDownlinkFacade`,记录类型是 2,见 `downlink-command.md`。
- 原始 MQTT 调试报文记录 `{topic,payload}`,结构化命令记录实际 cloudReq 与 topic,不要为展示字段随意加列。

## 路由和运行时定位

- 先核对前端实际调用、controller mapping、内部客户端接口 path 三者,再改路径。
- `/inner/**` 只能服务间调用;经网关直测应失败。**不要再靠「直连服务端口」直测**:商业版服务端口只接受网关或内部服务签名(`X-Thinglinks-Internal-Auth`)的请求,无签名一律 403「请通过网关访问」(`/actuator/**` 除外);开源版 1.5.0 尚未合入签名。要验证内部接口,走调用它的业务入口(如 `issueCommands` → `/inner/deviceDownlinkOpen/dispatch`)或跑该模块的单测。
- 服务间调用自己 403:核对两端 `THINGLINKS_INTERNAL_AUTH_SECRET` 是否一致、时钟偏差是否超过 `max-clock-skew`(默认 5m)、目标服务名是否在 `thinglinks.security.internal-auth.signed-services` 内;拒绝日志前缀 `[internal-auth]`。签名细节与本地排障办法见 [../security/internal-api-governance.md](../security/internal-api-governance.md)。
- BifroMQ 认证 / ACL 插件的 `baseUrl` 必须指向**网关**(默认 `http://127.0.0.1:18760` + `/link/anyTenant/deviceOpen/...`);改成直连 link 端口在商业版上会全部 403,表现为设备全部连不上。
- TDengine 时间戳是 19 位纳秒;前端毫秒时间要转换。
- 上行脚本调试只验证转换结果;运行时是否命中还要看渠道、设备绑定版本、topic pattern。调试端点默认关闭(`THINGLINKS_SCRIPT_DEBUG_ENABLED=false`),403「当前环境未开启脚本在线调试」不是权限配错,见 `rule-script.md` 与 [../system/auth.md](../system/auth.md)(`OperationsAccess`)。
- 手工投 Kafka / 灌总线报文的测试端点(`/mqs/kafka/**`、`/mqs/bus/test/**`)已删除,别再按它们排查。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)link / mqs / broker / public、`bifromq-plugin-pro` 认证插件,与开源版 `thinglinks`(`feature/202612_v1.5`);两版差异只有商业版服务端口的内部签名。

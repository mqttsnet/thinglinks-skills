# BifroMQ 部署、集群与升级

> 官网:[部署 MQTT 服务](https://thinglinks.mqttsnet.com/deploy/bifromq.md)、[升级](https://thinglinks.mqttsnet.com/deploy/upgrade.md)。部署步骤看官网;适用版本见 [plugin.md](plugin.md) 开头。

> 可直接用的文件在 `bifromq-plugin/bifromq-platform-plugin/deploy/`(`Dockerfile`、`docker-compose.yml`、`nginx.conf`、`standalone.yml`、`log4j2.xml`、`health.sh`),端口、内存和证书的要求写在各文件注释里。本篇只列必须遵守的和容易配错的。

## 必须遵守

- **两个插件一起部署**。`bifromq-guard-plugin` 保证主插件缺失、加载失败或配置写错时 BifroMQ 拒绝启动。官方镜像自带的演示插件要删掉(`Dockerfile` 已处理)。
- **节点端口只给 Nginx 访问**。管理接口 18091 只在内网开放,给 Nginx、平台和**其他节点**访问:节点启动时要靠它确认自己上次的登记已清掉。前面没有 Nginx 时,把 `enableProxyProtocol` 和 `enableClientAddressHeader` 都改成 `false`(4.0.1 默认打开)。
- JVM 参数必须带 `-Dsetting_provide_init_value=true`,否则租户第一次读取参数时用的是 BifroMQ 自己的初始值,平台下发的额度不能马上生效。仓内 compose 已设置,用别的方式部署要自己加。
- 内存:`SoftMaxHeapSize` 约为 `Xmx` 的 70%,不设时堆占用偏高会让 BifroMQ 主动断开设备;容器内存不小于 `Xmx` + `MaxDirectMemorySize` + 700 MB。
- 保留 `standalone.yml` 里 `distServiceConfig`、`inboxServiceConfig`、`retainServiceConfig` 的写缓冲设置(每个 32 MB、写满就落盘)。用 BifroMQ 默认值的话,这部分堆外内存最坏约 1.8 GB,运行几小时后可能超过容器上限被系统结束。
- `data` 目录用持久磁盘,按敏感数据管理。
- 停止等待时间设 90 秒(compose 的 `stop_grace_period`),不用 `kill -9`:停机时要先把主副本和工作交给其他节点。
- Kafka 用 4.1.2 及以上(4.0 系列用 4.0.2)。更早的 4.0 / 4.1 版本有 KAFKA-19888 缺陷,消费组可能停住,重启 Kafka 才恢复。

## 配置

只读 `conf/standalone.yml` 的 `thinglinks` 段(目录可用系统属性 `CONF_DIR` 改),没有打包的 `config.yaml`,也没有合并覆盖。字符串支持 `${环境变量:默认值}`。

| 项 | 说明 |
| --- | --- |
| `platform.baseUrl`、`kafka.bootstrapServers` | 必填,缺了启动失败。`baseUrl` 填网关 |
| `platform.brokerToken` | 必须和平台 `common.yml` 的 `thinglinks.security.device-access.broker-token` 一致,**两边都要配**。插件漏配或配错时,平台返回 401,插件当成平台故障:所有设备都登录不了,收到「服务不可用」。平台漏配时,规则和租户参数同步不了。仓内 compose 漏配会直接报错;用别的方式部署时插件只告警、照常启动 |
| `acl.mode` | 三种方式的含义见 [plugin.md](plugin.md)。**不写时按 `enforce` 处理**,没有配置规则的产品会被全部拒绝;仓内样例写的是 `observe` |
| 其余可选项 | 见仓内 README「可选的配置」,用到再加 |

容易配错:

- 4.x 不认识 3.x 的 `mqttServerConfig`,写了也不报错,端口和证书会失效;要写在 `mqttServiceConfig.server` 下。
- 三个类名:`authProviderFQN` = `…bifromq.auth.PlatformAuthProvider`、`resourceThrottlerFQN` = `…bifromq.tenant.PlatformResourceThrottler`、`settingProviderFQN` = `…bifromq.tenant.PlatformSettingProvider`(前缀 `com.mqttsnet.thinglinks`)。事件采集不用登记。
- Nginx 和 BifroMQ 的 PROXY 协议要同时打开或同时关闭。`nginx.conf` 需要 Nginx 1.27.3 以上。
- 多台服务器时固定 `rpcConfig.port`,节点之间放行 8899(TCP 和 UDP)、8900 和 18091(TCP)。

## 从 3.x 升级

- **使用新的数据目录**:3.x 的会话、离线消息和保留消息不能沿用,旧目录留着回退用。
- 平台、插件和 BifroMQ 停机一起升级,平台侧步骤见官网升级页,商业版还有 cloud 仓 `docs/db/mysql/1.0.9/README.md`。平台只需填两项:`BIFROMQ_API_SERVER`(管理接口地址)和 `THINGLINKS_BROKER_TOKEN`(和插件的 `brokerToken` 相同)。
- 升级前确认有没有设备或 Edge 用 `ws://`、`wss://` 连接,有的话打开 Nginx 的 8080 端口。
- 端口打开后约 1 分钟再放设备进来。至少检查:错误密码连不上、两个插件都已加载、正确账号能收发、下发命令和踢设备下线都生效。

## 停机与故障

仓内 README 有三个节点在一台机器上的实测数据。设计时要考虑:

- 设备要检查订阅结果,失败时重试,否则会在线却收不到命令。
- **节点启动约需多等 10 秒**(`StaleRegistration`),等其他节点清掉它上次的登记再加入。没清掉就加入时,设备能登录,发布和订阅却没有响应;插件每 10 秒自检一次,发现后约 1 分钟自动重启。
- 正常停机几秒内完成,登录不受影响,订阅可能有一两秒失败;切换瞬间可能丢少量离线消息。日志出现「停机前还有 … 份数据的主副本没有交出去」说明没有交接成功。
- 节点崩溃时,整个集群有十几到三十秒不能登录,之后自动恢复。
- 停节点期间,设备可能重发没收到确认的上行,平台会存两条相同的数据。
- 升级时一次只停一个节点,等它恢复、设备重连完成再停下一个。

## 看节点状态

- `mqtt.metrics.topic` 里 `kind` 为 `nodeLive` 的消息每 10 秒一条,`problems` 是节点自己判断出的问题,代码和级别见接口约定 3.3。容易看错的几个:
  - `SERVER_BUSY`:会话数据暂时处理不过来,有设备登录被拒。偶尔出现是注意级别,重启节点时正常;断断续续满 5 分钟为严重,查磁盘速度和节点数量。
  - `STALE_MEMBER`、`PUBLISH_BLOCKED`:退出节点的登记没清理、发布没有响应。同时严重时节点会自动重启。
  - `EVENTS_DROPPED`:看 `dataDropped`。它大于 0 才是丢了设备数据、上下线、命令回执或指标;`eventsDropped` 是总数,包含诊断、心跳、订阅这类次要事件。
- `INBOX_TRANSIENT_ERROR` 是会话正在切换到其他节点,重启节点时常见,设备重试即可,只记在 `disconnects` 里。
- 断开原因看 `recentDisconnects`(最近一小时,带设备样本),错误详情看 `recentErrors`。
- 节点停了就发不出消息,要由平台按「没有上报」判断。
- 单个节点的 `online` 不代表连在这个节点上的设备数,要看 `connections`。
- `spillBytes` 持续大于 0 说明 Kafka 不可用。

还没有验证过的,不要当成已支持的结论告诉用户:多台服务器组成的集群、长时间压测、amd64 镜像。

---

> 📌 **最后核对**:2026-12-25,商业版 cloud 仓提交 `e791790da`(BifroMQ 4.0.1-incubating);Kafka 缺陷对照 Apache 官方记录。

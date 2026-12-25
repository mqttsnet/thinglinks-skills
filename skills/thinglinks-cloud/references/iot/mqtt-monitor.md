# MQTT 额度、运行指标与节点提醒(平台侧)

**只适用于商业版 1.0.9 + BifroMQ 4.x 插件。** 开源版 1.5.0 没有这些表、接口和消费者。插件怎么执行额度、上报什么、问题代码的含义,见 [plugin.md](../../../bifromq-plugin/references/v4/plugin.md) 和 [deploy.md](../../../bifromq-plugin/references/v4/deploy.md)「看节点状态」。

代码在 link 的 `mqttbroker/` 包;表都在**默认库**(`def_` 开头),不在租户库。

## 额度

- 接口 `/mqttTenantLimit`(仅平台方企业)→ `MqttTenantLimitServiceImpl` → `def_tenant_mqtt_limit`,修改记录在 `def_tenant_mqtt_limit_log`。各项范围在 `MqttLimitItemEnum`,要和插件一致。
- `tenant_id = 0` 是全局默认。租户字段为空 = 沿用默认;明确不限制的记在 `unlimited_items`;最大连接数 0 = 禁止连接。
- 插件拉取 `/anyTenant/deviceOpen/tenantPolicies`,只有版本号变了才替换。保存时 `def_mqtt_version` 的 `tenant_policy` 加一并发 Kafka 通知。⚠️ **直接改表不加版本号,插件不会用新值**;该表的两行初始数据不能删,否则保存额度、ACL 会失败。

## 指标从哪来

```
插件 → Kafka mqtt.metrics.topic → mqs MqttMetricsConsumer
  → /inner/deviceOpen/saveMqttMetrics → MqttMetricsServiceImpl.save
```

| `kind` | 存哪 | 保留 |
| --- | --- | --- |
| `tenant` | `def_tenant_mqtt_minute`(租户 + 节点 + 分钟)→ 汇总 `def_tenant_mqtt_hour` | 3 天 / 2 年 |
| `node` | `def_mqtt_node_minute` | 30 天 |
| `nodeLive`(10 秒) | 只在 Redis | 5 分钟 |

- 定时器在 link-server(`MqttMetricsScheduler`、`MqttAlertScheduler`),不在调度中心:汇总 10 分钟一次,清理每小时一次,提醒检查每分钟一次。日志 `[mqtt-metrics]`、`[mqtt-alert]`。
- 缓存键构造类在 common `cache/link/mqtt`:`MqttUsageCacheKeyBuilder`(一分钟的各租户用量)、`MqttUsageLatestCacheKeyBuilder`(最近是哪一分钟,3 分钟过期后改查库)、`MqttNodeLiveCacheKeyBuilder`、`MqttLateHoursCacheKeyBuilder`(迟到数据,要重新汇总的小时)。
- 查询:`/mqttMonitor`(平台方看全部)、`/mqttUsage`(租户只看自己,不收租户参数)。

## 提醒

`MqttAlertServiceImpl` 发站内信。租户类(连接数、保留消息数达 80% 或用满,发布过快持续丢弃)发给该租户管理员;节点类(6 分钟没上报、事件积压或丢数据、节点上报的严重问题)发给平台管理员。

平台消费积压也会提醒平台管理员(`consume_lag`):`KafkaConsumerLagReader` 每分钟查设备数据、命令回执、指标、场景联动、数据桥接等消费组,最早一条等待超过 5 分钟就提醒。先查 mqs、rule 和时序库是否正常,再考虑加实例;设备数据主题的分区数不能少于 mqs 实例数。

状态存 `def_mqtt_alert`,**同一问题只在出现、加重、恢复时各发一次**。没收到时先看这里有没有行,再看日志「企业没有启用的管理员」。额度降到 75% 以下才算恢复。

## 资产统计的消息量

`/dashboardStats/topologySummary`、`assetStatsDetails` 读上面的分钟表和小时表(`DashboardStatsServiceImpl` → `countMessages`),mqs / broker 的 Redis 计数已删。所以:

- 只含 MQTT 设备;下行是送到设备的全部消息,不只是命令。
- 升级前没有数据;按分钟查只有近 3 天。
- `DashboardStatsServiceImpl` **不能加事务**,否则切不到默认库。

## 容易误判

- 全部为 0 或不再更新:先查 mqs 和 Kafka,所有节点同时「没有上报」多半是平台这边。
- 自己写 SQL 时,`tenant_id = 0` 是全平台合计,要排除;`online`、`retained` 要把同一分钟各节点相加。

---

> 📌 **最后核对**:2026-12-25,商业版 `e791790da`(1.0.9);开源版 `fa656ad7` 已确认没有。

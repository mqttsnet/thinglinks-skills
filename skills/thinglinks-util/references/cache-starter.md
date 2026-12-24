# 缓存与锁(cache-starter)

> 官网:[缓存](https://thinglinks.mqttsnet.com/develop/backend/cache.md)、[异步、锁与事务](https://thinglinks.mqttsnet.com/develop/backend/async-lock-transaction.md)。本篇只写官网没有的代码细节。

包 `com.mqttsnet.basic.cache`。

## 计数器的过期时间

Redis 后端(`BaseRedis`,两条线开发分支):`incr(CacheKey)` 只在键**没有过期时间**时设置 TTL(Lua 脚本 `INCR_SCRIPT`),
要滑动窗口得自己再 `expire`。`incrBy`、`decr`、`decrBy`、`incrByFloat`、`hIncrBy` 仍每次重设。
已发布的开源版 1.4.0、商业版 1.0.8(util 1.0.8.3)的 `incr` 也每次重设,持续调用时键永不过期(场景联动冷却与防抖受影响)。
官网仍写 `incr` 每次重设并标注适用于 1.5.0 和 1.0.9,与开发分支代码不一致。

## Caffeine 不是等价后端

`publish` 只告警不发;Set / ZSet 等多个方法未实现,可能返回 `null` 或空值;`CaffeineDistributedLock` 只在本 JVM 生效,
并忽略传入的 `expire`。

## cache-aside:`cache.utils.CachePlusUtil`

| 数据 | 普通 key | Hash field | 存储 |
| --- | --- | --- | --- |
| 单对象 | `getOrLoad` | `hGetOrLoad` | 框架默认多态序列化 |
| `List<E>` | `getOrLoadList` | `hGetOrLoadList` | 纯 JSON + `elementClass` |

- 同一 key/field 不要混用两类 API。List 解析失败会调 loader 并以纯 JSON 回填;loader 异常返回空 List。
- `cacheNullValues=true` 时空 List 写成 `[]`。普通 key 能命中;**Hash 版按「非空集合」判命中,`[]` 仍会回源**,不能靠它防穿透。
- `hGetOrLoad` 的 null 哨兵直接返回 `Optional.empty()`,不再回源。

## 锁实现

默认 TTL 5000ms、重试 5 次、间隔 500ms(`DistributedLock` 常量)。`RedisDistributedLock` 不是 Redisson:`SET NX` + UUID + Lua 删除;
token 存在单个 `ThreadLocal`,嵌套加锁会互相覆盖。`tryLockAndRun` 对业务异常的 `LockRunResult` 分类在两种后端不同。

---

> 📌 **最后核对**:2026-12-22,`incr` 系列对照两条线开发分支 `BaseRedis`;其余代码核对 2026-12-19/20。

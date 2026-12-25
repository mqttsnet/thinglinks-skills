# 缓存与锁(cache-starter)

> 官网:[缓存](https://thinglinks.mqttsnet.com/develop/backend/cache.md)、[异步、锁与事务](https://thinglinks.mqttsnet.com/develop/backend/async-lock-transaction.md)。本篇只写官网没有的代码细节。

包 `com.mqttsnet.basic.cache`。

## 过期时间

- `BaseRedis.incr(CacheKey)` 只在键**没有过期时间**时设 TTL;`incrBy`、`decr`、`hIncrBy`、`incrementCounter` 每次重设。
  已发布的 1.4.0 / 1.0.8 里 `incr` 也每次重设。
- Hash 的 TTL 是整个键的:`hSet(CacheHashKey)` 每写一个字段就重设;`hMSet` 不设,要自己 `expire`。
  `hGetAll(key, loader)` 回源后,商业版按 `CacheKey` 设 TTL,开源版 1.5.0 不设(键不会过期)。

## Caffeine 不是等价后端

`publish` 只告警不发;Set / ZSet 等多个方法返回 `null` 或空值;`CaffeineDistributedLock` 只在本 JVM 生效,忽略 `expire`。

## cache-aside:`cache.utils.CachePlusUtil`

| 数据 | 普通 key | Hash field | 存储 |
| --- | --- | --- | --- |
| 单对象 | `getOrLoad` | `hGetOrLoad` | 框架默认多态序列化 |
| `List<E>` | `getOrLoadList` | `hGetOrLoadList` | 纯 JSON + `elementClass` |

- 同一 key/field 不要混用两类 API。List 解析失败会调 loader 并以纯 JSON 回填;loader 异常返回空 List。
- `cacheNullValues=true` 时空 List 写成 `[]`。普通 key 能命中;**Hash 版按「非空集合」判命中,`[]` 仍会回源**,不能靠它防穿透。
- `hGetOrLoad` 的 null 哨兵直接返回 `Optional.empty()`,不再回源。
- 商业版缓存对象里的密码、密钥字段要标 `@EncryptedInJson`,见 [core-utils](core-utils.md)。

## 锁实现

默认 TTL 5000ms、重试 5 次、间隔 500ms(`DistributedLock` 常量)。`RedisDistributedLock` 不是 Redisson:`SET NX` + UUID + Lua 删除。
类注释写的看门狗和可重入都不存在:执行超过 `expire` 锁就失效,同一个 key 不能重入(Caffeine 后端可以)。

- 商业版 1.0.9:可以嵌套**不同** key;`tryLockAndRun` 的业务异常原样抛出,`LockRunResult` 失败只表示没抢到锁。
- 开源版 1.5.0:嵌套加锁时令牌互相覆盖;带返回值的 `tryLockAndRun` 吞掉业务异常,Redis 后端的结果和没抢到锁一样。

商业版 `RedisAutoConfigure.lettuceDeadConnectionDetection` 让 Redis 主机断电后约 20 秒重连(仅 Linux);自己再设 `socketOptions` 会覆盖它。

---

> 📌 **最后核对**:2026-12-25,商业版 util `0fd2965`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22(`incr` 部分 2026-12-25)。

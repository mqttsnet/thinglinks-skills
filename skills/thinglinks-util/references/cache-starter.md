# 缓存与锁(cache-starter)

包 `com.mqttsnet.basic.cache`。配置前缀 `thinglinks.cache`，默认后端为 `REDIS`；`CAFFEINE` 只适合单机开发、测试或演示。

## 后端边界

| 能力 | Redis | Caffeine |
| --- | --- | --- |
| KV / 基础计数 | 跨节点 | 单 JVM |
| Pub/Sub | 支持 | `publish` 仅告警并 no-op |
| Set / ZSet 等 Redis 结构 | 支持 | 多个方法未实现，可能返回 `null`/空值 |
| 锁 | Redis `SET NX` + 固定 TTL | 本地 `ReentrantLock` |

**计数器的 TTL 会顺延**(Redis 后端，util 1.0.7 ~ 1.0.9 与开源版 1.5.0 开发分支，2026-12-20 核对 `BaseRedis`)：`incr` / `incrBy` 传 `CacheKey` 时每次调用都按该 key 的 TTL 重新 `expire`。拿它做「N 秒内最多一次」或固定窗口计数，只要调用间隔小于 N 就永不过期(场景联动的冷却与防抖就受此影响)。待合入的修复(商业版 util `hotfix/2026.12-rule-trigger-ttl` `f4bbb54`，开源版 `fix/rule-trigger-ttl` `c8b22ca1`)起，`incr` 只在键没有过期时间时才设置，要滑动窗口得自己再 `expire`；`incrBy` 未改，仍会顺延。`hGetAll(key, loader)` 相反：回源写入不设 TTL，要自己补，且只应在真正回源后补。

不要把后端切换理解为完整语义兼容。依赖 Pub/Sub、Redis 数据结构或跨节点互斥时必须使用 Redis。

## Typed cache-aside

入口 `com.mqttsnet.basic.cache.utils.CachePlusUtil`。

| 数据 | 普通 key | Hash field | 存储格式 |
| --- | --- | --- | --- |
| 单对象 | `getOrLoad` | `hGetOrLoad` | 框架默认多态序列化 |
| `List<E>` | `getOrLoadList` | `hGetOrLoadList` | 纯 JSON + `elementClass` |

同一 key/field 不得混用单对象与 List API。List 解析旧格式或损坏数据失败时会调用 loader，并以纯 JSON 回填；loader 异常时返回空 List。

`cacheNullValues=true` 时 List API 写入 JSON `[]`。普通 key 读取 `[]` 会命中；Hash 版当前用“非空集合”判断命中，因此缓存 `[]` 仍会回源，不能依赖它完成 Hash 空列表防穿透。

`hGetOrLoad` 的 null 哨兵会直接返回 `Optional.empty()`，不会再次回源。

## 锁语义

- 默认 TTL 5000ms，重试 5 次，间隔 500ms(`DistributedLock.TIMEOUT_MILLIS` / `RETRY_TIMES` / `SLEEP_MILLIS`)。
- `RedisDistributedLock` 不是 Redisson：没有看门狗、自动续期或可重入保证；释放使用 UUID 比值 + Lua 删除。
- Redis token 只有一个 `ThreadLocal` 值，同线程嵌套持有多把锁会覆盖 token，避免这种调用方式。
- `CaffeineDistributedLock` 只在当前 JVM 生效，并忽略调用方传入的 `expire`。
- 有返回值的 `tryLockAndRun` 在 Redis 与 Caffeine 对业务异常的 `LockRunResult` 分类不同，调用方不要把结果码当成跨后端一致协议。

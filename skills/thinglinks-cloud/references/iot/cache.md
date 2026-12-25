# 缓存(设备 / 产品 / 物模型 / ACL)

> 官网:[缓存](https://thinglinks.mqttsnet.com/develop/backend/cache.md)、[产品、物模型与版本机制](https://thinglinks.mqttsnet.com/develop/business/iot/thing-model.md)。本篇只写官网没有的代码细节。

统一入口 `LinkCacheDataHelper`(`thinglinks-link-biz/.../cache/helper`,mqs / rule / ai / card / video 直接依赖)。Redis read-through,回源经 `*CacheService`(`@DS(BASE_TENANT)`);租户取 `ContextUtil`,**线程没有租户上下文会读错 key**。物模型另有进程内 L1(Caffeine)。

## 常用方法

| 方法 | 说明 |
| --- | --- |
| `getDeviceCacheVO(deviceIdOrClientId)` / `getProductCacheVO` | 设备标识或 clientId 都行 |
| `resolveProductModelByVersionNo(productId, versionNo)` | 版本为空返空并 warn,**不隐式回退**;调用方按 `boundProductVersionNo ?: previousFullVersionNo ?: activeVersionNo` 选 |
| `resolveProtocolType(productId, versionNo)` | 下行选通道用 |
| `getDeviceAclRules(productId, deviceId)` | Redis Hash |
| `setDeviceActionCacheVO` / `getDeviceActionCacheVO` | 设备动作池(Sorted Set,24h,score 微秒;商业版每台只留最近 200 条),给场景联动的动作触发(`DeviceActionTriggerPolicy`)读;**不是影子** |

mqs handler 取设备:商业版用 [`UplinkMessageVerifier.open`](protocol-envelope.md) 返回的 `device()`,开源版用 `AbstractMessageHandler.resolveDeviceCache`。

## 字段

缓存对象**带凭证**(`password`、密钥);商业版标了 `@EncryptedInJson`,Redis 里是密文,从 helper 取出来是明文。规则脚本拿到的 `device` 是 `ScriptBindingAssembler` 另组的 DTO,不含 password。

- `DeviceCacheVO`:`boundProductVersionNo`(决定脚本 / 物模型 / 影子)、`authMode`、`certSerialNumber`(商业版另有 `clientCertFingerprint`)、`signKey` / `encryptKey` / `encryptVector` / `encryptMethod`、`connectStatus`、`nodeType`(0 普通 / 1 网关 / 2 子设备)、`gatewayId`、`tenantId`。
- `ProductCacheVO`:`activeVersionNo`、`previousFullVersionNo`(**非空 = 灰度中**;新建设备、导入、遥测版本回退、脚本里 `productModel` 解析回退时优先于 active)、`protocolType`、`productType`,商业版另有 `securityPolicy`(报文安全策略)。
- `ProductModelCacheVO.services[]` 只含启用服务。脚本里取属性写 `?.get("properties")*.propertyCode`(写 `?.properties*.propertyCode` 在 Groovy 5 报错,见 `rule-script.md`)。

## key / TTL / 失效

key 拼法(`CacheKeyBuilder`):`[前缀:][租户ID:][模块:]表[:字段][:值类型][:业务值]`,租户在模块前面。

| 缓存 | key(省略前缀、租户) | TTL | 失效 |
| --- | --- | --- | --- |
| 设备 | `link:def_device:id:obj:{deviceId 或 clientId}`(两条) | 72h | `DeviceInfoUpdatedEventListener` 重写两条;`DeviceCacheEvictListener`(删除、改绑);CA 吊销:商业版 `CaRevokedListener`,开源版 `CaRevokedCacheEvictListener` |
| 产品 | `link:def_product:id:obj:{productIdentification}` | 24h | `ProductCacheEvictListener`(删除、切指针、回滚);`ProductCacheRefreshListener`(编辑后刷新) |
| 物模型 | `link:def_product_model:id:obj:{productIdentification}:{versionNo}` | 7d;L1 500 条 / 10min | 快照不可变;loader 返 null 不写 L1 |
| ACL | Hash `link:def_device_acl_rule:id:obj:{productIdentification}`,field 设备标识 | 7d | `evictAclCacheByProduct` / `evictAclCacheByDevice` |

- `DeviceRebindEvent`:FULL 发布按本批设备标识失效;灰度 / 手动切换 / 回滚只带产品标识,会失效**该产品全部设备**。
- 商业版让设备下线统一用 `DeviceDisconnector`:**先 `evictCache` 再断开**,反过来设备会用旧缓存重连成功。
- 预热任务 `flushAnyTenant{Device,Product,ProductModel}CacheJobHandler`;物模型只预热 active 版本(灰度态加稳定版)。
- ACL 读用 `hGetOrLoadList`,解析失败(如旧的带 `@class` 的值)回源覆写,可自愈。商业版靠修改计数防止回源时写回旧规则,清 ACL 缓存只用 `evictAclCacheBy*`,直接删键不会加计数。

---

> 📌 **最后核对**:2026-12-25,商业版 `32ff0c7c9`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

# 缓存(设备 / 产品 / 物模型)

统一入口 `LinkCacheDataHelper`(`thinglinks-link-biz/.../cache/helper`;mqs / rule / ai / card / video 直接依赖它读同一份 Redis)。Redis read-through(`CachePlusUtil.getOrLoad`),回源经各域 `*CacheService`(类上 `@DS(BASE_TENANT)`)切租户库;key 里带的租户取自 `ContextUtil`,线程上没有租户上下文时会读错 key。物模型另有一层进程内 L1(Caffeine)挡在 Redis 前面。两版一致。

## LinkCacheDataHelper 方法(返回 Optional)

| 方法 | 返回 |
| --- | --- |
| `getDeviceCacheVO(deviceIdOrClientId)` | `Optional<DeviceCacheVO>`(传 deviceId 或 clientId 都行) |
| `getProductCacheVO(productIdentification)` | `Optional<ProductCacheVO>` |
| `resolveProductModelByVersionNo(productId, versionNo)` | `Optional<ProductModelCacheVO>`(`versionNo` 为空直接返空 + warn,**不隐式回退**,调用方自己按 `boundProductVersionNo ?: previousFullVersionNo ?: activeVersionNo` 选) |
| `resolveProtocolType(productId, versionNo)` | `Optional<String>` |
| `getDeviceAclRules(productId, deviceId)` | `List<DeviceAclRuleCacheVO>`(Redis Hash) |
| `setDeviceActionCacheVO` / `getDeviceActionCacheVO` | 设备动作池(Redis Sorted Set,24h,score = 微秒时间戳):`DeviceActionServiceImpl.saveDeviceAction` 落库成功且设备缓存存在时写,场景联动的设备动作触发(`DeviceActionTriggerPolicy`)读;**不是影子**。写入方见 [device-product-admin.md](device-product-admin.md)「设备动作记录」(除 PUBLISH 外所有设备事件、手动断开、状态同步任务、桥接外部入站) |

handler 里优先 `source.getDeviceCacheVO()`(上行已透传),缺失再 helper;`AbstractMessageHandler.resolveDeviceCache(source, deviceId)` 封装了回退 —— 透传缓存的设备标识必须等于 topic 里的 deviceId 才复用,否则按 deviceId 重取。

> 设备影子不在 Redis:影子读的是时序库各列最新值,见 `device-data.md`。`def_device_data_collection_pool` 只剩常量,已无写入方。

## DeviceCacheVO 关键字段(`cache.vo.device`)

> 缓存对象本身**带凭证**(`password`、密钥);规则脚本拿到的 `device` 是 `ScriptBindingAssembler` 另组的 DTO,不含 password(见 `rule-script.md`)。

`deviceIdentification`、`productIdentification`、`boundProductVersionNo`(**设备绑定版本,决定命中哪个脚本/物模型/影子**)、`clientId`、`userName`/`password`、`authMode`(0 账号/1 证书)、`certSerialNumber`、`appId`、`signKey`、`encryptKey`、`encryptVector`、`encryptMethod`(0 明文/1 SM4/2 AES)、`fwVersion`/`swVersion`、`deviceStatus`、`connectStatus`、`nodeType`(0 普通/1 网关/2 子设备)、`gatewayId`、`tenantId`。

## ProductCacheVO 关键字段(`cache.vo.product`)

`productIdentification`、`activeVersionNo`(**产品当前激活版本**)、`previousFullVersionNo`(**灰度期稳定版,非空=灰度中**;晋升/回滚后置空)、`protocolType`(默认 MQTT)、`dataFormat`(默认 JSON)、`productType`(0 其他/1 普通/2 网关)、`productStatus`、`tenantId`。

> `previousFullVersionNo`(镜像自 `product.previous_full_version_no`)是灰度路由兜底:**新建设备 / 批量导入 / 遥测无绑定版本回退**时,灰度态下绑/读它(稳定版)而非 `activeVersionNo`(灰度版),避免未入灰度组的存量设备落到灰度超表。转正/回滚由 `ProductManager.clearPreviousFullVersion` 显式 `SET NULL` 置空(`updateById` NOT_NULL 策略写不掉 null)。消费方:`DeviceServiceImpl`(新建)、`DeviceEasyExcelServiceImpl`(导入)、mqs `DeviceDataProcessingServiceImpl`(遥测版本回退 + 异步回写绑定版本)、`InboundScriptTransformer`(只用于脚本里 `productModel` 的解析回退 —— 脚本命中本身要求设备有绑定版本,见 `rule-script.md`)。设置/清空见 `iot/product-version-publish.md`。

## ProductModelCacheVO + 嵌套(物模型,给脚本 `productModel`)

`ProductModelCacheVO{ productIdentification, activeVersionNo, ..., services: List<ProductServiceParamVO> }`
- `ProductServiceParamVO{ serviceCode, serviceName, serviceType, serviceStatus(0 启用/1 停用), properties: List<ProductPropertyParamVO>, commands: List<ProductCommandParamVO> }`
- `ProductPropertyParamVO{ propertyCode, propertyName, datatype, enumlist, unit, method(R/RW/RE/RWE), required(0/1), min/max/step/maxlength }`
- `ProductCommandParamVO{ commandCode, commandName, requests, responses }`

> 脚本里:`productModel?.services?.find{ it.serviceCode == sc }?.get("properties")*.propertyCode`。不要写 `?.properties*.propertyCode`,脚本拿到的是 Map,Groovy 5 下会报错(见 `rule-script.md`)。

## Redis key / TTL / 失效

| 缓存 | key 格式 | TTL | 失效触发 |
| --- | --- | --- | --- |
| 设备 | `{prefix}:{tenantId}:link:def_device:id:obj:{deviceId或clientId}`(同一设备两条 key) | 72h | 重建:`DeviceInfoUpdatedEventListener`(AFTER_COMMIT 异步;新增、编辑、导入、子设备注册等写路径发 `DeviceInfoUpdatedEvent`,按设备标识重写两条 key);删除:`DeviceCacheEvictListener`(AFTER_COMMIT)`onDeviceDeleted` + `onDeviceRebind`(`DeviceRebindEvent`:`switchBoundProductVersion` 切版本 / 发布期改绑 / 回滚);CA 吊销 `CaRevokedCacheEvictListener` |
| 产品 | `{prefix}:{tenantId}:link:def_product:id:obj:{productIdentification}` | 24h | 删除:`ProductCacheEvictListener`(AFTER_COMMIT;删产品、发布切指针、回滚);重建:`ProductCacheRefreshListener`(编辑产品基础信息后异步刷新) |
| 物模型(按版本) | `{prefix}:{tenantId}:link:def_product_model:id:obj:{productIdentification}:{versionNo}` | 7d(进程内 L1:最多 500 条、写后 10min 过期) | 版本快照不可变 → 预热 `activeVersionNo`(灰度态额外暖 `previousFullVersionNo` 稳定版),其余历史版本首读 read-through 回源;loader 返 null 不写 L1(未发布的版本不会被本地缓存成空) |
| ACL 规则 | Hash `{prefix}:{tenantId}:link:def_device_acl_rule:id:obj:{productIdentification}`,field=`{deviceIdentification}` | 7d | 产品/设备 ACL 变更时按产品 DEL(`evictAclCacheByProduct`)或按设备 HDEL(`evictAclCacheByDevice`) |

> key 拼法是 util `CacheKeyBuilder`:`[前缀:][租户ID:][模块:]表[:字段][:值类型][:业务值]`,前缀取 Nacos `common.yml` 的 `cachePrefix`(模板值 `lc`)。按 key 查 Redis 时租户在模块前面,不要写成 `link:...:{tenantId}`。
> 全租户预热任务:iot-executor `LinkJob` 的 `flushAnyTenantDeviceCacheJobHandler` / `flushAnyTenantProductCacheJobHandler` / `flushAnyTenantProductModelCacheJobHandler`(物模型只预热各产品当前激活版本,灰度态加稳定版),清单见 `../system/job-scheduling.md`。
> 物模型按**版本号**缓存 = 灰度路由核心:旧版本设备永远读旧快照。快照转缓存时只保留**启用**的服务(`ProductSnapshotConverter.toModelCacheVO`)。编辑服务 / 属性 / 命令只改草稿,`ProductCacheRefreshListener` 会顺手重新预热当前激活版本,但快照内容不变。`ProductModelCacheService.refreshProductModelCache` 在灰度态(`previousFullVersionNo` 非空且 ≠ active)对稳定版也做预热(尽力而为,失败不影响 active 刷新),因稳定设备 + 新设备都绑稳定版。
> `DeviceRebindEvent`(`device.event`,源 `DeviceRebindEventSource{productIdentification, deviceIdentifications, toVersion, contextMap}`)由改绑方法发出:FULL 发布走 `bulkRebindByIds`,按本批设备标识发;灰度发布 / `switchBoundProductVersion`(`bulkRebindByIdentificationsIncludingSubDevices`,会连带子设备)与回滚(`bulkRebindByProductAndVersion`)只带产品标识 → 监听器查出该产品下全部设备逐个失效。`contextMap` 复原租户上下文,避免 `@DS(BASE_TENANT)` 切错库。

ACL 缓存读取用 typed-list helper `hGetOrLoadList`;解析失败(比如旧的带 `@class` 的值)会回源 DB 并覆写,可自愈。连接认证成功后 ACL 预加载失败可降级为空列表,真正授权仍由 `clientAclValidation` 判定。

---

> 📌 **最后核对**:2026-12-19(脚本取属性的写法 2026-12-20 修正),商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`)link / mqs / public(cache key)与 `thinglinks-util-pro` 的 `CacheKeyBuilder` / `CachePlusUtil`;开源版 `thinglinks`(`feature/202612_v1.5`)对应源码相同。

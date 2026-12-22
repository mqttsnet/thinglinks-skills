# 物联卡(thinglinks-card):代码结构与运营商接口

> 官网:[物联卡](https://thinglinks.mqttsnet.com/guide/iot-card.md)。本篇只写官网没有的代码细节。

服务 `thinglinks-card-server`,端口 18794,网关 `/card`。两版代码逐文件相同。卡服务与设备链路无关:`CardFacade` 是空接口,`card_sim_device`(卡 ↔ 设备)只有本服务 CRUD 读写、不校验设备、控制台没有页面;没有任何定时任务。

## 表与接口

- `card_channel_info`:运营商账号,`operator_type` 1 移动 / 2 电信 / 3 联通,`status` **0 启用** / 1 停用。凭据列按敏感数据对待,不进导出与日志。
- `card_channel_info_config`:通道接口地址台账,调用时不读。
- `card_sim_info`:状态 1 待激活 / 2 已激活 / 3 停机;`iccid` / 卡号没有唯一约束(查到多条取第一条)。
- REST `/cardChannelInfo`、`/cardChannelInfoConfig`、`/cardSimInfo`、`/cardSimDevice`:租户隔离,**没有数据范围**。

## 调用链

```
/cardSimOpen/{op} → CardSimOpenAnyTenantServiceImpl.cardIsExist → card_sim_info → channel_id
  → DefaultSupportManager.getSpecificProviders(operatorType).authenticate → AbstractCard.prepareCollar
```

- 策略 `ChinaMobile/Telecom/UnicomCardStrategy`,由 `DefaultSupplierStrategy#supplierInit` 注册;`AbstractCard` 默认按移动 OneLink v5 格式。
- **接口地址是代码常量** `OperatorRequestConstants.providerUrls`。`DefaultSupplierStrategy` 里另一份 `providersUrl` 发请求时不用。
  - 移动 `CHINA_MOBILE_URL_PREFIX` 指向**沙箱**;上生产要改代码,并换成运营商的 HTTPS 地址。
  - 电信令牌用 `Sm3Utils.makeToken` 本地生成。联通只登记了一个接口且前缀为空,实际不可用。
- 每次调用重新取令牌(`CardCacheDataHelper` 的令牌缓存没有调用方)。用量 / 状态不回写卡表。
- 接新运营商:继承 `AbstractCard` → 在 `supplierInit` 注册 → 在 `providerUrls` 登记地址 → 扩 `OperatorTypeEnum` 与字典。

## `/cardSimOpen` 的访问约束

- 38 个 `POST /card/cardSimOpen/*`,必须登录,租户取会话(请求体 `tenantId` 忽略)。入参 `CardSimOpenApiParam`:`iccid` / `cardNumber` 二选一,都传要同时匹配(报错提到 IMSI,实际不按它查);带 `_` 的旧拼接值会截后缀。
- 权限:31 个查询 → `card:sim:cardSimInfo:carrierQuery`,7 个变更 → `carrierOperate`。升级脚本只开到企业,角色要另行分配。访问按权限码控制,不按卡划分范围。
- 开源版 1.4.0 及更早的路径是 `/anyTenant/cardSimOpen`。建议升级到 1.5.0;旧部署在网关屏蔽 `/card/anyTenant/**`。

## 缺陷:变更类接口带不进目标值

`authenticateAndRetrieveToken` 把 `privateParameters` 设成 `{通道名 → 通道对象}`,而 `constructionPublicParmet` 要从里面取 `operType` / `queryDate`,请求体也没这两个字段:`change-sim-status` 的 `operType` 为 null;`sim-status-batch` 空指针;`sim-data-usage-monthly/batch` 的 `queryDate` 为 null。要启用需给入参加字段并写进 `privateParameters`。

## 报错定位

| 报错 | 原因 |
| --- | --- |
| 未匹配到正确的SIM卡信息 / 未查询到此卡绑定的运营商渠道 | 当前租户无此卡 / `channel_id` 为空或通道已删 |
| 该用户暂未开通此接口权限 | `providerUrls` 没登记该运营商的请求类型 |
| 运营商请求失败 / 认证失败 | 看日志 `channelId` 与异常类型(不打凭据) |

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(含 `fd2fa7781`,两版 `thinglinks-card`),官网比对 2026-12-22。

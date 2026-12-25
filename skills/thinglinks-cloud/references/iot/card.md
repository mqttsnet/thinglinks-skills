# 物联卡(thinglinks-card):代码结构与运营商接口

> 官网:[物联卡](https://thinglinks.mqttsnet.com/guide/iot-card.md)。本篇只写官网没有的代码细节。

服务 `thinglinks-card-server`,端口 18794,网关 `/card`。开源版 1.5.0 的卡服务与设备链路无关:`card_sim_device` 只有 CRUD、不校验设备、没有页面;没有定时任务,用量 / 状态不回写卡表。商业版见下一节。

## 表与接口

- `card_channel_info`:运营商账号,`operator_type` 1 移动 / 2 电信 / 3 联通,`status` **0 启用** / 1 停用。凭据不进导出与日志。商业版 1.0.9 的 `secret` / `password` / `key_parameter` 加密保存、不返回明文,提交留空表示不改;停用的渠道拒绝调用。
- `card_channel_info_config`(渠道赋能):商业版 1.0.9 按渠道 + 请求码覆盖接口地址,只接受 HTTPS;开源版 1.5.0 只是台账,调用时不读。
- `card_sim_info`:状态 1 待激活 / 2 已激活 / 3 停机;`iccid` / 卡号没有唯一约束(查到多条取第一条)。
- REST `/cardChannelInfo`、`/cardChannelInfoConfig`、`/cardSimInfo`、`/cardSimDevice`。商业版 1.0.9 默认全员可看,修改、删除按数据范围检查。

## 同步、停复机与关联设备(商业版)

入口 `CardSimOperatorServiceImpl`,**只支持移动**(`AbstractCard.syncSupported`),其他运营商报「该运营商暂不支持此操作」。

- **同步**:`POST /cardSimInfo/syncCardSimInfo/{id}` 立即同步;XXL-Job `syncSimCardJobHandler`(iot-executor,每 10 分钟)自动同步,同一张卡最多一小时一次,每家企业每轮最多 500 张,一个渠道连续失败 5 次本轮就跳过。
- 写回状态、在线、IP、流量(MB)和 `gain_time`。可测试、库存、预销户等状态平台没有对应值,保持原样(日志「没有对应的值」);没有套餐或用流量池时只有已用量,总量和余量不更新。
- **停复机**:`PUT /cardSimInfo/changeCardService/{id}` 只表示运营商已受理,`status` 要到下次同步才变。
- **关联设备**:`PUT /cardSimInfo/bindDevice`,一张卡只关联一台设备,一台设备可以有多张卡;`GET /cardSimInfo/listByDevice/{设备标识}` 用设备详情的权限。

## 调用链

```
/cardSimOpen/{op} → CardSimOpenAnyTenantServiceImpl → card_sim_info → channel_id
  → DefaultSupportManager.getSpecificProviders(operatorType).authenticate → AbstractCard.prepareCollar
```

策略 `ChinaMobile/Telecom/UnicomCardStrategy`,`AbstractCard` 默认按移动 OneLink v5 格式;电信令牌用 `Sm3Utils.makeToken` 本地生成。

| | 商业版 1.0.9 | 开源版 1.5.0 |
| --- | --- | --- |
| 接口地址 | `OperatorUrlResolver`:先查渠道赋能(取令牌的请求码是 `TOKEN`),没有才用内置的官方 HTTPS 地址 + `OperatorRequestConstants.PATHS` | 代码常量 `OperatorRequestConstants.providerUrls`,移动指向**沙箱**,上生产要改成运营商的 HTTPS 地址 |
| 联通 | 没有内置地址,必须在渠道赋能填 | 前缀为空,实际不可用 |
| 令牌 | 移动按渠道缓存,改渠道或运营商返回失败时清除 | 每次调用重新取 |

接新运营商:继承 `AbstractCard` 并注册(商业版加 `@Component` 即可,开源版在 `DefaultSupplierStrategy.supplierInit`)→ 登记路径 → 扩 `OperatorTypeEnum` 与字典。商业版移动的实名查询(API25Z00)和单卡限速(API23M04)故意没登记:路径没确认过,填错会变成停复机。

## `/cardSimOpen` 的访问约束

- 38 个 `POST /card/cardSimOpen/*`,必须登录,租户取会话,不看请求体。入参 `CardSimOpenApiParam`:`iccid` / `cardNumber` 二选一,都传要同时匹配(报错提到 IMSI,实际不按它查)。带 `_` 的旧拼接值只有开源版 1.5.0 会截后缀,商业版要传准确的号。
- 权限:31 个查询 → `card:sim:cardSimInfo:carrierQuery`,7 个变更 → `carrierOperate`(商业版 1.0.9 另按数据范围检查这张卡)。升级脚本只开到企业,角色要另行分配。
- 开源版 1.4.0 及更早的路径是 `/anyTenant/cardSimOpen`。建议升级到 1.5.0;旧部署在网关屏蔽 `/card/anyTenant/**`。
- 变更类接口的目标值:商业版 1.0.9 传 `operType`(状态变更必填)、`queryDate`(单月用量必填)、`jobId`。⚠️ 开源版 1.5.0 没有这些入参,`change-sim-status`、`sim-data-usage-monthly/batch` 传给运营商的值是 null,`sim-status-batch` 空指针。

## 报错定位

| 报错 | 原因 |
| --- | --- |
| 未匹配到正确的SIM卡信息 / 未查询到此卡绑定的运营商渠道 | 当前租户无此卡 / `channel_id` 为空或通道已删 |
| 该运营商暂不支持此接口(开源版:该用户暂未开通此接口权限) | 没登记该运营商的请求码 |
| 运营商请求失败 / 认证失败 | 看日志 `channelId` 与 `errorType`(不打凭据) |

---

> 📌 **最后核对**:2026-12-25,商业版 `298746039`(1.0.9)与开源版 `fa656ad7`(1.5.0);官网比对 2026-12-22。

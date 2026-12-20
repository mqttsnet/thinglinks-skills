# 物联卡(thinglinks-card):卡档案、运营商通道与运营商接口

管物联网卡(SIM)的档案、卡与设备的绑定登记,以及**用租户自己的运营商账号**实时调运营商开放平台查卡、变更卡业务。卡服务不产生设备数据,也不被其它服务调用:`CardFacade` 是空接口,`card_sim_device` 只有本服务的 CRUD 在读写,设备侧(link / mqs)不读它。

服务名 `thinglinks-card-server`,端口 18794,网关前缀 `/card`(路由 id `card`)。两版代码一致:商业版 `thinglinks-cloud-pro-datasource-column` 与开源版 `thinglinks/thinglinks-cloud` 的 `thinglinks-card` 逐文件相同。

## 数据模型(租户库)

| 表 / 实体 | 内容 | 要注意 |
| --- | --- | --- |
| `card_channel_info` / `CardChannelInfo` | 运营商通道(租户在运营商开的账号):`operator_type`(1 移动 / 2 电信 / 3 联通,`OperatorTypeEnum`)、`app_id`、`password`、`appKey`、`secret`、`code`、`key_parameter`(JSON 密钥集合)、省份、`status`(0 启用 / 1 停用) | 凭据列**明文**存储(实体没有加密 TypeHandler),导出与日志里别带出来 |
| `card_channel_info_config` / `CardChannelInfoConfig` | 通道下按请求类型配的接口地址 `request_type_code` → `url` | **目前只是 CRUD 台账**,调运营商时不读它(地址来自代码常量,见下) |
| `card_sim_info` / `CardSimInfo` | 卡档案:`iccid` / `card_number`(MSISDN)/ `imsi`、`channel_id`、卡类型、运营商类型、状态(1 待激活 / 2 已激活 / 3 停机)、使用类型(1 普卡 / 2 共享池 / 3 流量池)、流量与短信用量、APN、`imei`、限流阈值等 | 用量 / 状态字段**不会**被运营商查询结果回写,也没有定时同步任务;库里只有 `card_number` 普通索引,`iccid` / 卡号都没有唯一约束 |
| `card_sim_device` / `CardSimDevice` | 卡 ↔ 设备登记:`card_id` + `device_identification` | 纯登记,不校验设备是否存在,控制台也没有这页(`thinglinks-web-pro/src/views/card/` 只有通道、通道配置、卡信息三页) |

REST:`/cardChannelInfo`、`/cardChannelInfoConfig`、`/cardSimInfo`(含 `GET /cardSimInfo/cardSimOverview` 按卡类型 / 运营商 / 状态 / 使用类型 / 在线统计)、`/cardSimDevice`,均为 `SuperController` 的增删改查,按租户隔离,**没有数据范围**(同租户内能看全部卡)。

## 运营商对接:模板方法 + 按运营商分派

```
/cardSimOpen/{op}
  → CardSimOpenAnyTenantServiceImpl:cardIsExist(规范化 ICCID / 卡号)
  → 按 iccid / cardNumber 查 card_sim_info(取第一条)→ 取其 channel_id 的 CardChannelInfo
  → DefaultSupportManager.getSpecificProviders(operatorType).authenticate(...)  取令牌
  → iotToken.requestType = RequestType.APIxxxx
  → AbstractCard.prepareCollar:查 URL → 拼公共参数 → 发请求 → 解析 → 返回 CardSimOpenResultVO
```

- `AbstractCard`(默认按移动 OneLink v5 报文格式)+ 三个策略 bean:`ChinaMobileCardStrategy` / `ChinaTelecomCardStrategy` / `ChinaUnicomCardStrategy`,由 `DefaultSupplierStrategy` 在 `@PostConstruct` 注册进 `DefaultSupportManager`(按 `OperatorTypeEnum` 取)。
- **接口地址是代码常量**:`OperatorRequestConstants` 的静态表 `providerUrls`(`getProviderUrlMethods(operator, requestType)`)决定每种请求打到哪;查不到就报「该用户暂未开通此接口权限,请联系管理员」。前缀:
  - 移动 `CHINA_MOBILE_URL_PREFIX = http://111.10.45.200:7000/`,注释标的是**移动沙箱环境**,官方地址 `https://api.iot.10086.cn/` 被注释掉了。上生产要改代码常量,通道配置表改不了它。取令牌走 `v5/ec/get/token`,`appid` / `password` / `transid` 放在 URL 查询串里(明文 HTTP)。
  - 电信 `https://cmp-api.ctwing.cn:20164/`,令牌用 `Sm3Utils.makeToken(appId, password)` 本地生成,不发请求。
  - 联通前缀是空串,只登记了一个 `sim-basic-info`:**联通实际不可用**,`authenticate` 也只是把 `key_parameter` JSON 原样塞进参数。
- `DefaultSupplierStrategy` 里另有一份 `providersUrl` 映射(`postProvidersUrlAfterInitialization`),发请求时不用它;改地址要改 `OperatorRequestConstants`。
- 每次调用都重新取令牌:`CardCacheDataHelper` 有 OneLink 令牌缓存的读写方法,但没有调用方。
- 公共参数:令牌、`transid`,卡标识按 `msisdn` → `imsis` → `iccid` 的优先级只带一个。响应 `status == "0"`(OneLink 成功码)时经 `OnelinkDataParsingUtil` 拆结果;`API23U07` 另做套餐余量换算。
- 号段 / 渠道:`ChannelItems` 只是供应商名称常量(如电信策略的 `getName()`),不是号段表。

## `/cardSimOpen`:需要登录的运营商接口(`fd2fa7781` 之后)

38 个 `POST /card/cardSimOpen/*`(controller 类名仍叫 `CardSimOpenAnyTenantController`,但已不在 anyTenant 路径下)。请求体 `CardSimOpenApiParam` 只有 `iccid` / `cardNumber`(二选一必填,`@ValidCardSimOpenApiParam`)和一个兼容字段 `tenantId`。

| 约束 | 现在的行为 |
| --- | --- |
| 路径与鉴权 | `fd2fa7781`(2026-12-08)把 `@RequestMapping("/anyTenant/cardSimOpen")` 改为 `/cardSimOpen`:必须登录,**租户取会话**,请求体里的 `tenantId` 被忽略;卡与通道都只在当前租户库里找 |
| 接口权限 | 1.0.9 / 1.5.0 数据脚本把 31 个查询接口登记到资源 `card:sim:cardSimInfo:carrierQuery`(查询运营商数据),7 个变更接口(`change-sim-status`、`sim-status-batch`、`sim-apn-function`、`sim-gprs-status-reset`、`limit-group-member-data-usage`、`sim-communication-function/batch`、`sim-parameter-node-batch`)登记到 `carrierOperate`(变更运营商业务)。升级只给已开通「查看 / 编辑卡资料」的**企业**开通对应资源,角色要管理员另行分配 |
| 返回 | `CardSimOpenResultVO`(record):卡标识、通道名、运营商、`requestType`、`resultObjct`、`resultMap`;令牌等请求凭据不再回给调用方(旧版直接返回整个 `IotCardAuthToken`) |
| 卡标识 | `cardIsExist` 去首尾空白;长度达到旧格式(卡号 ≥ 22、ICCID ≥ 30)且带 `_` 的,截掉 `_` 之后的后缀(兼容旧前端拼接的值,`CardLookupCompatibilityTest`)。报错文案提到 IMSI,但查询条件只有 `iccid` 与 `card_number`(两者都给时要同时匹配) |
| 失败 | controller 统一 catch,返回 `R.fail("…失败")`,细节只在日志(`运营商请求失败` / `运营商认证失败` 带 `channelId` 与异常类型,不打凭据) |

**风险与历史**:开源版 1.4.0(`main`)及更早版本仍是 `/anyTenant/cardSimOpen`,免登录、按请求体 `tenantId` 切库,知道租户 ID 和卡号就能用该租户的运营商账号查账单 / 位置 / 短信记录、停复机。还在用旧版的部署要在网关挡住 `/card/anyTenant/**`,或升级到 1.5.0。现在这组接口虽要登录,但**同租户内没有按卡的数据范围**,`carrierOperate` 只应给少数角色。

## 变更类接口目前带不进目标值

`AbstractCard#constructionPublicParmet` 对 `API23S03`(单卡状态变更)/ `API23S06`(批量状态变更)/ `API25U03`(单月用量)要从 `iotToken.privateParameters` 取 `operType` / `queryDate`,而 `authenticateAndRetrieveToken` 把 `privateParameters` 设成了 `{通道名 → 通道对象}`,请求体也没有这两个字段:

- `change-sim-status` 发出去的 `operType` 是 null;
- `sim-status-batch` 在 `privateParameters.get("operType").toString()` 处空指针,接口返回失败;
- `sim-data-usage-monthly/batch` 的 `queryDate` 为 null。

要启用这几项,得给 `CardSimOpenApiParam` 加字段并在服务层写进 `privateParameters`(别把通道对象和业务参数混在同一个 Map)。

## 定时任务

没有。`../system/job-scheduling.md` 的执行器清单里没有物联卡任务,卡服务也没有 `@Scheduled`;卡状态、用量都是调用 `/cardSimOpen/*` 时实时查运营商、只返回不落库。需要定期同步的话自己加 XXL 任务(放 iot-executor 需要先给 `CardFacade` 补方法与实现)。

## 接一家新运营商

继承 `AbstractCard` 写策略(`getSupportId` / `getKeyParameters` / `authenticate`,按需覆盖 `processingData` 与 `conversion*` 钩子)→ 在 `DefaultSupplierStrategy#supplierInit` 注册 → 在 `OperatorRequestConstants.providerUrls` 登记每种 `RequestType` 的地址。`OperatorTypeEnum` 目前只有 1 / 2 / 3,加运营商还要扩枚举与字典。

## 常见问题

| 现象 | 先看 |
| --- | --- |
| 前端调 `/card/anyTenant/cardSimOpen/...` 404 / 未登录 | 路径已改为 `/card/cardSimOpen/...`,要带登录令牌 |
| 有登录仍 403 / 无权限 | 角色没分配 `card:sim:cardSimInfo:carrierQuery` / `carrierOperate`(升级只开到企业) |
| 「未匹配到正确的SIM卡信息」 | 当前租户的 `card_sim_info` 没有这张卡;`iccid` 与卡号都传时两者要同时对上 |
| 「未查询到此卡绑定的运营商渠道」 | 卡的 `channel_id` 为空或指向已删通道 |
| 「该用户暂未开通此接口权限,请联系管理员」 | 这家运营商在 `OperatorRequestConstants` 里没登记该请求类型(联通基本都是) |
| 「运营商请求失败」/「查询结果为空」 | 网络到运营商不通、令牌获取失败(看 `运营商认证失败` 日志)、或生产环境还在打移动沙箱地址 |
| 改了「通道信息配置」里的接口地址不生效 | 那张表不参与调用,地址来自代码常量 |
| 卡列表里流量 / 状态不更新 | 设计如此:没有同步任务,运营商结果不回写 |

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`,含 `fd2fa7781`)`thinglinks-card` 与 1.0.9 数据脚本;开源版 `thinglinks`(`feature/202612_v1.5`)`thinglinks-card` 逐文件相同,`main`(1.4.0)仍为 `/anyTenant/cardSimOpen`;前端对照 `thinglinks-web-pro/src/views/card/`。类名 / 常量随版本演进,落地前核对 `com.mqttsnet.thinglinks.card.*`。

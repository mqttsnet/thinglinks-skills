# 物模型(服务端校验与建表细节)

> 官网:[产品、物模型与版本机制](https://thinglinks.mqttsnet.com/develop/business/iot/thing-model.md)、[属性数据类型](https://thinglinks.mqttsnet.com/develop/property-data-types.md)、[设备影子与时序数据](https://thinglinks.mqttsnet.com/develop/business/iot/timeseries.md)。本篇只写官网没有的代码细节。

缓存对象 `ProductModelCacheVO → ProductServiceParamVO → ProductPropertyParamVO / ProductCommandParamVO`,字段见 [cache.md](cache.md)。上报时 `serviceCode` = 服务编码,`data` 的键 = `propertyCode`。

## 规则脚本里各类型产出什么

| datatype | 脚本产出 |
| --- | --- |
| `string` / 枚举(`string` + `enumlist`,不是独立类型) | String |
| `int` | Integer(超 32 位的值改用 `decimal`) |
| `decimal` | BigDecimal / Double |
| `bool` | boolean |
| `DateTime` | `"yyyy-MM-dd HH:mm:ss"` 串(平台不解析格式,按串存) |
| `jsonObject` | 写入前不做 JSON 序列化转换,稳妥做法是让值本身是 JSON 字符串(嵌套对象能否落库核对 `TDengineMapper.batchInsertTableData`) |

类型映射在 `TdDataTypeEnum.valueOfByDataType`。

## 服务端校验(各 `*ServiceImpl`,两版一致)

- 编码 `ThingModelCodeRule.PATTERN`:SaveVO / UpdateVO 有 `@Pattern`,service 里再校验一次,整包导入不经 `@Valid` 也拦得住。属性编码同服务内唯一。
- `int` / `decimal` 的 `min`、`max` 必填(`ProductPropertyServiceImpl.checkedDimension`,新增、编辑、整包导入都走);只查必填、不拒绝多余字段。存量缺量程的,编辑时会被要求补齐。
- 量程用于 `RuleConditionThingModelValidator` 拒绝量程外的告警阈值(见 `scene-linkage.md`)。

## 发布建表的限制

- 超表名 `ProductTdsNamer.superTableName(productType, productIdentification, versionNo, serviceCode)`;快照里**含停用服务**也建表,但运行时 `ProductSnapshotConverter.toModelCacheVO` 只保留启用服务。
- NCHAR 列长取 `maxlength`,缺省 255,超 5000 截断并 warn。Tag `device_identification` 为 BINARY(64)。
- ⚠️ 一个服务所有字段字节数累加超过 65531 直接抛 `BizException`(带 Top-3 大字段;NCHAR 每字符按 4 字节)。**这是平台加的**(`TdSchemaInspector.TD_ROW_MAX_BYTES` / `validateRowBytes`),对三种时序引擎一视同仁,换 ClickHouse / IoTDB 也绕不开。若后端改成按引擎放开,前端发布记录的百分比与告警色要同步。引擎差异见 [`tds-extend-db`](../../../thinglinks-util/references/tds-extend-db.md)。

发布流程与策略见 [product-version-publish.md](product-version-publish.md)。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(两版 link / tds / util 一致),官网比对 2026-12-22。

# 物模型(thing-model)

产品的服务/属性定义,决定上报字段名与类型。VO 字段见 `cache.md`(ProductModelCacheVO → ProductServiceParamVO → ProductPropertyParamVO)。

## 结构

```
product
└── services[]   ProductServiceParamVO: serviceCode、serviceName、serviceType、serviceStatus(0 启用/1 停用)
    ├── properties[]  ProductPropertyParamVO: propertyCode、datatype、enumlist、unit、method、required、min/max/step、maxlength
    └── commands[]    ProductCommandParamVO: commandCode、commandName、requests、responses(下行命令定义)
```

上报输出:`services[].serviceCode` = `serviceCode`;`data` 的键 = `propertyCode`;值类型按 `datatype`。

## datatype → 脚本产出 / 时序列类型

| datatype | 脚本产出 | 时序列类型(`TdDataTypeEnum.valueOfByDataType`) | 示例 |
| --- | --- | --- | --- |
| string | String | NCHAR(maxlength) | `"loop"` |
| int | Integer | INT(32 位;超 int 范围的值改用 decimal) | `76` |
| decimal | BigDecimal/Double | DOUBLE | `23.5` |
| bool | boolean | BOOL | `true` |
| DateTime | `"yyyy-MM-dd HH:mm:ss"` 串(SimpleDateFormat) | NCHAR(平台不解析格式,按串存) | `"2026-06-08 20:00:00"` |
| jsonObject | Map/List | NCHAR | `[id:1]` |
| 枚举(看 `enumlist`) | String,取枚举值之一 | NCHAR | `"ONLINE"` |

- 变长列(NCHAR)长度取属性 `maxlength`:缺省 255 字符,超过 5000 字符截到 5000(发布时 warn)。上报串超过列长会写入失败。
- jsonObject 列是 NCHAR,写入值不做 JSON 序列化转换;嵌套对象能否原样落库核对 tds `TDengineMapper.batchInsertTableData` 的参数绑定,稳妥做法是让该属性值本身是 JSON 字符串。
- 映射键与引擎差异见 `thinglinks-util` skill 的 [tds-extend-db.md](../../../thinglinks-util/references/tds-extend-db.md)。

`method` = 访问模式(R 只读 / RW 读写 / RE 只读+事件 / RWE);`required` 0/1(目前只作描述);`unit` 单位。

## 保存时的服务端校验(各 `*ServiceImpl`,两版一致)

- **编码规则** `ThingModelCodeRule.PATTERN` = `^[a-z][a-z0-9_]{1,49}$`:服务 / 属性 / 命令 / 命令请求参数 / 命令响应参数的编码须小写字母开头,只含小写字母、数字、下划线,长度 2–50。SaveVO/UpdateVO 上有 `@Pattern`,对应 `*ServiceImpl` 里再校验一次(整包导入不经 `@Valid` 也拦得住)。属性编码同服务内唯一。
- `datatype` 必须是 `DataTypeEnum` 之一:`string` / `int` / `decimal` / `DateTime` / `jsonObject` / `bool`(枚举不是独立类型,是 `string` + `enumlist`)。
- **数值属性必须给量程**:`int` / `decimal`(`DataTypeEnum.NUMERIC_TYPES`)的 `min`、`max` 都不能为空,否则「数值属性必须指定最小值 / 最大值」(`ProductPropertyServiceImpl.checkedDimension`)。新增、编辑、按产品整包导入(`ProductServiceImpl` 逐条调 `saveProductProperty`)都会校验,前端隐藏字段拦不住的直调、脚本、导入也一样。
- 只校验必填、不拒绝多余字段:存量里「布尔属性带量程」「字符串带单位」这类记录照样能保存。
- 量程的用处是让告警阈值与量纲对得上:规则条件保存时 `RuleConditionThingModelValidator` 会拒绝落在量程外的阈值(见 `scene-linkage.md`),MCP `listRuleConditions` 也把阈值和量程并排给出(`modelMin` / `modelMax` / `thresholdOutOfRange`);存量数值属性缺量程的,编辑时会被要求补齐。
- 物模型增删改只改**草稿**(发 `ProductModelChangedEvent` 维护草稿快照与变更日志),不影响已发布版本;要生效必须发布新版本。

## 版本发布建表(关键:超表在发布时建,不是上报时)

`ProductVersionPublishOrchestrator.runPublish(ProductVersionLifecycleEventSource)`(`thinglinks-link-biz/.../productversion/publish/orchestrator`)。发布走"事件入口 + 定时兜底 job 共享同一份逻辑、整条记录幂等 rerun"模式,细节见 `iot/product-version-publish.md`:
1. 反序列化 `product_version.product_snapshot_json` → ProductSnapshotVO(该版本所有 services + properties,**含停用服务**);
2. **遍历快照里的每个 service 建超表**:`ProductTdsNamer.superTableName(productType, productIdentification, versionNo, serviceCode)` = `{common|gateway|unknown}_{产品标识}_{版本号}_{服务编码}` → `tdsFacade.createSuperTableAndColumn`,随后 `describeSuperOrSubTable` 反查真实 schema 写进发布记录;
   - Schema 列:`ts`(TIMESTAMP,库精度纳秒)+ `event_time`(TIMESTAMP)+ 每属性一列(按 propertyCode,类型见上表);
   - Tag:`device_identification`(BINARY 64);
   - 单 NCHAR/BINARY 字段字符数 cap 5000;一个服务的所有字段字节数累加超过 65531 直接抛 `BizException` 带 Top-3 大字段(NCHAR 按 UTF-32 每字符 4 字节计);
3. 全部 DDL 成功 → 先刷物模型缓存,再**按发布策略改绑设备**(改绑由策略实现执行,不内联在编排器):
   - **FULL** → `DeviceRebindStreamer` 游标分批流式改绑(恒定内存,小事务);
   - **CANARY** → 只按 `canary_config_json` 里明确的设备标识名单改绑(前端选分组时先展开成设备标识,`source` / `groups` 只作展示;命中网关连带子设备),**无百分比**;
   - **SHADOW** → 只预建超表、**不改绑**,靠外部 `switchBoundProductVersion` 切流;
   再写策略执行结果快照 `canary_result_json` + 标记发布 SUCCESS。三策略与重试详见 `iot/product-version-publish.md`。

> ⚠️ **65531 是平台加的,不是时序库加的。**`TdSchemaInspector.TD_ROW_MAX_BYTES` 由编排器的
> `validateRowBytes` 在发布时对**所有扩展库引擎一视同仁**地校验。扩展库现在三选一
> (TDengine / ClickHouse / IoTDB),而 CK 与 IoTDB 的字符串列本身并不限长 ——
> 所以**不要回答「换成 ClickHouse 就没这个限制」**。后端若改成按引擎放开,前端发布记录里的
> 百分比与告警色要同步调整。引擎差异见 `thinglinks-util` skill 的 `tds-extend-db.md`。

> 影子/时序某服务无数据 → 多半该服务 `serviceStatus` 停用(超表照建,但运行时物模型 `ProductSnapshotConverter.toModelCacheVO` 只保留启用服务,上报被当成"服务不在物模型里"跳过),或版本未发布(超表未建)→ 启用并重新发布版本。**按 JSON 整包导入(`importProductJson` / `generateProductJson`)的产品和服务默认是停用(1)**,要先启用再发布。子表首次上报自动建(见 `device-data.md`)。

## 缓存

`productModel`(`ProductModelCacheVO`)按**版本号**缓存(Redis 7d + 进程内 L1 10min,快照不可变)→ 灰度:旧版本设备读旧物模型。只含启用服务。

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`,含 `ca1154a6a` 数值量程必填)link / tds 与 `thinglinks-util-pro`(`feature/2026.12-feature-syncCode`)tds-starter;开源版 `thinglinks`(`feature/202612_v1.5`)link / tds / util 源码与之相同。

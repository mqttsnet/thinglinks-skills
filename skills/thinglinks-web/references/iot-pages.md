# IoT 页面地图(`src/views/iot`)

api 在 `src/api/iot/` 下大体同构(不完全一一对应，见各行说明)，i18n 在 `locales/lang/*/iot/`。视频页面不在这里，见 `video-pages.md`；个人中心、MCP 凭证等平台页见 `project-structure.md`。

## link(设备链路，核心)

```
views/iot/link/
├── product/
│   ├── product/             产品列表 / Edit / ImportModal / quick.vue(快速建产品，quick.data.ts)
│   ├── detail/              产品详情 Tab：basicInfo / modelDefinition(物模型) / topicList / versionList /
│   │                        changeLog / publishRecord / deviceDebug + PublishModal / StrategyResultPanel 等
│   │                        (版本、变更日志、发布记录是这里的 Tab，api 在 productVersion / productVersionChangeLog /
│   │                        productPublishRecord)
│   ├── service/             产品服务
│   └── versionOverview/     产品版本总览
├── productProperty/ productService/ productCommand/   物模型：属性 / 服务 / 命令定义
├── productCommandRequest/ productCommandResponse/     命令请求 / 响应参数
├── productTopic/            basicTopic(基础)/ customizeTopic(自定义)
├── device/
│   ├── device/              设备列表 / 详情 / Edit(IotProductVersionPicker 绑定版本)/ ImportModal
│   ├── detail/              设备详情子 Tab(basicInfo / deviceAction / deviceCommand / deviceTopic / subDeviceList …)
│   ├── running/             运行状态(设备影子，api `deviceShadow`；属性趋势图 PropertyTrendChart)
│   ├── action/ command/ topic/ subDevice/ qrcode/ deviceGroup/
│   └── location/            设备定位(api 在 `deviceLocation`)
├── group/                   deviceGroup(分组树)/ deviceGroupRel(分组关系)
├── deviceDebug/             命令下发调试块(actionSelect type=3)；src 内没有 import 方，核对菜单 component 是否仍引用
├── ota/                     OTA 升级(三个域，均用共享 BusinessCardList + components/iot/ota/svg)
│   ├── otaUpgrades/         OTA 资源 / 升级包：index.vue = BasicTable + #cardView BusinessCardList
│   │                        (#cardImage 走 getOtaPackageTypeSvg)；详情走**独立路由** Detail/index.vue
│   │                        (非弹窗)，Edit.vue 用 IotProductVersionPicker(:publish-strategies=[影子])选目标影子版本
│   ├── otaUpgradeTasks/     升级任务：index.vue 列表(卡片 #cardImage = OtaTaskSvg)+ Edit 抽屉，详情独立路由
│   ├── otaUpgradeRecords/   升级记录：index.vue = 任务详情页(指标卡 + Tab)；列表组件
│   │                        components/OtaUpgradeRecords.vue(BusinessCardList，statusResolver 多态状态，
│   │                        #cardImage = OtaRecordStatusBadge)作「升级记录」Tab
│   └── OtaUpgradeRecordsCardDetail/   记录详情独立页
├── dashboard/               资产看板：assetStats(资产统计)/ assetmap(资产地图，2D/3D)
└── operationMaintenance/
    ├── debug/               设备调试：mqtt/(MQTT 下行命令下发)+ webSocket/(直连设备接入端点，模拟上报 / 收下发)
    ├── accessControl/       ACL：deviceAclRule(Edit / detail / data.tsx)
    └── cacert/              caCertLicense(CA 证书授权)/ sslTester(SSL 测试器)
```

### 物模型属性的量纲字段

属性表单 `productProperty/productProperty/productProperty.data.tsx` 和快速建产品 `product/product/quick.data.ts` 共用 `enums/link/thingModel.ts`：

- `NUMERIC_DATATYPES = ['int', 'decimal']`：只有数值类型才显示单位 / 最小值 / 最大值 / 步长；**数值属性的 `min` / `max` 必填**(前端 `dynamicRules`；后端 `ProductPropertyServiceImpl` 也强制要求量程，cloud `ca1154a6a`)；
- `LENGTH_DATATYPES = ['string', 'DateTime', 'jsonObject']` 显示并要求 `maxlength`；`ENUM_DATATYPES = ['string']` 显示枚举值；
- 单位用 `AutoComplete` + `unitInputProps()`(`COMMON_UNITS` 给出常用写法建议)，可以自由输入。**不要改成 Select**：存量数据里有不在建议表中的单位，用 Select 编辑时会把这些单位清掉。没有单位的属性留空，不要填「个」「无」「-」。

新增数据类型或调整这类条件时，只改 `thingModel.ts`，不要在各个表单里各写一份。

### 只在前端的规则与容易看错的显示(商业版 1.0.9，开源版 1.5.0 同名页面)

- **应用场景 = 字段 `appId`**：产品、设备、分组和 OTA 的「应用场景」下拉取平台级字典 `LINK_APPLICATION_SCENARIO`(`dictComponentProps`)，产品和设备表单必填。开源版基线只预置 `thinglinks-test` 一项，新场景到开发运营系统的全局字典里加条目(各语言名称必填)。后端实体注释写「应用ID」，存的就是这个字典 key。
- **OTA 升级任务**：「计划执行开始时间」至少晚于当前 10 分钟，只在 `otaUpgradeTasks.data.tsx` 校验，后端不查。**OTA 升级包**：「目标产品版本」必填，且 `IotProductVersionPicker` 只列影子策略版本(`otaUpgrades/Edit.vue`)，后端允许为空。后端的 OTA 缺陷见 cloud `iot/ota.md`。
- **MQTT 调试页**(`operationMaintenance/debug/mqtt`)：「结构化命令」要先选设备和产品版本才可用(`canStructured`)，默认是原始报文。页面上显示的 topic 写死成 `/v1/devices/{所选设备}/command`，实际经 `issueCommands` 由后端按接收方的 `deviceSdkVersion` 拼 topic，子设备改发到父网关。排查时以指令记录和设备收到的为准，不看页面上的 topic。

## rule(规则引擎)

```
views/iot/rule/
├── engine/
│   ├── linkage/             场景联动：index / Edit / save.vue(详情 + 编排)/ executionLog；
│   │                        条件、动作组件与 TriggerAlarm 通知编辑器见 rule-linkage-notification.md
│   └── chained/             链式规则(+ flows/)
├── alarm/                   channel(告警渠道)/ list(告警规则)/ record(告警记录)
├── groovy/ruleGroovyScript/ Groovy 规则脚本(index / detail / Edit / data.tsx)← 见 rule-script-debug.md
├── plugin/                  pluginInfo(含 installPlugin)/ pluginInstance
└── integration/             北向集成：datasource(数据源，protocols/)/ bridge(数据桥接，protocols/ + TestSinkModal)/
                             subscription(MQTT 订阅源)/ log(桥接执行日志)；统计接口在 api/iot/rule/dashboard
```

## mqs

```
views/iot/mqs/bus/stats/     协议总线实时指标(健康度卡片 + 分发 / 阶段 / 投递 / 维度统计，可自动刷新)
```

协议总线的手工测试入口(发送原始报文、MQTT PUBLISH 测试)已移除，前端 `api/iot/mqs/bus/test.ts` 与后端测试接口都已删除。联调上行请用真实设备、外部 MQTT 客户端，或 `operationMaintenance/debug/webSocket` 模拟设备上报；`debug/mqtt` 只做下行命令下发。

> OTA 三页统一改用共享 `BusinessCardList` + `components/iot/ota/svg`；旧的各页 `*CardList.vue` 与 `BasicTable` 的 `isOtaUpgrades*` prop 已移除。

> 加页面流程见 `routing-permission.md`；组件见 `ui-components.md`。

---

> 📌 核对基线：2026-12-19，商业版 `thinglinks-web-pro`(`feature/2026.12-feature-syncCode`，1.0.9)；开源版 `thinglinks/thinglinks-web`(`feature/202612_v1.5`)抽查。「只在前端的规则」一节 2026-12-20 对照 web-pro `a5d4937a`、开源版 `824e1c78` 与 cloud `2faf2f0bb`，并与文档站开发环境操作一致。

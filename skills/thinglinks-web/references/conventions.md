# 开发准则(文件放置 + 命名 + 代码风格 + 测试 + Flexy)

## 1. 按业务域放文件

`src/views/`、`src/api/`、`src/locales/lang/{zh-CN,en-US,ja}/` **三处同名域目录一一对应**。新功能放进对应域,**不要乱放**:

| 域 | 覆盖 |
| --- | --- |
| `iot/` | 物联网核心(link 产品/设备/物模型/OTA/运维;rule 规则引擎;mqs 协议总线统计) |
| `video/` | 视频监控(设备/通道/实时预览与对讲/录像计划与回放/SIP/媒体节点/告警/dashboard),见 `video-pages.md` |
| `card/` | 物联卡(SIM/流量) |
| `basic/` | 企业端:员工/机构/岗位、角色授权、企业字典与参数、消息、应用商店、我的企业(见 `platform-pages.md`) |
| `devOperation/` | 运营端:企业、全局用户、应用与资源、全局字典/参数/客户端、接口日志、代码生成、开放平台(见 `platform-pages.md`) |
| `thinglinks/` | 平台自有页(首页、个人中心含 MCP 凭证、more、test) |
| `sys/` `open/` `demo/` | 框架页(登录/锁屏/异常)/ 免登录开放文档 / Vben 示例(不是业务页) |

> 例:视频通道页 = `views/video/device/channel/` + `api/video/device/channel.ts` + `locales/lang/*/video/device/channel.ts`。

## 2. 页面目录文件命名

一个实体页目录(如 `views/iot/link/device/device/`)的标准文件:

| 文件 | 用途 |
| --- | --- |
| `index.vue` | 列表(BasicTable / 卡片视图) |
| `Edit.vue`(PascalCase) | 新增/编辑模态(BasicModal + BasicForm) |
| `detail.vue` 或 `detail/index.vue` | 详情(多 Tab) |
| `<feature>.vue`(camelCase) | 详情子 Tab/面板,如 `basicInfo.vue`、`modelDefinition.vue` |
| `<Feature>Modal.vue` | 业务模态,如 `PublishModal.vue`、`ImportModal.vue` |
| `<entity>.data.tsx` | schema 导出,名字是约定俗成的(2026-12-19 `views/iot` 下计数):`columns`(36 处)、`searchFormSchema`(33)、`editFormSchema`(31)、`customFormSchemaRules`(34)、卡片视图再加 `cardFields`(17)。**没有 `createFormSchema` 这个名字**,新增页面照上面这套命名 |
| `components/` | 页面局部子组件 |

## 3. 组件约定

- **全局共享** → `src/components/`(Vben 通用)/ `src/components/iot/`(IoT 业务);目录名 PascalCase。
  **两处的目录形态不一样,加组件时跟所在那一侧走:**

  | | 目录结构 | 说明 |
  | --- | --- | --- |
  | Vben 通用 `components/*` | `index.ts` + **`src/Component.vue`** | 53 个里 45 个是这个形态 |
  | **IoT 业务 `components/iot/*`** | `index.ts` + **同名 `Component.vue`**(少数用 `index.vue`) | **25 个目录无一有 `src/` 子目录** |

  IoT 侧的 `index.ts` 通常就三行(`import` + 具名导出 + `export default`),`withInstall` 包装
  统一在 `components/iot/index.ts` 那一份里做,单个组件的 `index.ts` 不重复包。
  新建 IoT 组件时**不要建 `src/` 子目录** —— 会和现有 25 个全都不一致。
- **页面局部** → 页面目录下 `components/` 或同级 `.vue`。
- 优先复用已有组件(见 `ui-components.md`),不重复造。
- **分段切换**(手动/按设备、报文类型这类二选一)用 `<a-radio-group :options option-type="button">`(数据驱动、单组件),**别堆** `<a-radio-button>` 子组件 —— 单组件渲染更稳、更易维护(WS/MQTT 调试页实践)。

## ⚠️ AntD 全局注册 tree-shaking 坑(dev 正常、生产**构建**才丢组件)

项目用 `main.ts` 的 `app.use(Antd)` **全局注册**(无 unplugin 自动引入)。**只在模板里用 `<a-xxx>`、且全项目从没在"入口可达处"按名 `import { Xxx } from 'ant-design-vue'` 的组件,会被生产构建 tree-shaking 掉** → 运行时 `resolveComponent("a-xxx")` 失败 → **退化成原生元素**(忽略 props/slots:如 `a-card` 的 `title`/`#extra` 整个头部不渲染、`a-typography-*` 失效)。

- **dev 不暴露**:Vite 用 esbuild 预打包 antd,不做这种摇树 → 本地一切正常,**只有生产构建/部署才丢**(排查时务必用生产产物,别只看 dev)。
- 已踩中的:`Card`(`a-card` 头部/`#extra` 消失)、`Typography`(`a-typography-paragraph`)。注意:在懒加载页里按名 import 也救不了——只本地用、不等于全局注册。
- **修复**:在 `main.ts` 入口**按名 import + 显式 `app.use()`**:
  ```ts
  import Antd, { Card, Typography } from 'ant-design-vue';
  app.use(Antd).use(Card).use(Typography); // 防止只在模板用的组件被摇掉
  ```
- **自查**(在部署产物的页面 Console 跑):
  ```js
  const c = document.querySelector('#app').__vue_app__._context.components;
  ['ACard','ATypography'].filter(n => !(n in c)); // 非空 = 这些组件没注册 = 会退化成原生元素
  ```
  把页面用到的全部 `A` 前缀组件名列进去,**空数组才安全**。

## 4. 代码风格(ESLint + Prettier + Stylelint 强制)

| 维度 | 规则 |
| --- | --- |
| 引号 | **单引号** |
| 分号 | **必须** |
| 缩进 | **2 空格** |
| 行宽 | Prettier `printWidth: 100`,ESLint `max-len: 140` |
| 尾逗号 | `all` |
| 组件名 | PascalCase;`vue/multi-word-component-names` off(允许单词名) |
| `@update:modelValue` | 用 `@update:model-value`(`vue/v-on-event-hyphenation` 倾向连字符,见 ScriptDebugPanel 实践) |
| TS | `strict`;`no-explicit-any` off;`no-unused-vars` error(`_` 前缀变量可忽略) |
| Style | Less + scoped;`::v-deep`/`:deep()` 允许;支持 `rpx` |
| Pinia | `defineStore('app-xxx', { state, getters, actions })`(第一个参数是 id);旧的 `defineStore({ id, ... })` 写法在 Pinia 2.3 升级时已全部改掉 |
| antd 类型 | 优先从 `ant-design-vue/es/...` 导入类型(表单规则用 `Rule` / `RuleObject`);`lib/form/Form` 的 `ValidationRule` 已不存在 |

改完一律 `pnpm exec eslint --fix <file>` 再 `pnpm exec eslint <file>`(warning 不阻断,error 清掉)，避免 `npx` 临时解析到仓外版本。

## 5. 单元测试

两套测试,别混用:

| 类型 | 位置 / 命令 | 说明 |
| --- | --- | --- |
| Node 回归 | `tests/*.test.mjs`,`pnpm product:test`(其中 `pnpm test:notification` 只跑通知配置) | 产品清单、构建门禁、源码密钥扫描、通知配置等纯 Node 逻辑 |
| 组件 / 前端单测 | `tests/unit/**/*.spec.ts`,`pnpm test:unit`(Jest 27 + ts-jest + `@vue/vue3-jest`,jsdom) | 目录结构对齐 `src/`(如 `tests/unit/router/`、`tests/unit/components/video/player/`、`tests/unit/video/**`) |

Jest 基建(`jest.config.cjs`、`tests/unit/setup.ts`、`tsconfig.test.json`)已经处理好的事:
- `/@/` → `src/`、`/#/` → `types/`;`lodash-es` 映射到 CommonJS 的 `lodash`;样式和图片走 stub;
- `import.meta` 由 `tests/unit/transformers/tsJestImportMeta.cjs` 换成 `globalThis.__viteImportMeta__`,`env` 按 test 模式给默认 `VITE_GLOB_*`,`glob()` 返回空表(路由模块不会自动收集);
- 每个用例前自动装一个新的 Pinia;`matchMedia`、`HTMLMediaElement.play/pause` 已打桩。

新功能(尤其请求层、路由守卫、播放器生命周期)请补 spec。主 `tsconfig` 没有 jest 类型,`pnpm type:check` 会把 `tests/unit` 里的 `it` / `expect` 也报成错误,这属于存量诊断。

## 6. Flexy 设计风格

**Flexy** 是平台的一套**设计语言**(不是组件库):面向 IoT/Video 仪表盘的**极简卡片式**风格 —— 白底 + 彩色点缀、卡片布局、统计面板、高对比徽标、蓝/绿/紫 tone 色系。

落地约定:
- **色系**:`src/settings/designSetting.ts` 的 `APP_PRESET_COLOR_LIST`(`#0960bd` 蓝 / `#009688` 绿 / `#8165FF` 紫 / `#ff5c93` / `#ee4f12` …);徽标如 `PropertyMethodBadge`(R 蓝 / W 橙 / RW 紫 / 未知灰)。
- **卡片结构类**:模态内用 `.flexy-header` / `.flexy-body` / `.flexy-card` 命名空间(参考 `views/iot/link/product/detail/PublishModal.vue`)。
- ⚠️ **Flexy 弹窗 CSS 常故意非 scoped**:因为 BasicModal `teleport` 到 body,scoped 选择器命中不到 → 用带 `.publish-flexy-wrap` 等命名空间的全局样式(组件内有注释说明)。
- 参考实现:`product/detail`(header / PublishModal / modelDefinition / publishRecord / `StrategyResultPanel.vue`)、`video/dashboard/stats`、`components/iot/svg`、`PropertyMethodBadge`、`link/operationMaintenance/debug`(WS/MQTT 调试:全宽分段切换 + 高亮设备区块 + 状态圆点 chip)。
  - `StrategyResultPanel.vue`:发布后「战报」面板,接收单个 `result: StrategyResultDTO`,按策略渲染 全量(切换数/占比条)/ 灰度(命中数 + 多组明细 `canary.groups` + 来源 group/manual/percent)/ 影子(预建稳定版数);在 `publishRecord.vue` 用 `record.canaryResult` 喂入(`retryCount/maxRetryCount` 则在 `PublishRecordDetailModal.vue` 展示)。
  - `PublishModal.vue` 新增:`maxRetryCount`(默认 3)、灰度改**多组(设备名单)**(分组多选合并去重 + 手填白名单解析,去百分比)、灰度发布前的**影响范围**说明(命中→新版本 / 其余 + 灰度期新设备→稳定版)。

> 新做仪表盘/详情/发布类页面,优先沿用 Flexy 卡片 + tone 色系,与既有页面观感一致。

---

> 📌 核对基线：2026-12-19，商业版 `thinglinks-web-pro`(`feature/2026.12-feature-syncCode`，1.0.9)；开源版 `thinglinks/thinglinks-web`(`feature/202612_v1.5`)抽查。

# API / 请求层

## defHttp(`utils/http/axios`)

`defHttp = createAxios()` 定义在 `utils/http/axios/index.ts`，底层是 `VAxios`(`Axios.ts`)。`axiosTransform.ts` 只声明钩子类型，**真正的处理逻辑在 `index.ts` 的 `transform`**。

- 返回体是 `Result{ code, msg, data, isSuccess, path?, extra, timestamp, errorMsg }`(`types/axios.d.ts`)。`code === 0`(`ResultEnum.SUCCESS`)时 `transformResponseHook` 直接返回 `data`，否则提示 `msg` 并 `throw`；登录失效类错误码会清 token 并登出。
- HTTP 非 2xx 走 `responseInterceptorsCatch` → `checkStatus.ts`：401 系列登出；**403 只弹通用文案 `sys.api.errMsg403`，看不到后端 msg**。排查 403 要看 Network 里的响应体(见 `routing-permission.md`)。
- `requestInterceptors` 自动带头：`Token`、`TenantId`(多租户模式非 NONE 时)、`ApplicationId`、`Authorization`(Base64 `clientId:clientSecret`)、`Path`(当前路由 fullPath，后端数据权限用)、`Locale`、`gray_version`。头名取自 `.env` 的 `VITE_GLOB_*_KEY`。
- 第二个参数 `RequestOptions` 可逐个请求覆盖：`isTransformResponse: false`(拿原始 `{ code, msg, data }` 自己判)、`isReturnNativeResponse`、`errorMessageMode: 'none' | 'message' | 'modal'`、`withToken`、`withTenant`、`joinParamsToUrl`、`retryRequest`(只对 GET 生效)。

```ts
import { defHttp } from '/@/utils/http/axios';
const data = await defHttp.request<XxxVO>({ ...Api.Detail, params: { id } });
```

### params / data 的隐式规则(易错)

`beforeRequestHook`(`index.ts`)：

- GET：`params` 进 query，并自动追加时间戳防缓存；
- **非 GET 只给 `params` 时，`params` 会被当成请求体发送** —— 代码库里大量 `defHttp.request({ ...Api.Save, params })` 都靠这条；
- 非 GET 同时给 `params` 和非空 `data`：`params` 进 query，`data` 进 body。「非空」指对象有键、数组非空或是 `FormData`；**传 `data: []` 空数组时又会退回成把 `params` 当请求体**；
- `params` 是字符串时直接拼到 URL。

后端是 `@RequestParam` 的 POST(基类 `SaveController.copy(@RequestParam("id"))`、`updateStatus(@RequestParam id, status)` 这类)：请求体默认是 JSON，后端拿不到参数，要在 `Api` 里加 `headers: { 'Content-Type': ContentTypeEnum.FORM_URLENCODED }`，`Axios.ts#supportFormData` 才会把数据转成表单串(参考 `api/devOperation/system/defDict.ts` 的 `Copy`、`api/devOperation/tenant/tenant.ts` 的 `UpdateStatus`)。现有不少 `copy()`(规则脚本、视频、物联卡等)没带这个头，页面目前也没调用它们，要用之前先补头。

后端 `@RequestBody` 和 `@RequestParam` 混用时必须写清楚：接口日志清理用 `params: { tenantId }` + `data: ids`(`api/basic/msg/extendInterfaceLog.ts`)；云台 `/video/ptz/control` 收 JSON 体，同模块其它接口收 query(`api/video/device/ptz.ts`)。新代码表达请求体时显式写 `data`(参考 `api/video/stream/download.ts`)。

### 取消请求：AbortSignal

`VAxios.request` 会 `cloneDeep(config)`；原生 `AbortSignal` 被拷成普通对象后，axios 在发送前就会出错。现在 `signal` 与 `cancelToken` 都原样透传(`Axios.ts`，单测 `tests/unit/utils/http/axios/AbortSignal.spec.ts`)。参考 `api/video/stream/broadcast.ts`：

```ts
defHttp.request({ ...Api.Status, params: { sessionId }, signal }, {
  isTransformResponse: false,
  errorMessageMode: 'none',
});
```

被取消的请求 `axios.isCancel` 为真，拦截器不弹错误提示。

### 不要手改身份请求头

网关会清掉外部传入的身份头，再按已登录会话重建下游身份。请求里的 `TenantId`(请求头或查询参数)与会话企业不一致时，网关直接返回 **403「当前企业与登录身份不一致」**(cloud `TokenContextFilter.bindSession`)。

- 操作其它企业的数据：按后端接口约定传业务参数，后端负责校验权限。例如接口日志清理的目标企业放在 `tenantId` 查询参数里，`TenantId` 请求头仍是当前登录企业；
- 切换当前企业：调用 `api/thinglinks/common/oauth.ts#switchTenantAndOrg`；
- 不要再用 `headers: { [tenantIdKey]: x }` 加 `withTenant: false` 的方式切换企业。

## Api 对象范式(约定)

`src/api/<域>/<entity>.ts`：定义 `Api` 对象(url + method)，再导出服务函数。以 `api/iot/link/group/deviceGroupRel.ts` 为准：

```ts
import { defHttp } from '/@/utils/http/axios';
import { RequestEnum } from '/@/enums/httpEnum';
import { ServicePrefixEnum } from '/@/enums/commonEnum'; // 注意：ServicePrefixEnum 不在 httpEnum
import type { AxiosRequestConfig } from 'axios';
import { PageParams, PageResult } from '/@/api/model/baseModel';

const MODULAR = 'deviceGroupRel'; // = 后端 Controller 的 @RequestMapping，不一定等于文件名
const ServicePrefix = ServicePrefixEnum.LINK;

export const Api = {
  Page: { url: `${ServicePrefix}/${MODULAR}/page`, method: RequestEnum.POST } as AxiosRequestConfig,
  Detail: { url: `${ServicePrefix}/${MODULAR}/detail`, method: RequestEnum.GET } as AxiosRequestConfig,
  Save: { url: `${ServicePrefix}/${MODULAR}`, method: RequestEnum.POST } as AxiosRequestConfig,
  Update: { url: `${ServicePrefix}/${MODULAR}`, method: RequestEnum.PUT } as AxiosRequestConfig,
  Delete: { url: `${ServicePrefix}/${MODULAR}`, method: RequestEnum.DELETE } as AxiosRequestConfig,
};

export const page = (params: PageParams<XxxPageQuery>) =>
  defHttp.request<PageResult<XxxResultVO>>({ ...Api.Page, params });
export const detail = (id: string) =>
  defHttp.request<XxxResultVO>({ ...Api.Detail, params: { id } });
export const remove = (ids: string[]) => defHttp.request<boolean>({ ...Api.Delete, params: ids });
```

- `ServicePrefixEnum`(`enums/commonEnum.ts`)：`BASE` / `SYSTEM` / `OAUTH` / `GATEWAY` / `GENERATOR` / `ACTIVITI` / `LINK` / `RULE` / `MQS` / `VIDEO` / `SOPADMIN`；另有别名 `TENANT`=`/system`、`FILE`=`MSG`=`/base`。前缀必须与网关路由 Path 一致。
- 分页入参 `PageParams<T>{ model, current, size, sort?, order?, extra? }`；列表页用 `beforeFetch: handleFetchParams`(`utils/thinglinks/common.tsx`)把搜索表单组装成这个结构。
- 例外：规则脚本模块路径是 `groovyScript`(文件 `api/iot/rule/groovy/ruleGroovyScript.ts`)；在线调试走 `ServicePrefixEnum.MQS` 的 `transform/debug`。

> 新接口写好后，**还要在后端资源里登记**(资源维护 → 接口)，否则网关默认 403。见 `routing-permission.md`。

## 类型 / Model

`src/api/<模块>/model/<entity>Model.ts` —— 导出 SaveVO / UpdateVO / ResultVO / PageQuery 等 TS 类型。

## 接口位置

- `src/api/iot/link/`：product / productProperty / productService / productCommand(Request/Response) / productTopic / productVersion / productVersionChangeLog / productPublishRecord / device / deviceAction / deviceCommand / deviceLocation / deviceQrcode / deviceShadow / group / ota / operationMaintenance / dashboard / operator。
- `src/api/iot/rule/`：alarm(alarm / channel / record)/ engine(linkage 的 linkage / conditionAction / executionLog / notification，chained)/ groovy(ruleGroovyScript / transformDebug)/ integration(dataSource / dataBridge / subscriptionSource / bridgeExecutionTrace)/ plugin(pluginInfo / pluginInstance)/ dashboard。
- `src/api/iot/mqs/bus/`：只剩 `stats.ts`(今日分发、阶段、投递、健康度、维度统计)。手工发送测试 `bus/test.ts` 已删除，后端 `DeviceBusTestController` 与 Kafka 手工发送接口也一并移除了，**不要再加回手工发消息的入口**。
- `src/api/video/`：见 `video-pages.md`。
- 个人中心 MCP 凭证：`src/api/basic/system/defMcpCredential.ts`(见 `project-structure.md`)。
- 平台与企业管理(`basic` / `devOperation` / `card` / `open` / `thinglinks` / `sys`)：见 `platform-pages.md`。注意 `api/card/**` 没用 `ServicePrefixEnum`，前缀直接写死 `'/card'`；枚举里的 `ACTIVITI`(`/activiti`)在两版 cloud 都没有对应服务和网关路由。

> 规则脚本接口(page / detail / saveGroovyScript / updateGroovyScript / copy / deleteGroovyScript / runDirectCompile / execStat)与 `transformDebug.ts#debugTransform` 的字段、权限见 `rule-script-debug.md`。

---

> 📌 核对基线：2026-12-19，商业版 `thinglinks-web-pro`(`feature/2026.12-feature-syncCode`，1.0.9)；开源版 `thinglinks/thinglinks-web`(`feature/202612_v1.5`)抽查；网关与后端校验对照 `thinglinks-cloud-pro-datasource-column`(同分支)。

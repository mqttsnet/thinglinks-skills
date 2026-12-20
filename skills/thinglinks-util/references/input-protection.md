# 输入防护:XSS 过滤与参数校验(xss-starter / validator-starter)

两个 starter 都经 `thinglinks-all-boot` 进到 cloud 每个 `*-server` 的 classpath;两条线代码逐字相同。
它们只作用于 **Servlet** 应用,网关(WebFlux)不经过这里。

## XSS 过滤(thinglinks-xss-starter)

`XssAuthConfiguration`(登记在 `AutoConfiguration.imports`),配置前缀 `thinglinks.xss`(`XssProperties`):

| 属性 | 默认 | Nacos `common.yml` |
| --- | --- | --- |
| `enabled` | true | true |
| `request-body-enabled` | false | false |
| `patterns` | `/*` | — |
| `order` | 1 | — |
| `ignore-paths` | `favicon.ico`、`/**/doc.html`、`/**/swagger-ui.html`、`/webjars/**`、`/v2/**`、`/swagger-resources/**`、`/static/**`、`/public/**`、`/actuator/**`、`/**/noxss/**` 等 | — |
| `ignore-param-values` | `noxss` | `noxss` |

### 实际清洗了什么

`XssFilter` 把请求包成 `XssRequestWrapper`,只覆盖了 `getParameter` / `getParameterValues` / `getParameterMap` / `getQueryString` / `getHeader`:

- **query 参数、表单参数、请求头**会被清洗(先 AntiSamy `antisamy-slashdot-1.4.4.xml`,再一组正则去掉 `<script>`、`eval(...)`、
  `expression(...)`、`url(...)`、`javascript:`、`vbscript:`、`onload…=`、`onmouseover…`、`alert…`,最后把 `&lt; &gt; &quot; &amp;` 还原)。
- **JSON 请求体默认不清洗**。只有 `request-body-enabled=true` 时才给 Jackson 注册 `XssStringJsonDeserializer`
  (所有 `String` 反序列化都过一遍),两条线的 Nacos 模板都没开。cloud 绝大多数写接口是 `@RequestBody` JSON,所以
  **存储型 XSS 的防线在前端渲染转义,不在这个 filter**。

### 会误伤的地方

- 正则是按子串删的:值里出现 `alert`(大小写不敏感)会**从 `alert` 起到结尾整段删掉**,`url(...)`、`expression(...)` 同理。
  查询参数里的规则名、告警编码之类如果含这些词,到 Controller 时已经被截断 —— 现象是「查不到」而不是报错。
- 请求头也会被清洗(`getHeader`)。自定义头里的 JSON、签名串含 `<`、`url(` 时会被改写。
- 需要原样透传的参数:值里带 `noxss` 子串、或请求路径命中 `/**/noxss/**`,整段跳过清洗。
  ⚠️ 这也意味着**任何人只要在值里加上 `noxss` 就能绕过清洗**,不要把它当安全边界。

## 参数校验(thinglinks-validator-starter)

启用:主类标 `@EnableFormValidator`(`@Import(ValidatorConfiguration.class)`)。两条线 cloud 的 18 个服务入口都标了。

`ValidatorConfiguration` 注册:

- `validator`:Hibernate Validator,**`fail_fast=true`**(遇到第一个违反就停)。`AbstractGlobalExceptionHandler` 对
  `MethodArgumentNotValidException` 只取第一个字段错误返回,两者配合,前端一次只看到一条提示。
- `MethodValidationPostProcessor`:类上 `@Validated` 时方法参数上的约束生效,违反抛 `ConstraintViolationException`(→ 400 / `BASE_VALID_PARAM`)。
- 自定义约束映射(`ValidatorUtils.warp`):`@NotNull` / `@NotEmpty` / `@Length` 额外支持 `IValidatable` 包装类型;
  thinglinks-annotation 的 `@NotEmptyPattern`(空值放行,非空才按 `regexp` 校验,cloud 用于手机号、邮箱、身份证、用户名、密码)与
  `@PlainTextRequired`(拒绝 `ENC@` 格式的输入,防止把密文当明文写回;cloud 用在 `LoginParamVO.username` 等)。
- `FormValidatorController`:`/form/validator?formPath=<接口路径>` 与 `/form/validator/<接口路径>`(未限定 HTTP 方法),按目标 Controller 方法参数上的
  `@Validated` 分组,把约束转成前端可用的规则描述(`FieldValidatorDesc`)。web 的 `formValidateService.ts` 调它生成表单校验;
  cloud `IgnoreProperties` 把 `/form/validator/**` 和 `/*/form/validator/**` 放进了免鉴权名单。

工具方法(不经 Spring):`ValidatorUtils.validateFast(obj)`(失败抛 `BizException`)、`validateFastSneaky` / `validateAllSneaky`(返回违反集合,
后者给 Excel 导入用,会读 `@ExcelProperty` / `@Schema` 做字段名)。

### 写新接口时

1. `@RequestBody` 参数加 `@Validated`(更新用 `@Validated(SuperEntity.Update.class)`,mvc 基类就是这么写的)。
2. 「可空但填了就要合法」用 `@NotEmptyPattern`,不要用 `@Pattern`(后者对空串也校验)。
3. 会被回显再提交的敏感字段加 `@PlainTextRequired`,配合 [sensitive-field-encryption](sensitive-field-encryption.md) 的 `ENC@` 规则。
4. 不要指望 XSS filter 处理 JSON 字段;富文本字段在输出端转义或白名单渲染。

---

> 📌 **最后核对**:2026-12-19,对照商业版 `thinglinks-util-pro` 的 thinglinks-xss-starter / thinglinks-validator-starter / thinglinks-annotation
> (与开源版逐字相同)、商业版 cloud 各 `*ServerApplication`、`IgnoreProperties`、Nacos `common.yml` 与 web `formValidateService.ts`。

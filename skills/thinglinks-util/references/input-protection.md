# 输入防护(xss-starter / validator-starter)

> 官网:[分层与编码规范](https://thinglinks.mqttsnet.com/develop/backend/conventions.md)、[配置项参考](https://thinglinks.mqttsnet.com/develop/reference/configuration.md)。本篇只写官网没有的代码细节。

两条线代码相同,只作用于 Servlet 应用,网关(WebFlux)不经过。

## XSS 过滤实际做了什么

`XssRequestWrapper` 清洗 query / 表单参数和请求头(AntiSamy,再按正则删 `<script>`、`eval(...)`、`expression(...)`、`url(...)`、
`javascript:`、`onload=`、`alert` 等)。JSON 请求体默认不清洗(`thinglinks.xss.request-body-enabled=false`),**自由文本在前端渲染时必须转义**。

- 按子串删:值里出现 `alert`(大小写不敏感)会**从该处截到结尾**。规则名、告警编码含这些词时现象是「查不到」而不是报错。
- 请求头也会改写,自定义头里的 JSON、签名串要注意。
- 它是参数清洗,不是安全边界:输出端必须转义。路径命中 `/**/noxss/**` 的接口不清洗。

## 参数校验

主类标 `@EnableFormValidator` 启用(`ValidatorConfiguration`)。

- Hibernate Validator 开了 **`fail_fast`**,全局异常也只取第一个字段错误,前端一次只看到一条。
- `@NotEmptyPattern`:空值放行,非空才校验(`@Pattern` 对空串也校验)。
- `@PlainTextRequired`:拒绝 `ENC@` 输入,防止把密文当明文写回;会回显再提交的敏感字段要加(见 [core-utils](core-utils.md))。
- `@NotNull` / `@NotEmpty` / `@Length` 额外支持 `IValidatable` 包装类型。
- 前端规则接口 `FormValidatorController`:`/form/validator?formPath=<接口路径>`,cloud 把 `/form/validator/**` 放进了免登录名单。
- 不经 Spring 的工具:`ValidatorUtils.validateFast`(抛 `BizException`)、`validateAllSneaky`(返回违反集合,Excel 导入用)。

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(商业版 `thinglinks-util-pro`、cloud 与 web,util 部分与开源版相同),官网比对 2026-12-22。

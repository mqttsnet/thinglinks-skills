# 加一个工具的完整步骤

1. 在 `ai/tool/<域>/<对象>/` 写能力类,返回**显式构造**的对象,不透传下游实体或 VO
2. 在**所属能力域的 `ToolGroup`** 里加一条 `ToolDefinition`(设备类进 `IotDeviceToolGroup`,
   以此类推);同步更新 `ToolInstructions`,填 `readOnly`、`outputSchema` 与 **`scope`**。
   `scope` 必填:取 `McpScope` 里的码,按**敏感度**选(只读调用者本人 → `platform:self`;
   会横向读到他人 → 单独成档),只有接入自检这类工具才用 `McpScope.UNRESTRICTED`。
   漏填或填了不认识的码,`ToolDefinition` 构造期直接抛。
   **不要碰 `McpServerConfiguration`、`McpToolAdapter` 或 `McpScopedTransport`** —— 装配层与协议适配层都不认识具体工具
3. 补单元测试
4. 重启后 curl 验 `tools/list` 与 `tools/call` —— **经网关**(`/ai/mcp`)、用「全部能力」作用域的凭证;
   再用一把**没勾该域**的凭证确认它不在清单里、硬调返回作用域拒绝
5. 挂真实客户端复验

## 第 4 步必须做的两件事

**带可选入参的工具要额外用空参数 `{}` 调一次。** 不传参数是模型最常走的路径,
而这条路径上的错误单元测试照不到,见 `hard-rules.md` 可选入参那条。

**看返回的是 `structuredContent` 还是 error。** 声明了 `outputSchema` 就会强制校验,
mock 掉 Facade 的单测跨不到序列化那一层。

## 第 5 步为什么不能省

`tools/list` 通过只说明工具装上了,不说明模型会用它。真实客户端复验看的是另一件事:
**用户问一句自然语言,模型会不会选中这个工具。** 选不中,多半是 `description` 写成了
「这是什么」而不是「什么时候用」,或者忘了在 `ToolInstructions` 里提。

## 新开一个能力域时

现有八个域之外要新起一组,除了写类本身还有两件事,漏了都是静默的:

- **标 `@Component`** —— 漏了,这一组的工具会在 `tools/list` 里静默消失,
  `ToolGroupScanningTest` 守着
- **加进 `ToolCatalogTest` 的分组清单** —— 不加,
  那边的只读注解、描述长度、服务器说明一致性几条断言就照不到新组的工具
- **要不要新开一个作用域码** —— 新域的敏感度与已有码都不同时,在 `McpScope` 里加码、
  同时进 `KNOWN` 与 `LABELS`(控制台选项由服务端 `/scopes` 下发,前端补 i18n 即可;
  缺翻译时回落服务端名字)。`ToolScopeTest` 钉着码集合、`McpScopeContractTest` 守着选项同源。
  **码是外部契约**:签发出去就存在用户的凭证里,不能改名、不能拿退役的码表达新含义,
  要改就写迁移把存量凭证一起改

## 新增工具后要同步的地方

- `ToolInstructions`(测试会红,忘不了)。条目必须是「- 工具名 」开头的一行加缩进续行 ——
  `forTools` 按这个格式按作用域裁剪,格式不对时被裁掉的工具会留下没有主语的续行
- skill 的 `orchestration/domains/<域>.md`:这个工具在什么问题下被选中、和谁是一对
- 若它让某条排查流程成为可能,补 `workflows/`,并在该篇 `requires` 里声明工具名

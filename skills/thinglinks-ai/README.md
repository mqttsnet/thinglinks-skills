# thinglinks-ai

ThingLinks **MCP 服务**的使用与建设规范:什么问题选哪个工具、怎么串起来、返回的字段是什么意思、什么不能说。凭证申请和客户端接入见官网[平台 MCP 服务](https://thinglinks.mqttsnet.com/ai/mcp-server)。

```bash
npx skills add mqttsnet/thinglinks-skills@thinglinks-ai -g
```

## 维护

- `orchestration/`、`boundaries/`、`workflows/` 会被面向客户的 AI 运行时加载,**不出现类名、模块路径、SQL 与表名**;`server/` 只给开发 agent。
- 新增走加文件:能力域放 `orchestration/domains/`,场景放 `workflows/<域>/`,front matter 的 `requires` 写全依赖的工具名。
- 加工具后跑 `scripts/check_tool_drift.py` 对账,用经网关地址和"全部能力"作用域的凭证。
- 改动 `workflows/` 或 `boundaries/` 后跑一遍 `evals/`。

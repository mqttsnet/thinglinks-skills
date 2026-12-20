<div align="center">

# ThingLinks Skills

**面向 [ThingLinks](https://github.com/mqttsnet/thinglinks) 物联网平台的 Agent Skills 合集。**

结构化、按需加载的知识包,让任意 AI Agent(Claude Code · Codex · Cursor)秒变 ThingLinks 专家。

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](./LICENSE)
[![Skills](https://img.shields.io/badge/skills-7-brightgreen.svg)](#-技能列表)
[![Powered by skills.sh](https://img.shields.io/badge/powered%20by-skills.sh-7c3aed.svg)](https://skills.sh/)
[![ThingLinks](https://img.shields.io/badge/platform-ThingLinks-0960bd.svg)](https://github.com/mqttsnet/thinglinks)

[English](./README.md) · **简体中文** · [日本語](./README.ja.md) · [한국어](./README.ko.md)

</div>

---

## ✨ 什么是 Agent Skills?

Agent Skills 是结构化的知识包,为 AI Agent 提供某领域**按需加载**的深度上下文。每个 skill = 精简的 `SKILL.md` 索引 + 聚焦的 `references/*.md`(渐进式披露)+ 可直接复制的 `assets/`。Agent 只拉取当前任务需要的部分 —— 上下文精简,答案**扎根真实代码**而非臆测。

本仓库收录 **[ThingLinks](https://github.com/mqttsnet/thinglinks)** 物联网平台(Java 包名 `com.mqttsnet.thinglinks`)的官方 skills。**skill 名与平台代码仓库 1:1 对应**,一看就知道哪个 skill 管哪个仓。

## 📦 技能列表

| Skill | 对应仓库 | 帮你做什么 |
| --- | --- | --- |
| [`thinglinks-cloud`](./skills/thinglinks-cloud/) | 云平台 —— **系统基础** / **IoT** / **流媒体** | **三域。** *IoT:* 规则脚本、协议信封、TopicHandler、下行、物模型、TDengine+影子、ACL、WS 广播。*系统基础:* WebFlux 网关、Sa-Token、内部接口、网关未登记接口默认拒绝、服务间调用(Spring HTTP Interface,商业版另有服务间签名)、DATASOURCE_COLUMN 多租户与数据范围、会话版本失效、产品清单、Nacos/Seata 部署、XXL-Job 定时任务。*IoT* 另含场景联动触发。*流媒体:* GB28181 与级联、ONVIF、RTSP、JT/T 1078(ZLMediaKit)、每节点 Hook 凭据、设备在线状态。 |
| [`thinglinks-edge`](./skills/thinglinks-edge/) | 独立 Edge 产品 —— Manager + Node-RED | **设备接入与现场维护。** 19 个内置协议模板的选择与试读、点表配置、物模型映射、点位告警与异常检测、自动诊断、只读 Edge MCP、云边数据/在线状态/命令排障、实例与组件管理、升级和备份恢复。 |
| [`thinglinks-util`](./skills/thinglinks-util/) | 框架底座 —— 协议 / 脚本 / 缓存 / 消息 / core | 协议**编解码**、Groovy 执行与安全边界、typed **cache-aside 与锁**、Kafka/RocketMQ、桥接 SPI、敏感字段加密、ID/Jackson/topic/HLC 工具和构建发行规则。 |
| [`thinglinks-web`](./skills/thinglinks-web/) | 前端控制台 —— Vue3 + Vben | IoT 与视频页面、defHttp API、路由权限与网关接口登记、共享组件、规则脚本调试、场景联动与通知、产品清单/构建门禁、浏览器配置安全、i18n 与开发准则。 |
| [`bifromq-plugin`](./skills/bifromq-plugin/) | BifroMQ broker 插件 —— `bifromq-plugin-pro` / monorepo `bifromq-plugin/` | 认证与 ACL、Kafka 事件契约、setting/限流真实边界、运行时配置与日志安全、兼容版本、打包和部署。 |
| [`thinglinks-workspace`](./skills/thinglinks-workspace/) | 工作区结构 —— 开源版 monorepo ↔ 商业版独立仓 | **仓库与路径定位。** 工程映射(cloud / web / web-visualize / job / bifromq-plugin / util)、开源版 1.5.0 已同源与仍有差异之处、治理文件归口、独立**版本线** + `bump-version.sh`、`changelogs/` 每版一文件、Nacos 模板**占位符规则**、永不提交清单、提交风格、**安全基线**(硬性指标检查表)。 |
| [`thinglinks-ai`](./skills/thinglinks-ai/) | AI 服务 —— MCP 调度与运行时边界 | **用好和造好这个 MCP。** 什么问题选哪个工具、怎么串、返回字段到底是什么意思、什么绝对不能说(只读、身份服务端注入、组织级数据范围默认不加、凭证作用域),场景工作流(设备离线、数据不更新、阈值复核、异常交叉验证、故障分诊),以及加工具的服务端规则。 |

## 🚀 安装

通过 [Skills CLI](https://skills.sh/),按需安装:

```bash
# 全局(-g)所有项目可用;去掉 -g 仅当前项目
npx skills add mqttsnet/thinglinks-skills@thinglinks-cloud -g
npx skills add mqttsnet/thinglinks-skills@thinglinks-edge -g
npx skills add mqttsnet/thinglinks-skills@thinglinks-util  -g
npx skills add mqttsnet/thinglinks-skills@thinglinks-web   -g
npx skills add mqttsnet/thinglinks-skills@bifromq-plugin   -g
npx skills add mqttsnet/thinglinks-skills@thinglinks-workspace -g
npx skills add mqttsnet/thinglinks-skills@thinglinks-ai        -g
```

装完后,Agent 会在相关场景**自动触发** —— 比如你提到 ThingLinks、规则脚本、设备上行/下行、物模型、设备影子、网关/鉴权/多租户、缓存与锁、敏感字段加密、Kafka/RocketMQ、流媒体/GB28181 或 BifroMQ 认证/ACL 时。

## 🧱 skill 怎么搭

```
<skill>/
├── SKILL.md          # 索引:架构总览 + References Index + 反幻觉护栏
├── references/*.md   # 聚焦子主题文档,按需加载(渐进式披露)
├── assets/           # 可抄起始骨架(需要时)
└── agents/openai.yaml# 跨工具接口(Codex / OpenAI)
```

- `thinglinks-cloud` —— 44 篇 references(**`system/` · `security/` · `iot/` · `video/`**,含服务间调用与签名、网关接口登记、产品配置、内部接口治理、定时任务、平台与企业管理、开放平台、场景联动、告警与通知、数据桥接、规则插件、设备/产品管理面、物联卡、运行时调试、设备接入/测试)+ 3 个 Groovy 骨架 + Mermaid 架构图
- `thinglinks-edge` —— 11 篇 references（设备接入 / 协议配置 / 云边诊断 / 在线状态 / 命令 / 点位告警 / Edge MCP / 角色与系统设置 / 部署维护 / 故障定位 / 开发入口）+ 接入信息表与行为用例
- `thinglinks-util` —— 15 篇 references(协议 / Groovy / 缓存 / 加密 / core / Kafka / RocketMQ / 桥接 / cloud-starter / 扩展库引擎 / 构建发行,另有 35 个模块目录、服务端 Web 底座、输入防护、线程池)
- `thinglinks-web` —— 11 篇 references(结构 / API / 路由权限 / 开发准则 / 组件 / IoT 页面 / 视频页面 / 平台与企业页面 / 脚本调试 / 场景联动与通知 / 产品构建安全)
- `bifromq-plugin` —— 6 篇 references(认证 ACL / 事件 / setting 与限流 / 部署 / 运行时安全 / 构建发行)
- `thinglinks-workspace` —— 1 篇 reference(`security-baseline` 安全硬性指标)
- `thinglinks-ai` —— 42 篇 reference(按域的工具调度、安全边界、场景工作流、服务端建设规则)+ 工具对账与用例自检脚本

## 🏷️ 命名规范

仓库 = 命名空间;**skill 名与平台代码仓库 1:1 对应**(不加 `-dev` 后缀):

| Skill | 对应仓库 |
| --- | --- |
| `thinglinks-cloud` | 云端业务平台 —— `broker` / `mqs` / `rule` / `link` / `public` / `ai`,以及拆成独立工程的 XXL-Job 调度中心 |
| `thinglinks-edge` | 独立边缘产品 —— 现场设备接入、Node-RED 实例、Cloud 对接与维护 |
| `thinglinks-util` | 框架底座 —— 协议 / 脚本 / 缓存 / 消息 / core |
| `thinglinks-web` | 前端控制台 —— Vue3 |
| `bifromq-plugin` | BifroMQ broker 插件 —— `bifromq-plugin-pro` |
| `thinglinks-ai` | AI 服务 —— MCP 调度、回答边界,以及 MCP 服务本身 |
| `thinglinks-workspace` | 不对应单个仓 —— 两条产品线的仓库地图 |

## 🔗 相关项目

- **[ThingLinks](https://github.com/mqttsnet/thinglinks)** —— 这些 skill 所文档化的企业级物联网平台。
- 更多见 [**@mqttsnet**](https://github.com/mqttsnet) —— ThingLinks 背后的组织。

## 🤝 贡献

欢迎 PR:

- 每篇 `references/*.md` 聚焦**一个**子主题 —— 别堆进 `SKILL.md`,新增 reference 并在索引里链上。
- 内容**以真实代码为准**;易变字段名/签名注明 _"核对 `com.mqttsnet.thinglinks.*`"_,不要硬编码。
- 每个 `SKILL.md` 的 `description` 写得**具体、场景化** —— 它是触发器。
- 一个 skill 对应一个仓库(遵循上面的命名规范)。

## 📄 许可

[Apache-2.0](./LICENSE) © [mqttsnet](https://github.com/mqttsnet)

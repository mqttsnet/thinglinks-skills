# 可视化大屏(thinglinks-view)

> 官网:[大屏可视化](https://thinglinks.mqttsnet.com/guide/visualize.md)、[大屏发布、嵌入与取数接口](https://thinglinks.mqttsnet.com/develop/business/visualize/publish.md)、[大屏编辑器定制](https://thinglinks.mqttsnet.com/develop/business/visualize/editor.md)。本篇只写官网没有的代码细节。

服务 `thinglinks-view-server`,网关 `/view`,表 `view_project`、`view_project_template`。编辑器是独立前端(见 [`thinglinks-workspace`](../../../thinglinks-workspace/SKILL.md))。以下没标版本的只适用于商业版 1.0.9。

- **发布的是副本**:`updateProjectStatus` 发布时把 `content` 拷进 `published_content`,预览和分享都读副本。改了画布要重新发布,访客才看得到。
- 大屏是企业共用数据:全员可看,修改、发布、删除按数据范围检查。

## 组件直接用平台数据

`POST /platformData/query`(`PlatformDataServiceImpl`),画布里 `requestDataType = 3`,绑定在 `request.platform`。

| `source` | 内容 |
| --- | --- |
| `DEVICE_LATEST` / `DEVICE_HISTORY` | 设备属性的最新值 / 趋势(默认 60 分钟,最多 300 个点) |
| `DEVICE_STATS` | 设备总数、在线、离线、未连接 |
| `ALARM_RECENT` | 最近告警(默认 20 条) |

取数借用 `DeviceMcpFacade`、`RuleMcpFacade`,按当前员工的数据范围过滤。改这两个 Facade 的返回字段会同时影响 MCP 工具和大屏。

## 免登录分享

表 `view_project_share`,一个大屏一条;管理接口 `/projectShare/{projectId}`(用发布权限),访客接口 `/anyUser/projectShare/open`、`/data`。

- **访客看到的平台数据按分享人的权限取**,分享人 = 最后保存分享设置的人。他被移出部门或改了角色,访客看到的也跟着变。
- 访客只能取已发布内容里绑定过的组件数据;请求头、Cookie 和设备标识不下发。接口类组件要目标接口自己允许匿名访问。
- 打开后拿到票据,12 小时没有取数就失效(「请重新打开分享链接」);组件数据缓存 5 秒。
- 密码输错 10 次要等 10 分钟。停用、过期、取消发布、换链接后,旧链接都提示「分享不存在，或者已经失效」。

开源版 1.5.0 没有平台数据和这套分享。

---

> 📌 **最后核对**:2026-12-25,商业版 `298746039`(1.0.9);开源版 `fa656ad7` 只确认了没有这些表和接口。

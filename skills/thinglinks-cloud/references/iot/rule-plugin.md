# 规则插件(插件包 · 实例 · 安装映射)

> 官网:[插件管理](https://thinglinks.mqttsnet.com/guide/plugin.md)、[协议插件开发](https://thinglinks.mqttsnet.com/develop/extend/protocol-plugin.md)。本篇只写官网没有的代码细节。

插件引擎是 util `thinglinks-plugins-starter` 引入的 `exp-plugin-manager-springboot-starter` 1.1.1(open-exp,`PluginServer`),**不是 pf4j**(`thinglinks-rule/README.md` 第 7 节写错)。

## 代码

- `PluginInfoServiceImpl` / `PluginInstanceServiceImpl`。表:`plugin_info`(`status` 0 上传 / 1 预加载成功 / 2 失败)、`plugin_instance`、`plugin_instance_mapping`(安装后自动写)、`plugin_instance_heartbeat`。
- 心跳表**没有任何写入方**;starter 1.1.1 的 `heartbeat` 只打日志。`healthy` 是登记值,以 Nacos 为准。
- 安装:`POST /pluginInfo/installOrUninstall` → RestTemplate 调 `http://{machine_ip}:{machine_port}/inner/ruleOpen/installPlugin` → 目标实例 `PluginServer.install`。卸载 `DELETE /inner/ruleOpen/uninstallPlugin`。
- `machine_port` 是规则服务的 HTTP 端口(默认 18786),不是插件引擎的 `plugin.server.port`(18787)。
- 删除有两条路:控制台列表走通用 `DELETE /rule/pluginInfo`,只删记录;`/pluginInfo/deletePluginInfo/{id}` 先卸载再删,没有任何安装映射时报「无插件实例可卸载」。
- 平台业务代码(mqs / broker / rule)**不调用任何插件扩展点**,`type=设备协议` 没接进上行链路;能力全靠插件自身。
- 插件只加载在收到请求的那个 JVM;重启后能否恢复取决于 open-exp 的 `plugins_path`。

## 安装请求签名(商业版)

`signIfRegisteredRuleInstance`:实例的 `(machine_ip, machine_port)` 与 Nacos 里某个 `thinglinks-rule-server` 实例**完全一致**才带 `X-Thinglinks-Internal-Auth`。容器 IP / 宿主机 IP / NAT 不一致时目标返回 403,控制台只显示「安装插件失败」,rule 日志有 `[internal-auth] 实例 … 未注册为规则服务`。

## 排查

| 现象 | 先看 |
| --- | --- |
| 安装失败 | 商业版比对实例 IP / 端口与 Nacos;目标实例日志 `Plugin installation failed`、`Failed to retrieve plugin file URLs` |
| 「安全扫描」总失败 | 开源版 1.5.0 的 `SecurityScanUtil` 依赖 `mvn`,rule 镜像里没有,不可用;商业版 1.0.9 已下线该功能 |

---

> 📌 **最后核对**:2026-12-22,代码核对 2026-12-19(`3eb45c6a0` 及 starter 1.1.1),删除路径 2026-12-22 对照两仓 `feature/2026.12-feature-syncCode`;官网比对 2026-12-22。

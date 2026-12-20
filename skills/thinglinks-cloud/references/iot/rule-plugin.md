# 规则插件(插件包 · 规则服务实例 · 安装映射)

`thinglinks-rule` 的插件管理:上传一个插件 jar,预加载读出元信息,再安装到指定的**规则服务实例**(`thinglinks-rule-server` 进程)里。插件引擎是 util `thinglinks-plugins-starter` 引入的 `exp-plugin-manager-springboot-starter` 1.1.1(open-exp 类加载容器,`PluginServer`),**不是 pf4j**(`thinglinks-rule/README.md` 第 7 节写 pf4j,以代码为准)。控制台页面「插件信息」「插件实例信息」(前端 `views/iot/rule/plugin/pluginInfo`、`pluginInstance`)。两版代码一致,只有商业版在安装 / 卸载请求上加了服务间签名。

## 模型(租户库,`PluginInfoServiceImpl` / `PluginInstanceServiceImpl`)

| 表 / 实体 | 是什么 | 要点 |
| --- | --- | --- |
| `plugin_info` / `PluginInfo` | 插件包元信息:`file_id`(文件服务里的 jar)、`plugin_identification` / `plugin_code` / `version`(预加载后从包里回填)、`status`(0 上传 / 1 预加载成功 / 2 预加载失败)、`type`(0 设备协议 / 1 业务)、`run_mode`(0 单节点 / 1 集群)、`level`(0 系统 / 1 用户)、扫描字段 | 同一 `plugin_identification` 只允许一条预加载成功 |
| `plugin_instance` / `PluginInstance` | 一台规则服务实例的登记:`instance_identification`(唯一)、`machine_ip` + `machine_port`、端口区间、仿 Nacos 的 weight / healthy / ephemeral / cluster 字段 | **管理端手工登记**;`/pluginInstance/getAvailableInstances` 只是列出 Nacos 里 `DEFAULT_GROUP` 下的 `thinglinks-rule-server` 实例供选择 |
| `plugin_instance_mapping` / `PluginInstanceMapping` | 哪个插件装在哪个实例上(`port` 取实例端口,`port_type=HTTP`) | 安装成功后自动写入,用于防重复安装和卸载 |
| `plugin_instance_heartbeat` / `PluginInstanceHeartbeat` | 只有通用 CRUD | **没有任何代码写这张表**;`PluginClientServiceImpl` 每 30s 调一次 `PluginServer.heartbeat`,而 starter 1.1.1 的实现只打日志 |

## 安装 / 卸载流程

```
控制台 POST /pluginInfo/installOrUninstall {pluginId, instanceId, status: 0 安装 / 1 卸载}
  ▼ PluginInfoServiceImpl.installPluginForInstance(已有映射则报「插件已经安装在实例上」)
  ▼ RestTemplate POST http://{machine_ip}:{machine_port}/inner/ruleOpen/installPlugin?tenantId&pluginId&instanceId
     头:TenantId;商业版另加 X-Thinglinks-Internal-Auth(见下)
  ▼ 目标实例 RuleOpenInnerController.installPlugin → PluginInfoServiceImpl.installPlugin
     → 文件服务取 jar URL → PluginServer.install(下载 + 加载进本 JVM)→ 写 plugin_instance_mapping
卸载:DELETE /inner/ruleOpen/uninstallPlugin → PluginServer.unInstall(pluginIdentification, tenantId) → 删映射
删除插件:/pluginInfo/deletePluginInfo/{id} 先逐个实例卸载再删记录;没有任何映射时直接报「无插件实例可卸载」,从未安装过的插件删不掉
```

- `machine_port` 要填规则服务的 **HTTP 端口**(默认 18786,即 Nacos 注册端口),不是 `plugin.server.port`(18787,插件引擎自己的端口)。
- 商业版 `signIfRegisteredRuleInstance`(提交 `3eb45c6a0`):只有当实例的 `(machine_ip, machine_port)` 与 Nacos 里某个 `thinglinks-rule-server` 实例的 `(ip, port)` 完全一致时才签名。理由是实例地址可以在管理端随便填,签名在有效期内等同内部凭证,不能发往任意地址。**登记的 IP 与 Nacos 注册 IP 不一致**(容器 IP / 宿主机 IP / NAT)时请求不带签名,目标实例返回 403「请通过网关访问」,控制台只显示「在实例上安装插件失败」;rule 日志会有 `[internal-auth] 实例 … 未注册为规则服务，请求不带服务间签名`。开源版 1.5.0 不签名;待合入:`fix/security-sync-from-pro` 起开源版同样按 Nacos 注册实例签名。
- 平台代码里**没有调用插件扩展点的地方**(mqs / broker / rule 业务都不查已装插件),`type=设备协议` 也没有接进上行链路;插件要靠 open-exp 把自身的 Bean / 接口挂进规则服务(`plugins_spring_url_replace_enable`),具体能力以插件自身为准(核对插件包)。
- 插件只加载在收到安装请求的那个 JVM 里;多副本要逐个实例安装。rule 重启后已装插件能否自动恢复取决于 open-exp 的 `plugins_path` / 落库行为,核对 starter。

## 配置(`thinglinks-rule-server.yml`)

`exp_enable: true` · `plugins_path: exp-plugins` · `plugins_work_dir: exp-workdir` · `plugins_spring_url_replace_enable: true` · `plugin.server.port: 18787` · `plugin.application.name: ${spring.application.name}` · `exp_object_field_config_json`(给 `PluginResultVO` 扩展 `tenantId` 字段)。

## 排查

| 现象 | 先看 |
| --- | --- |
| 安装失败 | 商业版先比对 `plugin_instance` 的 IP / 端口与 Nacos 注册值;目标实例日志 `Plugin installation failed`;文件服务能否取到 jar URL(`Failed to retrieve plugin file URLs`) |
| 预加载失败(`status=2`) | jar 不是 open-exp 插件包,或缺启动类 / 配置;同标识已有预加载成功的记录会报「此插件已存在」 |
| 「安全扫描」总失败 | `SecurityScanUtil` 在服务进程里用 `bash -c` 跑 `mvn dependency-check:check`,rule 镜像(`thinglinks-rule-server/Dockerfile`,基于 `eclipse-temurin:25-jdk`)不带 mvn;且扫描入口 `scanAndSavePluginResult` 把 `file_id` 原样当下载 URL 用,基本不可用。待合入的商业版 `hotfix/2026.12-cloud-security-batch`、开源版 `fix/cloud-security-batch` 下线了这项扫描(删除 `SecurityScanUtil`,接口固定返回「插件安全扫描未启用」,不下载、不起进程) |
| 实例心跳 / 健康状态不变 | 心跳表没有写入方,`healthy` 只是登记值,不代表实例真实存活;以 Nacos 为准 |

---

> 📌 **最后核对**:2026-12-19,商业版 `thinglinks-cloud-pro-datasource-column`(`feature/2026.12-feature-syncCode`,含 `3eb45c6a0` 安装请求签名)rule 模块与 `exp-plugin-manager-springboot-starter` 1.1.1 源码;开源版 `thinglinks`(`feature/202612_v1.5`)除签名外一致,签名在 `fix/security-sync-from-pro`(待合入)。

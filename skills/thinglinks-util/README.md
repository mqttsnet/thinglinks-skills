# thinglinks-util

ThingLinks **框架底座**开发辅助 Agent Skill，覆盖协议编解码、Groovy 脚本引擎、缓存与锁、Kafka/RocketMQ/RabbitMQ、桥接 SPI、敏感字段加密、core 工具、服务间调用底座、时序扩展库、服务端 Web 底座(统一返回与异常、mvc 基类、回显、操作日志、接口扫描)、输入防护、线程池与异步上下文、35 个模块目录和构建发行边界。适用商业版 `thinglinks-util-pro`(1.0.9)与开源版 monorepo `thinglinks-util/`(1.5.0)。

> 同家族:`thinglinks-cloud`(云端业务)、`thinglinks-web`(前端)。

## 结构

```
thinglinks-util/
├── SKILL.md
├── references/
│   ├── protocol-codec.md   # protocol-starter:信封编解码/加解密/签名
│   ├── groovy-engine.md    # groovy-engine-starter:执行器/绑定/编译缓存/脚本安全检查
│   ├── cache-starter.md    # cache-starter:后端差异/List/锁
│   ├── sensitive-field-encryption.md # ENC@/AES/MyBatis TypeHandler
│   ├── core-utils.md       # thinglinks-core:ID/Jackson/topic/HLC
│   ├── kafka-starter.md    # Kafka 生产消费边界
│   ├── rocketmq-starter.md # RocketMQ 上下文透传
│   ├── databridge-starter.md # 桥接 SPI
│   ├── cloud-starter.md    # 服务间调用:HTTP Interface/header 透传/连接池/灰度
│   ├── tds-extend-db.md    # tds-starter 与扩展库三引擎
│   ├── build-release.md    # 两条发版线、产品配置检查、jar 授权文件、构建和发布边界
│   ├── starters-catalog.md # 35 个模块目录:用途/配置前缀/装配方式/cloud 用没用
│   ├── web-foundation.md   # R/全局异常/BaseConfig/mvc 基类/回显/操作日志/接口扫描
│   ├── input-protection.md # XSS 过滤与参数校验
│   └── thread-pool.md      # dynamic-tp、ContextAwareExecutor、@Async 与上下文
└── agents/openai.yaml
```

## 安装

```bash
npx skills add mqttsnet/thinglinks-skills@thinglinks-util -g
```

## 维护约定

- 改动是**全局行为**,影响所有依赖模块;改完 `mvn install` 到本地仓下游才会消费新工件。
- 内容以真实代码为准,核对 `com.mqttsnet.basic.*`。

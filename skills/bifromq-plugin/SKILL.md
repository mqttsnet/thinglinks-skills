---
name: bifromq-plugin
description: >
  Use when modifying, reviewing, configuring, packaging, or troubleshooting the
  ThingLinks BifroMQ 3.3.5 PF4J plugins, in either the Commercial edition repo
  bifromq-plugin-pro or the Open Source monorepo directory thinglinks/bifromq-plugin/:
  MQTT 3/5 authentication and ACL (BifromqAuthProviderPluginAuthProvider, ACL metadata
  rules, Caffeine ACL cache, extendedAuth), broker events to Kafka for thinglinks-mqs
  (TOPIC_MAP, EventProcessorFactory, PING_REQ heartbeat, DISTED uplink), setting and
  resource-throttler providers (MsgPubPerSec, DebugModeEnabled, -Dsetting_provide_init_value),
  plugin logback.xml and config loading (classpath config.yaml vs ./conf/standalone.yml),
  standalone.yml provider FQN registration, product-config.sh / .thinglinks-product.env
  versions and the JDK 25 target, or release ZIP contents.
---

# ThingLinks BifroMQ Plugin

Four PF4J plugins target BifroMQ 3.3.5. The auth, event and setting SPIs live in
`com.baidu.bifromq.plugin.*`; the 3.3.5 resource-throttler SPI is
`com.bifromq.plugin.resourcethrottler.*` (no `baidu`) — do not "normalise" it. Do not copy
4.x `org.apache.bifromq.*` examples; source comments that mention `org.apache.bifromq` are
4.0 upgrade notes, not current imports.

## Editions and Java Target

The Java sources are identical in both editions; they differ in versions, licence files,
README files and the items below.

| | Commercial edition | Open Source edition |
| --- | --- | --- |
| Location | `bifromq-plugin-pro` (repository root) | `thinglinks` monorepo, `bifromq-plugin/` |
| Java target | JDK 25 | JDK 25 from 1.5.0; 1.4.x and earlier: JDK 17 |
| Release version bump | `scripts/product-config.sh set-version` / `set-util-version` | monorepo root `scripts/bump-version.sh <version>` (six components + Util) |
| Auth plugin logging deps | `thinglinks-core` pulls `spring-boot-starter-aspectj` (and Spring Boot logging) into the ZIP; outside the broker, initialising SLF4J with that classpath fails with `AbstractMethodError` in Spring Boot's `RootLogLevelConfigurator` (verify inside a real broker before relying on it) | 1.5.0 excludes `spring-boot-starter-aspectj` in `auth-plugin-context/pom.xml` and declares `logback-classic` |
| Licence | `LICENSE` = thinglinks 商业版许可协议; POM licence blocks `thinglinks Commercial License`; ZIPs carry no `LICENSE`/`NOTICE` | Apache License 2.0; ZIPs add component-root `LICENSE` and `NOTICE` |

Both editions' plugin sources carry the MqttsNet copyright and Apache License 2.0 file
header (`Copyright 2019-present MqttsNet`); new source files use the same header, not the
"The BifroMQ Authors" header that the plugin template generates.

Read `THINGLINKS_JAVA_VERSION` from `.thinglinks-product.env`. It is rendered into
`maven.compiler.release` of the root POM and the four plugin parent POMs, each with a
`maven-enforcer` `requireJavaVersion [${maven.compiler.release},)` rule, so an older build JDK
fails at `validate`. The BifroMQ host JVM must be at least that major version, otherwise PF4J
fails with `UnsupportedClassVersionError`. Change it only through
`scripts/product-config.sh set-java-version <major>`, never by editing POMs.

The community image `mqttsnet-community/bifromq:3.3.5` (Aliyun registry) ships JDK 17.0.2 and
amd64 only, so it cannot load the JDK 25 plugins of Commercial 1.0.9 / Open Source 1.5.0. Build an
image that copies its `/home/bifromq` onto `eclipse-temurin:25-jre` and starts
`./bin/standalone.sh start -fg`; the 2026-12 local dev environment runs exactly that. The upstream
`bifromq/bifromq` image was not checked.

## Components

| Module | SPI | Current responsibility |
| --- | --- | --- |
| `bifromq-auth-provider-plugin` | `IAuthProvider` | MQTT 3/5 authentication and PUB/SUB/UNSUB ACL |
| `bifromq-event-collector-plugin` | `IEventCollector` | broker events to Kafka for `thinglinks-mqs` |
| `bifromq-setting-provider-plugin` | `ISettingProvider` | four global, in-memory broker settings |
| `bifromq-resource-throttler-plugin` | `IResourceThrottler` | SPI wiring only; `hasResource()` always returns `true` |

## Working Rules

1. Identify synchronous broker callbacks (`report`, `provide`, `hasResource`, the entry of
   `auth`/`check`); never add blocking I/O there — and the current Logback setup makes
   every `INFO` line synchronous file I/O (see runtime safety).
2. Trace effective configuration first: `classpath:/config.yaml` plus a top-level,
   non-recursive override from `./conf/standalone.yml`. The ZIP's `conf/config.yaml` is not
   a configuration source.
3. Review `EventType`, `TOPIC_MAP`, processor, `EventTypeEnum` action, headers and mqs together.
4. Release with the repository's own steps (`docs/产品配置快捷操作.md`) plus a manual
   `unzip -l`; no logging-security or ZIP-content test script exists in either edition.
5. Do not write edition names into tracked plugin files; `product-config.sh check`, also bound
   to Maven `validate`, rejects them outside the protected paths.

## Critical Boundaries

- Authentication denies on anything except a 2xx response whose `certificationResult` is
  true: timeouts, network errors, non-2xx and unparseable bodies all reject.
- `extendedAuth` (MQTT 5 enhanced authentication) has `@Override` commented out but still
  overrides the SPI default, and returns a hard-coded `Success` for tenant `thinglinks`.
  Treat it as an authentication bypass, not a feature. Pending merge: branch
  `hotfix/2026.12-bifromq-auth-disted` (Commercial) / `fix/bifromq-auth-disted` (Open Source)
  overrides it explicitly to reject every enhanced-auth request with `NotAuthorized`.
- ACL: disabled ACL (the packaged default) and `tenantWhitelist` are explicit bypasses.
  Applicable metadata rules with no topic match deny without HTTP; missing, inapplicable or
  malformed rules fall back to async HTTP; only HTTP 200 allows. HTTP failures and non-200
  return a normal `false`, which is cached for `expireAfterWrite` like any decision.
- The ACL cache key is `clientId|action|topic` without `tenantId`; `refreshAfterWrite` exists
  in configuration but the Caffeine builder never applies it.
- `report()` clones the reused event and captures `hlc()`/`utc()` before dispatch. The
  64-worker queue is unbounded, `close()` drops queued events, and a batched `DISTED` event
  becomes one Kafka record carrying one message. Pending merge on the same branches:
  `AbstractEventProcessor.buildEventDataList` lets one event emit several records, and
  `DistedEventProcessor` emits one record per message, walked sequentially.
- Effective Kafka producer settings depend on whether `standalone.yml` overrides
  `eventCollectorConfig` (packaged: `acks=all`, idempotent; Java defaults: `acks=1`, not
  idempotent).
- `-Dsetting_provide_init_value=true` is required for the custom settings and the
  `PING_REQ` heartbeat. Settings are global; `MsgPubPerSec=1000` and
  `MaxTopicFiltersPerSub=100` are already the BifroMQ 3.3.5 maxima.
- Logging is not isolated per plugin: entry classes apply `conf/logback.xml`
  (`scan="true"`) to `LoggerFactory.getILoggerFactory()` without a reset; the context
  classes' private `new LoggerContext()` never loads a config and is never used; `pluginId`
  is a JVM-global system property. Do not claim isolation or a reset-based sequence.
- Never log full YAML/config objects, passwords, certificates, ACL metadata, tokens or JAAS
  strings. The current code still logs several of these; remove them, do not copy them.

## References Index

| File | Content | Read when |
| --- | --- | --- |
| [references/auth-acl.md](references/auth-acl.md) | authentication, `extendedAuth`, ACL fast/fallback paths, cache truth | changing connect auth or PUB/SUB/UNSUB checks |
| [references/event-collector.md](references/event-collector.md) | event map, Kafka contract and producer config, queue and delivery limits | changing broker events or mqs ingestion |
| [references/setting-throttler.md](references/setting-throttler.md) | setting callback, ranges and current throttler behaviour | changing broker settings or limits |
| [references/deploy-config.md](references/deploy-config.md) | effective config sources, override keys, registration, JVM | configuring or deploying plugins |
| [references/runtime-safety.md](references/runtime-safety.md) | current Logback assembly and its risks, target state, sensitive data, hot paths | reviewing runtime, logging or security changes |
| [references/build-release.md](references/build-release.md) | manifest, `product-config.sh` commands, release steps, ZIP contents | upgrading versions or preparing a release |

## Asset

`assets/standalone-register.yml` contains the three provider FQNs, the event-collector note
and the required JVM flag, without deployment credentials.

---

> 📌 **Last verified**: 2026-12-19, against the Commercial edition `bifromq-plugin-pro`
> (`feature/2026.12-feature-syncCode` incl. the licence standardisation `66ee047` and the
> source-header change `9358855`) and the Open Source monorepo `bifromq-plugin/`
> (`feature/202612_v1.5`, 1.5.0 release candidate; `main` is 1.4.0), plus the BifroMQ 3.3.5
> SPI sources. Versions, the Java target and SPI packages come from `.thinglinks-product.env`
> and the POMs — re-check them there. The community-image JDK note and the CONNACK codes in
> `auth-acl.md` (2026-12-20) come from the local dev environment's BifroMQ Dockerfile and a
> wrong-password connect test, consistent with `Reject.Code.NotAuthorized` / `Failed.Code.NotAuthorized`.

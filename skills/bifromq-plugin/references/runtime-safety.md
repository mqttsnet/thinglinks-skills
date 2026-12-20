# Runtime and Logging Safety

## Current Logback Assembly

`BifroMQPlugin`'s constructor creates the plugin context before the entry class's
constructor body runs, so each plugin configures logging in this order. All four plugins use
identical code.

1. **Context constructor** (`Bifromq*Context.initPluginLogger()`):
   - creates a private `new LoggerContext()` named `thinglinks_<pluginId>` and calls
     `reset()` on that private context only;
   - calls `System.setProperty("pluginId", <pluginId>)`;
   - loads `getClass().getResourceAsStream("conf/logback.xml")`, which resolves relative to
     `com/mqttsnet/thinglinks/` — the context JARs contain no such resource, so the stream is
     `null`, `doConfigure` fails, and the error is caught and logged ("using fallback").
   - No logger is ever obtained from this private context (every `log` field comes from
     `LoggerFactory`), so it is dead code; only the auth context `stop()`s it on close.
2. **Entry class constructor** (`Bifromq*Plugin.configureLoggerContext`): casts
   `LoggerFactory.getILoggerFactory()` to `LoggerContext` and runs
   `JoranConfigurator.doConfigure(<pluginRoot>/conf/logback.xml)` — no `reset()`, no
   `putProperty`. It then prints `conf/config.yaml` line by line at `INFO`.
3. **`conf/logback.xml`** is identical in all four plugins: `scan="true"
   scanPeriod="30 seconds"`, `pluginId` from `${pluginId:-UNKNOWN_PLUGIN}`, files under
   `${LOG_DIR:-/var/log/bifromq/plugins}/${pluginId}/`.

Which `LoggerContext` step 2 configures is not settled by these repositories. Each ZIP bundles
its own `slf4j-api` and `logback-classic` under `lib/`, and PF4J's default `PluginClassLoader`
strategy is plugin-first except for `java.*` and `org.pf4j.*`, which would give each plugin
its own default context shared by all of that plugin's classes. Whether BifroMQ 3.3.5's
plugin manager keeps that strategy or delegates `org.slf4j` / `ch.qos.logback` to the broker
must be verified before claiming isolation from the broker either way.

## Risks of the Current Assembly

- **Global `pluginId`.** `System.setProperty` is JVM-wide. It is correct at first
  configuration because each context sets it just before its entry class configures, but any
  later reconfiguration resolves `${pluginId}` to the last plugin loaded.
- **`scan="true"`.** On a file change, Logback 1.2.x `ReconfigureOnChangeTask` calls
  `LoggerContext.reset()` and re-reads the file. Editing one plugin's `logback.xml` in
  production therefore resets that context and can move its files under another plugin's
  `pluginId` directory. If the context turns out to be the broker's, the reset also discards
  the broker's logging configuration.
- **If the context is shared with the broker:** the plugin configuration is applied on top
  of the broker's without a reset. It sets `com.baidu.bifromq` to `WARN` with
  `additivity="false"` and no appender (silencing those loggers), sets the root level to
  `WARN`, and four plugins stack duplicate appenders on `com.mqttsnet.thinglinks`.
- **Appender fan-out, wherever it lands.** `com.mqttsnet.thinglinks` (`INFO`) feeds
  `ASYNC_TRACE`, `ASYNC_DEBUG`, `ASYNC_INFO`, `WARN_FILE` and `ERROR_FILE`, and through
  additivity the root's `INFO_FILE`. Each `INFO` line is written to `trace.log`, `debug.log`
  and twice to `info.log`; the root path writes `INFO_FILE` synchronously on the calling
  thread — a broker thread inside `report()`, `auth()`, `provide()` or `hasResource()`.
  `ASYNC_TRACE` sets `discardingThreshold=0` and keeps Logback's default `neverBlock=false`,
  so callers block once its 8,192-entry queue is full. The configured
  `com.mqttsnet.thinglinks.audit` logger is unused by the code.
- **Library versions.** Each plugin parent POM pins `slf4j.version` / `logback.version` and
  also manages `org.slf4j:slf4j-api` a second time at 2.0.16; Maven warns about the duplicate,
  so check `lib/` in the built ZIP for what actually shipped. The Commercial auth ZIP also
  carries Spring Boot logging JARs through `thinglinks-core` → `spring-boot-starter-aspectj`;
  Open Source 1.5.0 excludes that starter and declares `logback-classic` directly. With the
  Commercial auth-provider classpath, a plain JVM fails on the first `LoggerFactory` call:
  Logback's service loader picks Spring Boot's `RootLogLevelConfigurator`, which does not
  implement the `Configurator.configure(LoggerContext)` method of the Logback version the
  plugin ships, so `StaticLoggerBinder` throws `AbstractMethodError`. The same check passes
  on the Open Source classpath. Whether the broker's PF4J class loader hits it depends on
  which Logback it resolves first — test a Commercial ZIP in a real BifroMQ before release,
  or port the Open Source exclusion.

## Target State (Not Implemented)

A logging redesign should, and none of this is current behaviour:

- configure exactly one context per plugin and never reset a context the plugin does not own;
- pass `pluginId` as a context property instead of a system property;
- disable `scan` in production, or accept its reset semantics explicitly;
- delete the dead private `LoggerContext` or actually bind loggers to it;
- remove the root-additivity duplication and choose `neverBlock` / discard policies on purpose;
- be tested with broker logs plus all four plugins loaded together.

## Sensitive Data

Never log:

- complete `config.yaml`, `standalone.yml` or `PluginConfig` objects;
- MQTT password, client certificate, token or complete auth response;
- complete `ClientInfo` metadata or ACL request payload;
- Kafka SASL JAAS configuration.

Current violations to remove, not copy:

- each entry class prints `conf/config.yaml` at `INFO` (today only `pluginName`, but anything
  an operator adds there is printed);
- each context's `getPluginConfig()` prints the full `PluginConfig` as JSON at `INFO`, and
  every provider constructor calls it — for the event collector this includes the SASL JAAS
  string with its password;
- the auth provider prints the full client certificate, `attrsMap` (device info and ACL
  rules) and raw enhanced-auth data;
- the event collector puts `aclRule` into every client-event and `DISTED` Kafka body.

Neither edition has a logging-security gate script; review these by reading the code.

## Hot Paths

- Per-call `INFO` logs today: `report()` once on the broker thread plus up to four times per
  event in the worker; `hasResource()` per call; `DebugModeEnabled` in `provide()` per call;
  `auth()` per connect. With the appender fan-out above each line is synchronous file I/O, so
  move them to `DEBUG`/`TRACE` or sampled metrics when touching these paths.
- Keep ACL HTTP asynchronous and ACL metadata matching on `auth-worker`, remembering its
  `CallerRunsPolicy` under saturation.
- Keep setting and throttling callbacks in memory and bounded in time.
- Treat the event queue as unbounded until code adds a capacity and an explicit rejection or
  backpressure policy.

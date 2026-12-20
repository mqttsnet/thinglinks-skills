# Runtime Configuration and Deployment

## Effective Configuration

Each plugin's `ConfigUtil.getPluginConfig()` (called once from the context constructor)
loads two sources:

1. `classpath:/config.yaml` — `ConfigUtil.class.getResource("/config.yaml")`, the file at the
   root of the context JAR (`*-context/src/main/resources/config.yaml`), copied to a temp file
   when read from a JAR. If it is missing the plugin fails to load.
2. `./conf/standalone.yml` — `new File("./conf/standalone.yml")`, resolved against the broker
   JVM's working directory, not the plugin root and not the path given to BifroMQ. Start the
   broker from the directory that contains `conf/`, or the override is silently skipped.

Every non-null top-level property of the parsed override replaces the packaged one; it is not
a recursive deep merge. Unknown YAML properties are ignored on both sides.
`getOverwriteConfig()` swallows every read and parse error and returns `null`, so a missing
file, a typo or invalid YAML silently leaves the packaged defaults in force (auth: ACL
disabled; event: Kafka at `127.0.0.1:9092`). Deployment verification must confirm the
effective values.

| Plugin | Top-level override key | What an override implies |
| --- | --- | --- |
| auth | `authProviderConfig` (`auth`, `acl`) | supply both `auth` and `acl`: an omitted one is `null` and the provider constructor throws; omitting `acl.enabled` yields the Java default `true`; omitting `acl.cache` yields the Java `CacheConfig` |
| event | `eventCollectorConfig` (`kafka.bootstrapServers`, `kafka.producer.*`) | omitted producer fields fall back to the Java production defaults, not to packaged values |
| setting | `debugModeEnabled`, `maxTopicFiltersPerSub`, `maxTopicFiltersPerInbox`, `msgPubPerSec` | the three integers come from the override or their Java initializers whenever the file parses |
| throttler | `isEnableHasResource` | parsed, never used |

The `conf/config.yaml` shipped in each ZIP contains only `pluginName: <PluginName>`.
`ConfigUtil` never reads it; the entry class only prints it line by line at `INFO` during
startup. It is an allowed deployment artifact, not the external override path.

## Registration

After extracting the four ZIPs (`<plugin>/target/<PluginName>-<version>.zip`) into BifroMQ's
plugin directory, configure these providers in `conf/standalone.yml`:

```yaml
authProviderFQN: com.mqttsnet.thinglinks.BifromqAuthProviderPluginAuthProvider
settingProviderFQN: com.mqttsnet.thinglinks.BifromqSettingProviderPluginSettingProvider
resourceThrottlerFQN: com.mqttsnet.thinglinks.BifromqResourceThrottlerPluginResourceThrottlerProvider
```

The event collector has no FQN key: per the plugin README, BifroMQ loads every
`IEventCollector` extension it finds (verify against the BifroMQ 3.3.5 documentation). Keep
the required JVM flag:

```text
-Dsetting_provide_init_value=true
```

The broker JVM must be at least `THINGLINKS_JAVA_VERSION` from `.thinglinks-product.env`
(25 for the Commercial edition and for Open Source 1.5.0; 17 for Open Source 1.4.x), or PF4J
cannot load the plugin classes. Plugin IDs come from each build module's `plugin.id`
(`bifromq-auth-provider-plugin`, `bifromq-event-collector-plugin`,
`bifromq-setting-provider-plugin`, `bifromq-resource-throttler-plugin`); logs default to
`${LOG_DIR:-/var/log/bifromq/plugins}/<pluginId>/`, subject to the `pluginId` caveat in the
runtime safety reference.

## Deployment Checks

- The authentication and ACL endpoints resolve from the complete `authProviderConfig`
  section expected by `PluginConfig`.
- ACL is enabled or disabled intentionally; allowlisted tenants are reviewed.
- The broker log shows `BifromqAuthProviderPluginAuthProvider` as the active auth provider.
  Verify against BifroMQ 3.3.5 what happens when `authProviderFQN` is missing or the
  extension fails to construct; it must not leave the broker on a permissive default.
- An MQTT 5 client using enhanced authentication (an Authentication Method) is rejected —
  see the `extendedAuth` warning in the authentication reference.
- Kafka bootstrap and optional SASL fields are present. The context currently logs the full
  configuration including the JAAS string, so restrict log access until that is removed.
- All four plugins load, and no 4.x `org.apache.bifromq.*` class is mixed into the 3.3.5
  runtime.
- Connect, publish, subscribe, `PING_REQ`, Kafka event, setting and shutdown smoke tests pass
  after restart.

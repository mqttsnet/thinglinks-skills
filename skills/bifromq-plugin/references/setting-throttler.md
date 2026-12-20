# Setting and Resource Providers

Both providers run on broker-controlled synchronous paths. Their callbacks must return from
in-memory state and must not call databases, HTTP services or remote caches.

## Setting Provider

Start BifroMQ with:

```text
-Dsetting_provide_init_value=true
```

Per the provider's class Javadoc and README (the broker-side setting manager is not in these
repositories — verify against BifroMQ 3.3.5): without this flag a setting cache miss uses
BifroMQ's initial value instead of calling the plugin, so every value below silently reverts
to the kernel default, `DebugModeEnabled` stays `false`, and the `PING_REQ` events the
heartbeat pipeline needs are not collected. A startup log line `DebugModeEnabled=false`
shows the kernel initial value, not the effective one; check for `PING_REQ` events instead.

The current provider handles:

| Setting | Source | Plugin default | BifroMQ 3.3.5 default | 3.3.5 valid range |
| --- | --- | --- | --- | --- |
| `DebugModeEnabled` | `debugModeEnabled`, `null` → `true` | `true` | `false` | boolean |
| `MaxTopicFiltersPerSub` | `maxTopicFiltersPerSub` | 100 | 10 | 1–100 |
| `MaxTopicFiltersPerInbox` | `maxTopicFiltersPerInbox` | 500 | 100 | > 0 |
| `MsgPubPerSec` | `msgPubPerSec` | 1000 | 200 | 1–1000 |
| other settings | `setting.current(tenantId)` | — | — | — |

- `MsgPubPerSec` caps how many messages one MQTT client may publish per second, and
  `MaxTopicFiltersPerSub` caps topic filters per SUBSCRIBE. Both plugin defaults are already
  the 3.3.5 maxima — ceilings, not headroom — so do not propose raising them.
- The plugin does not validate values against those ranges; how BifroMQ 3.3.5 treats an
  out-of-range provider value must be verified before relying on it.
- Override keys are top-level in the broker's `./conf/standalone.yml`. Because the three
  integer fields have Java initializers (100 / 500 / 1000), whenever that file parses they
  come from it or from the initializers — never from the classpath `config.yaml`.
  `debugModeEnabled` has no initializer and keeps the packaged `true` unless overridden.
- `-D<SettingName>=<value>` (for example `-DMsgPubPerSec=500`) changes BifroMQ's own initial
  value through `Setting.resolve`; it bypasses the plugin.
- Despite accepting `tenantId`, all four values are global. Do not describe them as
  tenant-specific until a non-blocking per-tenant lookup exists.
- The `DebugModeEnabled` branch logs at `INFO` on every call.
- For unmanaged settings the provider returns `setting.current(tenantId)`, and
  `Setting.current` delegates to whatever provider BifroMQ installed. The SPI's documented way
  to keep the current value is `return null`. Verify against BifroMQ 3.3.5 that the current
  fallback does not re-enter the setting cache; prefer `null` when changing this code.
- Settings the provider does not manage keep BifroMQ defaults, including
  `ByPassPermCheckError=true`, which matters for ACL error results.

## Resource Throttler

- The 3.3.5 SPI package is `com.bifromq.plugin.resourcethrottler`.
- `hasResource(tenantId, type)` logs every call at `INFO` and returns `true`. It does not
  enforce any `TenantResourceType` (connections, session memory, persistent sessions,
  subscriptions, retained messages, per-second connect/inbound/fan-out/retain rates).
- `isEnableHasResource` from `config.yaml` is parsed and never read.

Before claiming resource isolation:

1. define the resource policy and the source of in-memory limits;
2. remove per-call `INFO` logging from the hot path;
3. return `false` for tested exhaustion cases;
4. verify which events BifroMQ 3.3.5 emits on throttling: `OUT_OF_TENANT_RESOURCE` is not in
   `TOPIC_MAP` (dropped today), while the `RESOURCE_THROTTLED` disconnect is routed to
   `mqtt.server.disconnect.topic`;
5. test callback latency under load.

# Authentication and ACL

`BifromqAuthProviderPluginAuthProvider` implements the BifroMQ 3.3.5 `IAuthProvider` SPI:
`auth(MQTT3AuthData)`, `auth(MQTT5AuthData)` (both overridden), `extendedAuth` (see below),
the deprecated `check(ClientInfo, MQTTAction)`, and the SPI's default `checkPermission`
adapter around `check`.

## Authentication

`auth()` builds a JSON request (`clientIdentifier`, `password`, `username`,
`protocolType=MQTT`, `remoteAddr`, `channelId`, plus `authMode=1` and `clientCertificate`
when a certificate is present, otherwise `authMode=0`) and POSTs it asynchronously to
`auth.baseUrl + auth.clientAuthEndpoint` through `OkHttpUtil.sendPostRequestAsync`. The
result is mapped on the `auth-worker` executor.

The client is rejected (MQTT 3 `Reject.Code.NotAuthorized`, MQTT 5
`Failed.Code.NotAuthorized`) when:

- the call fails or times out, the status is not 2xx, or the body is empty or unparseable —
  all of these become `Optional.empty()` and the reason "认证服务无响应";
- `certificationResult` is missing or `false`.

Every cause looks the same on the wire: CONNACK return code 5 on MQTT 3.1.1 and reason code
`0x87` (135) on MQTT 5, including a made-up `clientId` (observed on the 2026-12-19 dev
environment, Commercial 1.0.9). Tell them apart in the Link log (`设备认证失败: …`), not on the device.

OkHttp is fail-fast: connect 2 s, read 3 s, write 2 s, call 10 s, no retry on connection
failure, HTTP/1.1 only.

On success the result carries:

- `tenantId` from the response (empty string when absent);
- `userId` = `deviceInfoResult.deviceIdentification`;
- attribute `deviceInfo` (serialized `DeviceInfo`) and, when `aclRuleListResult` is
  non-empty, attribute `aclRule` (serialized rule list).

BifroMQ exposes these attributes as `ClientInfo` metadata. ACL reads them back, and the
event collector copies `aclRule` into Kafka bodies.

## MQTT 5 Enhanced Authentication (`extendedAuth`)

The class declares `extendedAuth(MQTT5ExtendedAuthData)` with `@Override` commented out.
Java overrides by signature, so this method still replaces the SPI default (which rejects
with "Not supported"). Its stub logic accepts every `INITIAL` and `AUTH` payload
(`isValidInitialData` / `isValidAuthData` return `true`) and returns
`Success(tenantId="thinglinks", userId="User456", role=user)`.

If BifroMQ 3.3.5 routes a CONNECT that carries an MQTT 5 Authentication Method to
`extendedAuth` (verify against the broker's MQTT 5 connect handling), any such client is
authenticated without credentials. Never describe enhanced authentication as supported.

Pending merge: `hotfix/2026.12-bifromq-auth-disted` (Commercial) and `fix/bifromq-auth-disted`
(Open Source) replace the stub with an explicit `@Override` that returns
`Failed(NotAuthorized, "Enhanced authentication is not supported")` for both `INITIAL` and
`AUTH`, and log the client-supplied method only after stripping control characters and
truncating to 64 characters. Verified with a harness against the built classes: before the
fix both request types returned `Success(tenant=thinglinks, user=User456)`; after it both are
rejected. The repository still has no JUnit test for this; add one when test infrastructure
lands. Until the branch is merged, the stub is the current behaviour of the development branch.

## ACL Decision Order (`check`)

1. `acl.enabled=false` allows. The packaged `config.yaml` ships `enabled: false`; the Java
   field default is `true`, which applies when an override supplies `acl` without `enabled`.
2. A tenant in `tenantWhitelist` allows.
3. `AsyncCache.get(key, loader)` with key `clientId|actionTypeCase|normalizedTopic`
   (metadata `clientId`, `MQTTAction` type case `PUB`/`SUB`/`UNSUB`, repeated `/` collapsed).
   Concurrent misses share one loader future. `tenantId` is not part of the key, so this is
   only safe while a `clientId` is unique across tenants — verify that the Link service
   guarantees it.
4. The loader runs on `auth-worker`: build the ACL request, parse metadata `aclRule`, keep
   rules with `enabled=true` whose `actionType` equals the action (1 publish, 2 subscribe,
   3 unsubscribe) or `0` (all), and replace topic placeholders from metadata `deviceInfo`:
   `${app_id}`, `${user_name}`, `${device_identification}`, `${product_identification}`,
   `${device_sdk_version}` (keys from util `com.mqttsnet.basic.utils.topic.TopicPlaceholders`;
   no device info resolves them to an empty string). Rules are sorted by ascending
   `priority`; the first rule whose `topicPattern` matches (`MqttTopicMatcher`) returns its
   `decision`. If applicable rules exist but none matches, the result is **deny, with no
   HTTP fallback**.
5. The async HTTP endpoint (`acl.baseUrl + acl.aclCheckEndpoint`) is used only when the rule
   list is missing, blank or empty, no rule applies to the action, or parsing/matching
   throws (caught and logged at `ERROR`).
6. Only HTTP 200 allows. A network failure or timeout completes with status `-1`; it and
   every non-200 status return `false` as a normal value.
7. `.exceptionally(e -> false)` turns an exceptionally completed loader future into a deny.

The decision for the current request is fail-closed, but disabling ACL and tenant
allowlisting are explicit bypasses that need deployment review.

## Cache Truth

| Item | Current behaviour |
| --- | --- |
| Backend | Caffeine `AsyncCache<CacheKey, Boolean>` from `AclCacheConfig.buildCache` |
| Packaged config | `maxSize` 2,000,000; `expireMinutes` 10; `recordStats` true; `refreshAfterWrite` 2 |
| Java fallback (`CacheConfig`) | 1,000,000; 10; true; 2 |
| Applied by the builder | `expireAfterWrite`, `maximumSize`, `executor(auth-worker)`, `recordStats`, a `TRACE`-only removal listener |
| Cached values | allow **and** deny — including a deny caused by an HTTP failure or non-200, so a short Link outage denies that key until expiry |
| Not cached | exceptionally completed futures |
| Invalidation | `invalidateAclCache(clientId)` exists but nothing calls it; rule changes apply only after `expireAfterWrite` |
| `refreshAfterWrite` | configuration field only; the builder never applies it |

Do not describe the cache as refreshing in the background until the builder uses
`refreshAfterWrite` and tests cover refresh-failure semantics.

## Threading

- `auth-worker`: core = cores × 50, max = cores × 200, queue 10,000, `CallerRunsPolicy`.
  When saturated, JSON and ACL matching run on the submitting thread — a broker thread for
  the ACL `supplyAsync`, an OkHttp dispatcher thread for `thenApplyAsync` — so "off the
  broker event loop" is not guaranteed under overload.
- OkHttp dispatcher: 10,000 requests in flight, 5,000 per host, connection pool 5,000.

## Error-Result Semantics

The SPI default `checkPermission` maps an exceptionally completed `check()` future to
`CheckResult.Error`, and BifroMQ 3.3.5 `Setting.ByPassPermCheckError` defaults to `true`
(the setting plugin does not override it). Keep `.exceptionally(e -> false)` and do not throw
synchronously from `check()`. Verify against BifroMQ 3.3.5 how the broker treats `Error`
results and synchronous exceptions before relying on either path.

## Sensitive Data

Current `INFO` logs that must not be copied: `auth()` prints clientId, username and the full
certificate; a successful authentication prints `attrsMap` (device info and ACL rules);
`processInitialAuth` / `processContinueAuth` print the raw enhanced-auth data. The
credential, certificate, complete metadata map and complete response are authorization inputs.

## Review Checklist

- Keep HTTP asynchronous and CPU matching on `auth-worker`; remember `CallerRunsPolicy`.
- Preserve priority-first, first-match semantics, including "applicable but no match = deny".
- Test MQTT 3 and MQTT 5 rejection for no response, timeout, non-2xx and
  `certificationResult=false`, and MQTT 5 enhanced-auth rejection.
- Test metadata allow, metadata deny, no-match deny, malformed metadata fallback, non-200,
  timeout (`-1`), disabled ACL and tenant allowlist separately; check denial caching during
  a Link outage and two tenants sharing a `clientId`.
- There are no automated tests: `auth-provider/src/test` holds `main()`-style harnesses
  (`AclMatcherUtilTest`, the JMH `AclMatcherOptimizedBenchmarkTest`), not JUnit, so
  `mvn test` verifies nothing.

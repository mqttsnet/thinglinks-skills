# Event Collector

`BifromqEventCollectorPluginEventProvider` implements `IEventCollector`. It needs no FQN in
`standalone.yml`: per the plugin README, BifroMQ loads every `IEventCollector` extension it
finds (verify against the BifroMQ 3.3.5 documentation).

## `report()` Path

- The SPI reuses the event object after `report()` returns, so the provider first calls
  `eventObj.clone()` (a shallow copy).
- It reads `hlc()` and `utc()` (`utc = hlc >>> 16`) from the clone on the calling broker
  thread, logs the event at `INFO`, and enqueues `dispatch(event, hlc, utc)` on `TaskQueue`.
  Keep the clone and pass the captured values on; never read from `eventObj` in a worker.
- `dispatch` runs on a worker: it looks up `TOPIC_MAP` and `EventProcessorFactory`; when
  either is missing the event is dropped with a `WARN`. BifroMQ reports every event type, so
  each unmapped high-frequency event (for example `DELIVERED`, `PUB_ACKED`, `MATCHED`) still
  costs one `INFO` in `report()` and one `WARN` in the worker.

## Routing Contract

`TOPIC_MAP` and `EventProcessorFactory` both register the same 29 event types (the factory
Javadoc still says 27).

| `EventType` | Body `eventType` | Kafka topic |
| --- | --- | --- |
| `CLIENT_CONNECTED` | `CONNECT` | `mqtt.client.connected.topic` |
| `BY_CLIENT` | `DISCONNECT` | `mqtt.client.disconnect.topic` |
| `KICKED` | `KICKED` | `mqtt.device.kicked.topic` |
| 18 passive disconnects¹ | `CLOSE` | `mqtt.server.disconnect.topic` |
| `SUB_ACKED` / `UNSUB_ACKED` | `SUBSCRIBE` / `UNSUBSCRIBE` | `mqtt.subscription.acked.topic` / `mqtt.unsubscription.acked.topic` |
| `DISTED` | `PUBLISH` | `mqtt.distribution.completed.topic` |
| `DIST_ERROR` | `DISPATCH_ERROR` | `mqtt.distribution.error.topic` |
| `PING_REQ` | `PING` | `mqtt.ping.req.topic` |
| `NOT_AUTHORIZED_CLIENT` | `""` (empty) | `mqtt.client.unauthorized` |
| `MQTT_SESSION_START` / `MQTT_SESSION_STOP` | `""` (empty) | `mqtt.session.start` / `mqtt.session.stop` |

¹ `BY_SERVER`, `IDLE`, `BAD_PACKET`, `CLIENT_CHANNEL_ERROR`, `EXCEED_PUB_RATE`,
`EXCEED_RECEIVING_LIMIT`, `INBOX_TRANSIENT_ERROR`, `INVALID_TOPIC`, `INVALID_TOPIC_FILTER`,
`MALFORMED_TOPIC`, `MALFORMED_TOPIC_FILTER`, `NO_PUB_PERMISSION`, `PROTOCOL_VIOLATION`,
`RE_AUTH_FAILED`, `RESOURCE_THROTTLED`, `SERVER_BUSY`, `TOO_LARGE_SUBSCRIPTION`,
`TOO_LARGE_UNSUBSCRIPTION`.

The last three topics have no `.topic` suffix and an empty business action; per the provider
comment, mqs reads them with log-only audit consumers. Do not rename them without changing
those consumers.

- The prefix is the cross-service protocol constant `KAFKA_TOPIC_PREFIX = "mqtt"`, not an
  edition name. `product-config.sh check` fails if it changes or if a `TOPIC_MAP.put` does not
  use `topic("suffix")`.
- Not mapped, therefore dropped: for example `OUT_OF_TENANT_RESOURCE`, the access-control
  events (`PUB_ACTION_DISALLOW`, …), channel-closed events other than `NOT_AUTHORIZED_CLIENT`,
  and inbox `OVERFLOWED`.
- Adding an event needs a `TOPIC_MAP` entry, a processor registered in the factory, an
  `EventTypeEnum` business action, and a matching mqs consumer/parser.

## Kafka Message Contract

- The body (Jackson JSON) holds the processor fields plus `eventType`, `eventTime` and
  `eventTimeStr` (worker processing time), `eventHlc`, `eventUtc`, `success: "success"` and
  `traceId`.
- Client events copy `ClientInfo`: `tenantId`, `aclRule`, `ver`/`version`, `clientId`,
  `userId`, `channelId`, `address`, `broker`, `sessionType`. `aclRule` is the ACL rule JSON
  set at authentication, so authorization data rides on every record; topic ACLs and
  consumers must treat it as sensitive.
- Headers: `X-Trace-Id` always; `X-Tenant-Id` when the tenant is not blank.
- Key: `clientId` when not blank, otherwise the default partitioner. This spreads load and
  helps per-device troubleshooting; it does not restore FIFO after 64 workers reorder work.
  Downstream ordering must use `eventHlc`.
- `DISTED` produces **one record per `Disted` event**. The processor walks every publisher
  pack and message but writes them all into one `HashMap` — the inner loops even use
  `parallelStream()` on that non-thread-safe map — so a batched event carrying several
  messages is delivered as one record with one, nondeterministic, message. The payload is
  sent twice (`payload` Base64 and `payloadHex`). Do not claim per-message uplink delivery
  until this is fixed.
- Pending merge (`hotfix/2026.12-bifromq-auth-disted` / `fix/bifromq-auth-disted`):
  `AbstractEventProcessor` gains `buildEventDataList(Event)` (default: the single
  `buildEventData` map) and sends each element as its own record with its own `traceId`;
  `DistedEventProcessor` overrides it to emit **one record per message**, walking
  publisher → topic pack → message sequentially and copying the common fields (`reqId`,
  `fanout`, publisher metadata) into a fresh map each time. An event without messages still
  yields one record with only the distribution result. All other processors keep one record
  per event. Downstream consumers should then expect several records sharing one `reqId`.

## Kafka Producer Configuration

`KafkaMessageSender` applies Java defaults first, then any explicit producer field from the
effective configuration.

| Property | Java `applyProductionDefaults` | Packaged `classpath:/config.yaml` |
| --- | --- | --- |
| `acks` | `1` | `all` |
| `enable.idempotence` | `false` | `true` |
| `compression.type` | `lz4` | `snappy` |
| `batch.size` | 131072 | 16384 |
| `linger.ms` | 20 | 50 |
| `buffer.memory` | 256 MiB | 32 MiB |
| `retries` | 5 | 5 |
| `delivery.timeout.ms` / `request.timeout.ms` | 30000 / 15000 | 120000 / 30000 |
| `max.block.ms` | Kafka default | 60000 |

- With only the packaged configuration, the right column applies (`acks=all`, idempotent).
- An `eventCollectorConfig` section in `./conf/standalone.yml` replaces the packaged section
  as a whole; producer fields it omits fall back to the Java column, not to packaged values.
- `transactionIdPrefix`, `keySerializer` and `valueSerializer` are parsed but never applied:
  there are no transactions and `StringSerializer` is fixed.
- SASL uses `securityProtocol`, `sasl.mechanism` and `sasl.jaas.config`; `isValid()` requires a
  JAAS string whenever the protocol starts with `SASL`.

## Throughput and Delivery Limits

- `TaskQueue` runs 64 looping workers on an unbounded `LinkedBlockingQueue`; overload grows
  memory instead of applying rejection or backpressure.
- `close()` calls `shutdownNow()`, which interrupts workers and drops queued events, then
  closes the producer.
- Each event logs `INFO` once on the broker thread and up to four more times in the worker
  (start, processing, sent, completed); see the runtime safety reference for what an `INFO`
  line costs with the current appenders.
- Asynchronous send failures are logged at `ERROR`; there is no local outbox or replay queue.

This is not an end-to-end lossless delivery guarantee. Capacity, shutdown and Kafka-outage
behaviour need explicit tests before stronger reliability claims.

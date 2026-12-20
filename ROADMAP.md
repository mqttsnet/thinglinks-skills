# Roadmap

ThingLinks skills cover the platform's repositories (**one skill = one repo**). The table below tracks possible additions. Principle: **a skill is added only once its underlying module is stable enough to document against real code** — we don't ship empty shells.

Each skill documents both editions: the Open Source monorepo ([`thinglinks`](https://github.com/mqttsnet/thinglinks)) and the standalone Commercial repos. Since Open Source 1.5.0 the two share almost all of their code; where they still differ, the skill says so explicitly.

## Now (shipped)

| Skill | Repository |
| --- | --- |
| `thinglinks-cloud` | cloud business platform — system foundation / IoT / video (`broker` / `mqs` / `rule` / `link` / `public` / `gateway` / `video` …) and the XXL-Job executors |
| `thinglinks-util` | framework foundation — protocol / Groovy / cache / messaging / core / extend-database engines |
| `thinglinks-web` | frontend console — Vue3 + Vben |
| `bifromq-plugin` | BifroMQ broker plugins |
| `thinglinks-ai` | AI service — MCP orchestration, runtime guardrails and the MCP server |
| `thinglinks-edge` | standalone Edge product — Manager + Node-RED device access |
| `thinglinks-workspace` | not a single repo — the map of both product lines and the cross-project security baseline |

## Candidates (not started)

| Candidate | Scope | Status |
| --- | --- | --- |
| Rule engine — linkage & scene | scene linkage triggers, actions, execution logs and alarm rules beyond Groovy scripts | watching — partly covered inside `thinglinks-cloud` / `thinglinks-web` |
| North-bound integration | data bridge / MQTT subscription source / protocol transcoding | watching — databridge SPI covered in `thinglinks-util` |
| Visualization | `thinglinks-web-visualize` dashboard | future |
| SCADA | `thinglinks-scada-pro` | future |
| Mobile | `thinglinks-mobile` (UniApp) | future |

These may also land as **new `references/*.md` inside an existing skill** rather than a whole new skill, when the scope is narrow.

## Continuous

- **Freshness** — keep each `SKILL.md` `📌 最后核对` footer current; log content updates in [`CHANGELOG.md`](./CHANGELOG.md).
- **CI** — [`scripts/validate.mjs`](./scripts/validate.mjs) guards frontmatter, References Index, relative links and per-skill purity rules on every PR.

Want a module covered? Open an issue (see [`.github/ISSUE_TEMPLATE`](./.github/ISSUE_TEMPLATE/)).

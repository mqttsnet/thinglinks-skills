# Contributing to ThingLinks Skills

Thanks for helping improve the ThingLinks agent skills! This repo packages **on-demand knowledge** for AI agents working on the [ThingLinks](https://github.com/mqttsnet/thinglinks) IoT platform. Quality here means one thing above all: **accuracy against real code**.

## Ground rules

1. **One skill = one repository.** Skill names map 1:1 to the platform's repos (`thinglinks-cloud`, `thinglinks-util`, `thinglinks-web`, `bifromq-plugin`, `thinglinks-ai`, `thinglinks-edge`; `thinglinks-workspace` maps them all) — no `-dev` suffix.
2. **Base everything on real code.** Don't write from memory or training data. Read `com.mqttsnet.thinglinks.*` / `com.mqttsnet.basic.*` (or the Vue source) and cite the class/file. For volatile field names, signatures and line numbers, prefer _"verify against `com.mqttsnet.thinglinks.*`"_ over hardcoding — and keep the `📌 最后核对` footer date current when you re-verify.
3. **Docs first, no copies.** The official docs at [thinglinks.mqttsnet.com](https://thinglinks.mqttsnet.com) are readable by agents (`/llms.txt` lists every page; append `.md` to a page address for Markdown). If a page already explains something, link to it. Write only what the docs do not cover: class and log locators, edition differences, known defects, pitfalls. Start such a reference with a line that links the pages it builds on (`> 官网:[页面名](页面地址.md)`). When the docs and the code disagree, the code wins: write what the code does and say that the docs differ.
4. **Say which edition and version you checked.** Name the two editions 开源版 / 商业版 (Open Source / Commercial). They share one architecture but the code has diverged, so a statement like "the Open Source edition uses X" must be checked against current code, and scoped to a version (for example "Open Source 1.4.x") when it only holds for older releases. Fixes are synced in batches; if one edition has a change the other doesn't yet, say so instead of assuming.
5. **Progressive disclosure.** `SKILL.md` is a lean index (architecture overview + anti-hallucination guardrails + References Index). Put detail in a focused `references/<subtopic>.md` and link it from the index. Don't bloat `SKILL.md`.
6. **The `description:` frontmatter is the trigger.** Keep it scenario-specific (what the user would say: 规则脚本 / 设备上行下行 / 接口 403) and within 1024 characters. Every installed skill's description is loaded into every session, so list triggers, not contents.
7. **Assets are copy-paste starters.** Add runnable skeletons under `assets/` only where they save real time.

## Skill anatomy

```
skills/<name>/
├── SKILL.md            # index: overview + References Index + anti-hallucination + 最后核对 footer
├── references/*.md     # one subtopic per file, loaded on demand
├── assets/             # copy-paste starters (optional)
├── evals/              # behavioural test cases (optional)
├── lint.json           # purity rules enforced by CI (optional)
└── agents/openai.yaml  # cross-tool interface (Codex / OpenAI agents)
```

## Before you open a PR

Run the validator — CI runs the exact same check:

```bash
node scripts/validate.mjs
```

It verifies, per skill:

- frontmatter — `name` matches the directory, `description` is non-trivial (it is the auto-trigger) and at most 1024 characters;
- every References Index link resolves (no dangling links) and every `references/*.md` is linked from the index (no orphans);
- every **relative markdown link** (`](../x.md)`) resolves — cross-skill links rot silently when a file moves;
- every **bare `references/<x>.md` path written in prose** resolves. The index check only sees markdown-link form, so reorganising `references/` into subdirectories used to leave these pointing at nothing;
- every workflow's front-matter `requires: [tool, ...]` name is mentioned somewhere under `references/orchestration/` — a typo there declares a dependency on a tool the routing layer never describes;
- when the skill ships a `lint.json`, that the directories it declares stay free of the patterns it forbids.

`lint.json` is how a skill states a boundary it cannot afford to lose to human vigilance. Example: `thinglinks-ai` serves part of its references to end users at runtime, so those directories must not carry class names, module paths or SQL.

### Other repo-level scripts

`scripts/check-docs-links.mjs` checks that every link to the docs site is still listed in its `/llms.txt`. It needs network, so CI does not run it; run it after adding or changing docs links:

```bash
node scripts/check-docs-links.mjs
```

`scripts/pack-playbooks.mjs` bundles the `thinglinks-ai` runtime playbooks into one pasteable text blob for a hosted runtime (it does not touch Nacos and needs no credentials — pushing is a human step). Run it after changing `skills/thinglinks-ai/references/workflows/**`, since it refuses to pack a page whose body contains its own separator markers:

```bash
node scripts/pack-playbooks.mjs
```

Then:

- Add an entry under `[Unreleased]` in `CHANGELOG.md`.
- If your change tracks a code change, bump that skill's `📌 最后核对` footer date.

## Docs language

The `SKILL.md` frontmatter **`description` is written in English** — it is the trigger and is matched across agent tools. The **bodies and `references/*.md` are written in Chinese**, serving the primary ThingLinks developer audience. Keep that split; code identifiers stay verbatim in any language.

## License

By contributing you agree your work is licensed under [Apache-2.0](./LICENSE).

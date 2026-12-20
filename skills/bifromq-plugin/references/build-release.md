# Build and Release

`.thinglinks-product.env` is the product and compatibility manifest. `product-config.sh`
accepts only its known keys: product and component identity, `THINGLINKS_COMPONENT_VERSION`,
`THINGLINKS_BIFROMQ_VERSION` (must be 3.x), `THINGLINKS_UTIL_VERSION`,
`THINGLINKS_JAVA_VERSION` (an integer ≥ 17), edition code, licence model and file, Java
package prefix and sync-protected paths. It must not contain credentials.

SLF4J and Logback versions are **not** in the manifest: they are the `slf4j.version` and
`logback.version` properties of each of the four plugin parent POMs, kept in step by hand.

## Product Commands

| Change | Command |
| --- | --- |
| read-only consistency check (also the default with no argument) | `scripts/product-config.sh check` |
| re-render POMs after a manual manifest edit | `scripts/product-config.sh render` |
| plugin component version | `scripts/product-config.sh set-version <version>` |
| BifroMQ compatibility (3.x only) | `scripts/product-config.sh set-bifromq-version <version>` |
| ThingLinks Util dependency of the auth plugin | `scripts/product-config.sh set-util-version <version>` |
| Java target | `scripts/product-config.sh set-java-version <major>` |

There is no `set-logging-versions` command. The write commands update, as one transaction:
`revision` and `maven.compiler.release` in the root POM; `revision`, `bifromq.version` and
`maven.compiler.release` in the four plugin parent POMs; and `thinglinks-util.version` in the
auth parent POM. They take a Git-ref lock (`refs/thinglinks/product-config-lock`); do not run
them concurrently and do not delete a lock an active process still holds.

`check` verifies manifest syntax, comments, required values and the edition/licence pairing;
POM coordinates and the managed versions; `KAFKA_TOPIC_PREFIX = "mqtt"` and the
`topic("suffix")` form of every `TOPIC_MAP` entry; that tracked files outside the protected
paths contain no edition markers (旗舰版 / 商业版 / 社区版 / 开源版, `-pro` names, "… edition");
and that Markdown does not hard-code a "current" version. The root POM also runs `check` in
Maven `validate`, next to the `requireJavaVersion` enforcer rule.

Edition specifics:

- **Commercial edition**: run everything from the `bifromq-plugin-pro` root.
- **Open Source edition**: the scripts live in the monorepo's `bifromq-plugin/`
  (`REPO_ROOT="$(git rev-parse --show-toplevel)/bifromq-plugin"` in its docs). Release
  version bumps go through the monorepo root `scripts/bump-version.sh <version>`, which
  updates all six components and Util together; BifroMQ and Java changes still use
  `bifromq-plugin/scripts/product-config.sh`.

Install the target Util version locally before `set-util-version`. Before a BifroMQ major
upgrade, confirm SPI and Java package compatibility; changing the manifest is not enough.

## Release Steps

From `docs/产品配置快捷操作.md` ("完整验证"). `REPO_ROOT` is the repository root in the
Commercial edition and `<monorepo>/bifromq-plugin` in the Open Source edition:

```bash
REPO_ROOT="$(git rev-parse --show-toplevel)"   # Open Source: append /bifromq-plugin
"$REPO_ROOT/scripts/tests/product-config-test.sh"
"$REPO_ROOT/scripts/product-config.sh" check
mvn --batch-mode -f "$REPO_ROOT/pom.xml" -DskipTests clean package
git -C "$REPO_ROOT" diff --check
git -C "$REPO_ROOT" status --short
```

- `scripts/tests/` contains only `product-config-test.sh`: an isolated regression of the
  product-config script on a fixture copy (it needs `mvn` on `PATH` for a `validate` run). It
  does not inspect logging or ZIP contents.
- No logging-security or package-content test script exists in either edition or in their
  history; do not cite one.
- `-DskipTests` skips nothing meaningful today: there are no JUnit tests.

## ZIP Contents

Each `*-build` module runs `maven-assembly-plugin` with `assembly/assembly-zip.xml` and writes
`<plugin>/target/<PluginName>-<version>.zip` without a base directory:

| Path | Source |
| --- | --- |
| `classes/` | the build module's output: the entry class and the filtered `META-INF/MANIFEST.MF` (`Plugin-Class`, `Plugin-Id`, `Plugin-Version`) |
| `conf/` | every file under the build module's `conf/` (`**/*`): today `config.yaml` and `logback.xml`; anything else placed there ships too |
| `lib/` | runtime-scope dependencies: the context and provider JARs, SLF4J/Logback and third-party JARs |
| `LICENSE`, `NOTICE` | Open Source 1.5.0 only, from the component root `bifromq-plugin/`; the Commercial assemblies include neither (its licence is the repository `LICENSE` plus the `thinglinks Commercial License` POM blocks) |

Nothing enforces this automatically. Inspect every archive before publishing:

```bash
for zip in "$REPO_ROOT"/bifromq-*-plugin/target/*.zip; do unzip -l "$zip"; done
```

Expect exactly one ZIP per plugin; only `conf/config.yaml` and `conf/logback.xml` under
`conf/`; the intended SLF4J/Logback (and, for the auth plugin, Spring Boot) JARs in `lib/`;
the licence files your edition defines; and no formatted copies, editor or temporary files,
credentials or extra environment configuration.

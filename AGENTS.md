# Agent Guidelines

Read [`ARCHITECTURE.md`](ARCHITECTURE.md) before designing or implementing changes in this repository, and follow its architectural decisions. Update [`ARCHITECTURE.md`](ARCHITECTURE.md) whenever you introduce or modify an architectural decision.

## Monorepo Layout & Package Boundaries

This is an **`npm workspaces`** monorepo orchestrated with **Turborepo** and **release-please**:

- [`packages/has/`](packages/has/) (`@fklrtw/has`, publishable) — headless signalized Home Assistant engine, generic `Home`/`Area`/`EntityIndex`/`defineHomeFeature()` host lifecycle, signal API, and generic HA presets.
- [`packages/haui/`](packages/haui/) (`@fklrtw/haui`, publishable) — shared ingress-safe UI shell and Apache ECharts dependency graph inspector.
- [`packages/haic/`](packages/haic/) (`@fklrtw/haic`, `"private": true`) — indoor climate app, HTTP server, Insights/Settings UIs, and Home Assistant add-on files (`config.yaml`, `Dockerfile`, `.dockerignore`, `run.sh`, `translations/`).
- [`scripts/`](scripts/) — add-on version sync and multi-package ZIP packaging scripts.

**Strict dependency rules:**
- `@fklrtw/has` must **never** import from `@fklrtw/haui`, `@fklrtw/haic`, `echarts`, `node:http`, `AppConfig`, or HAIC's `Area`.
- `@fklrtw/haui` must **never** import from `@fklrtw/haic`.

## Commands

- **Build all packages**: `npm run build` (`turbo run build`) or `npx tsc -b`
- **Type-check all packages & scripts**: `npm run typecheck` (`turbo run typecheck && tsc -p scripts/tsconfig.json --noEmit`)
- **Run all tests**: `npm test` (`turbo run test && tsx --test 'scripts/**/*.test.ts'`)
- **Clean build outputs**: `npm run clean`
- **Release automation**: Google `release-please` ([`release-please-config.json`](release-please-config.json), [`.release-please-manifest.json`](.release-please-manifest.json)) derives independent semver bumps from Conventional Commits
- **Add-on packaging**: `npm run sync-addon-version` / `npm run package` / `npm run release:addon`
- **Local Docker build**: `docker build -f packages/haic/Dockerfile .`

## Core Invariants

1. **Strict TypeScript & ESM**:
   - Preserve all strict compiler options in [`tsconfig.base.json`](tsconfig.base.json) (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `verbatimModuleSyntax`, `composite`).
   - Use `.js` extensions on all relative imports and `import type` for type-only imports.

2. **Reactive Entity Graph & Signal Syntax**:
   - Construct signal entities inside `runInEntityContext({registry, logger, area?}, () => { ... })` using factories/presets from [`packages/has/src/signals/`](packages/has/src/signals/) and [`packages/haic/src/signals/`](packages/haic/src/signals/).
   - Read upstream signals via call syntax (`sensor()`) inside `computed()` and `effect()` so [`Registry`](packages/has/src/classes/registry.ts) records dependencies automatically.
   - Use `untracked(() => sensor())` in reactive code (and `entityOf(sensor).untrackedValue` only for read-only inspection endpoints that must not trigger recomputation).
   - Express side effects via `effect()` (tracked, `onCleanup`, stores `DateTime`) or `trigger()` (rising-edge `when()` tracked, `then()` untracked, optional `debounceTime`, stores `boolean`).
   - Never introduce dependency cycles (`Registry` enforces a DAG and throws on cycles).
   - Prefix internal-only entities with `#` (never pushed to Home Assistant) and virtual Home Assistant entities with `haic_` (configured via `RegistryOptions` in `Home`).

3. **Configuration Exhaustiveness**:
   - Keep every `AppConfig` option synchronized across [`packages/haic/config.yaml`](packages/haic/config.yaml), [`packages/haic/src/config.d.ts`](packages/haic/src/config.d.ts), and `CONFIG_FIELD_METADATA` in [`packages/haic/src/config-schema.ts`](packages/haic/src/config-schema.ts) (including its `reloadMode`).
   - Options marked `reactive` must be backed by `#config_*` [`ConfigEntity`](packages/has/src/classes/entities/config-entity.ts) instances and updated in `applyReactiveConfig()`.

4. **Lifecycle & Teardown**:
   - Ensure any new timers, intervals, or subscriptions owned by `Home`, `Registry`, or entities are cleaned up in `destroy()` so structural hot-reloads leak nothing.

5. **Ingress-Safe Web UI**:
   - Prefix all UI links, asset paths, and `fetch()` endpoints with `normalizeIngressBasePath()`.
   - Share styles and parameterized top-level navigation via [`packages/haui/src/ui-shell.ts`](packages/haui/src/ui-shell.ts), and keep `GET /health` accessible without Ingress IP restriction.

6. **Tests & Documentation**:
   - Co-locate `node:test` unit tests (`*.test.ts`) alongside modified or new modules.
   - Add thorough inline JSDoc comments to new or modified classes, functions, and interfaces.

7. **No Half Measures**:
   - Finish every task thoroughly: fix root causes and any clearly spotted bugs instead of documenting or deferring them for later.
   - Do not leave workarounds, partial cleanups, missing docs, missing tests, or unverified changes behind.

8. **Commit Messages & Attribution**:
   - Always generate properly formatted Conventional Commit messages (`<type>(<scope>): <summary>`) with a concise explanatory body when helpful.
   - Respect Git commit message line-width conventions: keep the subject line concise (target ≤ 50 characters, hard limit 72 characters), wrap body lines at 72 characters, and separate the subject, body, and trailers with blank lines.
   - Always include the trailer `Co-authored-by: Antigravity <noreply@google.com>` to clearly attribute AI assistance.

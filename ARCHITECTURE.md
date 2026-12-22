# Architecture

This document describes the core architectural decisions, runtime patterns, and structural invariants of the **`@fklrtw/home-assistant` monorepo** (`@fklrtw/has`, `@fklrtw/haui`, and `@fklrtw/haic`).

---

## 1. System Overview

HAIC is a Home Assistant add-on and standalone Node.js service that monitors indoor air quality and building physics per Home Assistant area, computes a continuous ventilation necessity metric in `[-1, 1]`, publishes virtual sensors back to Home Assistant, and drives voice announcements, notification lights, and thermostat presets.

The building-physics formulas and ventilation necessity mathematical model are documented separately in [`documentation.typ`](documentation.typ) (rendered as [`documentation.pdf`](documentation.pdf)).

---

## 2. Monorepo Architecture, Runtime & Tooling Decisions

### Three-Package Monorepo Layout

The repository is organized as an **`npm workspaces`** monorepo ([`package.json`](package.json)) with TypeScript project references ([`tsconfig.base.json`](tsconfig.base.json), root solution [`tsconfig.json`](tsconfig.json)), **Turborepo** ([`turbo.json`](turbo.json)), and **release-please** ([`release-please-config.json`](release-please-config.json), [`.release-please-manifest.json`](.release-please-manifest.json)):

| Package | Directory | Publishable | Responsibility |
| --- | --- | --- | --- |
| `@fklrtw/has` | [`packages/has/`](packages/has/) | Yes | Headless signalized Home Assistant reactive entity graph engine, generic `Home`/`Area`/`EntityIndex`/`defineHomeFeature()` host lifecycle, generic `ConfigStore<CONFIG>` and `HomeManager<CONFIG, RUNTIME>`, `sendVoiceAnnouncement()`, `createSafeReplacer()`, signal facade API, generic math/string utilities, and generic Home Assistant entity presets. |
| `@fklrtw/haui` | [`packages/haui/`](packages/haui/) | Yes | Shared ingress-safe UI shell (`ui-shell.ts`), reusable Ingress/dependency-graph HTTP request handler (`http-server.ts`), and Apache ECharts dependency graph inspector (`dependency-graph.ts`). |
| `@fklrtw/haic` | [`packages/haic/`](packages/haic/) | No (`"private": true`) | Indoor climate monitoring & ventilation recommendation app, HAIC branding/navigation config (`ui-config.ts`), HTTP route handlers, Insights/Settings UIs, and Home Assistant add-on files (`config.yaml`, `Dockerfile`, `.dockerignore`, `run.sh`, `translations/`). |
| Release scripts | [`scripts/`](scripts/) | — | Add-on version synchronization ([`scripts/sync-addon-version.ts`](scripts/sync-addon-version.ts)), multi-package ZIP packaging ([`scripts/package-addon.ts`](scripts/package-addon.ts)), CI/release app discovery ([`scripts/list-addons.ts`](scripts/list-addons.ts)), and idempotent npm OIDC publishing ([`scripts/publish-npm.ts`](scripts/publish-npm.ts)). |

### Dependency Direction & Boundaries

- **`@fklrtw/has`** has zero dependencies on `@fklrtw/haui`, `@fklrtw/haic`, `echarts`, `node:http`, `AppConfig`, or HAIC's `Area` class.
- **`@fklrtw/haui`** depends on `@fklrtw/has` and `echarts`, with zero dependencies on `@fklrtw/haic`. Branding, page titles, and navigation items are passed in as parameters.
- **`@fklrtw/haic`** depends on `@fklrtw/has` and `@fklrtw/haui` and owns all indoor-climate domain logic and Home Assistant add-on packaging metadata.

### Node.js ESM, Strict TypeScript & Tooling

- **Strict TypeScript Project References** ([`tsconfig.base.json`](tsconfig.base.json), [`tsconfig.json`](tsconfig.json)):
  - Every package uses `"type": "module"` with TypeScript `"module": "nodenext"`, `"target": "esnext"`, and `"composite": true`.
  - Strict compiler flags are enabled: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`, `verbatimModuleSyntax`, `isolatedModules`, and `noUncheckedSideEffectImports`.
  - All relative imports must use `.js` extensions, and type-only imports must use `import type`.
  - Run `npx tsc -b` to compile all three packages in topological order (`packages/has` → `packages/haui` → `packages/haic`).
- **Turborepo & release-please**:
  - `turbo.json` defines `build` (`dependsOn: ["^build"]`, `outputs: ["dist/**"]`), `typecheck` (`dependsOn: ["^build"]`), `test` (`dependsOn: ["^build"]`), and `clean`.
  - Root scripts:
    - `npm run build` — `turbo run build`
    - `npm run typecheck` — `turbo run typecheck && tsc -p scripts/tsconfig.json --noEmit`
    - `npm test` — `turbo run test && tsx --test 'scripts/**/*.test.ts'`
    - `npm run sync-addon-version` — syncs `package.json` versions into `config.yaml` for all discovered add-ons (or a single add-on with `-- --app <name>`)
    - `npm run package` — assembles the multi-package Home Assistant add-on ZIP via `scripts/package-addon.ts` (supports `-- --app <name>`, `--output <path>`, and `--all`)
    - `npm run release:addon` — runs `scripts/release-addon.ts` to sync version(s) and build ZIP archive(s) (supports `-- --app <name>`, `--output <path>`, and `--all`)
    - `npm start` — `npm run --workspace=@fklrtw/haic start`
- **Zero-Framework Server & UI**:
  - Uses Node's built-in `node:http` server ([`packages/haic/src/server/http-server.ts`](packages/haic/src/server/http-server.ts)) and server-rendered HTML/CSS/JS pages with no frontend framework or bundler.
  - Apache ECharts is served directly from `node_modules` via `resolveEchartsScriptPath()` in [`packages/haui/src/dependency-graph.ts`](packages/haui/src/dependency-graph.ts) (`createRequire(import.meta.url)`).
- **Testing**:
  - Built-in `node:test` and `node:assert/strict`, executed via `tsx --test`.
  - Tests are co-located next to their source modules as `*.test.ts`.
- **Logging & Time**:
  - Structured logging via `pino` with `pino-pretty` transport ([`packages/haic/src/index.ts`](packages/haic/src/index.ts)), creating child loggers per subsystem (`api`, `registry`, `home-manager`, `home`, `config-store`, etc.).
  - All date/time, duration, and interval calculations use `luxon` (`DateTime`, `Duration`, `Interval`) with `Settings.defaultZone = env.TZ ?? 'Europe/Berlin'`.

---

## 3. Dual-Mode Deployment, Add-on Packaging & Home Assistant Integration

### Container vs. Development Mode

[`packages/haic/src/index.ts`](packages/haic/src/index.ts) detects the runtime environment via `SUPERVISOR_TOKEN` (also reflected in [`packages/haic/Dockerfile`](packages/haic/Dockerfile), [`packages/haic/run.sh`](packages/haic/run.sh), and [`packages/haic/config.yaml`](packages/haic/config.yaml)):

- **Container mode** (`SUPERVISOR_TOKEN` is set):
  - Connects to Home Assistant Core at `http://supervisor/core` using `SUPERVISOR_TOKEN`.
  - Reads `/data/options.json` and persists configuration updates through the Supervisor API (`http://supervisor/addons/self/options`).
  - Binds HTTP server to `0.0.0.0:8080` and restricts all routes except `/health` to the Home Assistant Supervisor Ingress proxy (`172.30.32.2` / `::ffff:172.30.32.2`).
- **Development mode** (`SUPERVISOR_TOKEN` is unset):
  - Loads `.env` (`HASS_URL`, `HASS_TOKEN`).
  - Reads and writes `./config.json`.
  - Binds HTTP server to `localhost:8080` without Ingress IP restriction.

### Multi-Package Docker Build & ZIP Layout

- Local Docker builds run from the repository root: `docker build -f packages/haic/Dockerfile .`.
- [`packages/haic/Dockerfile`](packages/haic/Dockerfile) copies root workspace manifests (`package.json`, `package-lock.json`, `tsconfig.base.json`, `tsconfig.json`) and `packages/*/package.json` first for cache-friendly `npm ci`, copies `packages/{has,haui,haic}`, runs `npx tsc -b && npm prune --omit=dev`, and executes `/app/packages/haic/run.sh` (`exec node /app/packages/haic/dist/index.js`).
- [`scripts/addon-utils.ts`](scripts/addon-utils.ts) discovers add-on packages under `packages/*/` (directories containing both `package.json` and `config.yaml`), resolves `--app <name>` (or auto-selects when only one add-on exists), and computes transitive internal workspace dependencies so future add-ons only bundle the packages they actually depend on.
- [`scripts/package-addon.ts`](scripts/package-addon.ts) builds a `<slug>-<version>.zip` archive containing add-on metadata files (`config.yaml`, `Dockerfile`, `.dockerignore`, `run.sh`, and optional `translations/`) at `<slug>/` alongside the root workspace manifests and the target app plus its transitive workspace dependencies under `packages/` (excluding `*.test.ts`, secrets, build artifacts, and `scripts/`), plus `packages/<app>/run.sh` (mode `0o100755`) so the Dockerfile works identically in both local and ZIP builds. Inside the generated ZIP, `stripConfigYamlImage()` removes any top-level `image:` line from `config.yaml` so `/addons/local/` installs always build locally from `Dockerfile`, while the committed `config.yaml` on disk retains its GHCR `image:` reference.
- [`scripts/sync-addon-version.ts`](scripts/sync-addon-version.ts) synchronizes `packages/<app>/package.json`'s `version` into `packages/<app>/config.yaml` (all discovered add-ons by default, or a single add-on via `--app <name>`).
- [`scripts/release-addon.ts`](scripts/release-addon.ts) forwards `--app`, `--output`, and `--all` flags through version sync and ZIP packaging in one step.

### GitHub Home Assistant App Repository & Automated Releases

- [`repository.yaml`](repository.yaml) at the repository root registers **`fklrtw's Home Assistant`** (`https://github.com/fklrtw/home-assistant`) with Home Assistant Supervisor, which discovers apps recursively via `packages/*/config.yaml`.
- [`packages/haic/config.yaml`](packages/haic/config.yaml) declares `image: "ghcr.io/fklrtw/haic"` (multi-arch OCI manifest list without `{arch}` or tag) so Supervisor pulls `ghcr.io/fklrtw/haic:<version>` for the host architecture (`amd64` / `aarch64`) instead of building from source on the HA device.
- [`.github/workflows/ci.yaml`](.github/workflows/ci.yaml) runs `npm run typecheck`, `npm run build`, `npm test`, and a Docker build smoke check across all apps returned by [`scripts/list-addons.ts`](scripts/list-addons.ts) on PRs and pushes to `main`.
- [`.github/workflows/release.yaml`](.github/workflows/release.yaml) runs `googleapis/release-please-action@v4` on `main` using [`release-please-config.json`](release-please-config.json) and [`.release-please-manifest.json`](.release-please-manifest.json) to derive independent per-package semver bumps from Conventional Commits, maintain the rolling Release PR, update internal workspace dependencies via the `node-workspace` plugin, and bump `packages/haic/config.yaml` via `extra-files` (`generic` + inline `# x-release-please-version` marker). When a Release PR is merged (or on `workflow_dispatch`), [`scripts/publish-npm.ts`](scripts/publish-npm.ts) publishes unpublished non-private packages in topological order using **npm OIDC Trusted Publishing** (`id-token: write`, `--provenance --access public`, no stored npm token), and Buildx + QEMU pushes missing multi-arch `ghcr.io/<owner>/<app>:<version>` images from repository root context.

### Serialized & Rate-Limited API Layer

[`API`](packages/has/src/classes/api.ts) centralizes all Home Assistant REST and WebSocket communication and is decoupled from `AppConfig` via `ApiOptions` (`{minimumQueueDelayMs?: number}`):

- **Serialized Queue**: Background REST (`sendRequest`), WebSocket (`sendMessage`), service (`callService`), and subscription (`subscribe`) calls are serialized through a promise-chain queue (`#queueTail`), enforcing `api.minimumQueueDelayMs` milliseconds between consecutive releases.
- **Interactive UI Read Path**: `API.sendInteractiveRequest()` bypasses `#queueTail`, uses fail-fast timeouts and `AbortSignal` cancellation, and powers interactive UI reads (`GET /api/insights/history`) so UI requests never freeze behind background sensor pushes and never stall app automations.
- **Exponential Backoff**: `sendMessage` and `sendRequest` retry failed calls up to 5 times with `5000 * 2^retry` ms backoff.
- **Throttled Outbound State Pushes**: `sendEntityState()` enforces a 30-second per-entity deduplication window (`#lastSentEntityStateTimestampMap`) and pushes state via `POST /api/states/<hassDomain>.<entity.id>` (`sensor.*` by default, `binary_sensor.*` for [`EdgeTrigger`](packages/has/src/classes/entities/edge-trigger.ts) entities). `Entity.toHassState()` emits `friendly_name`, non-null `device_class`, `unit_of_measurement`, `state_class`, `icon`, `area_id`/`area_name` (when scoped to an area), and snake-cased custom attributes. Dynamic `icon` and `attributes` resolvers always execute inside `runUntracked()`.
- **Domain Announcements**: HAIC voice announcements live in [`packages/haic/src/announcements.ts`](packages/haic/src/announcements.ts) (`sendVoiceAnnouncement()`), implemented over `api.callService()`.

---

## 4. Reactive Entity Graph & Dependency Tracking

HAIC models sensors, configuration values, computed metrics, schedules, and triggers as nodes in a reactive directed acyclic graph (DAG) managed by [`Registry`](packages/has/src/classes/registry.ts). `Registry` accepts `RegistryOptions` (`{virtualEntityPrefix?, ignoredEntityPrefixes?}`) so `@fklrtw/has` remains prefix-agnostic.

### Generic `Home`, `Area`, `EntityIndex` & Composable Features

[`Home`](packages/has/src/classes/home.ts) and [`Area`](packages/has/src/classes/area.ts) live in `@fklrtw/has` and stay domain-agnostic. Domain apps mount isolated [`HomeFeature`](packages/has/src/classes/home-feature.ts) modules via `home.use(feature)` (`defineHomeFeature()`):

- **Startup Stitching & Inverted Index ([`packages/has/src/classes/discovery.ts`](packages/has/src/classes/discovery.ts))**: `stitchHassSnapshot()` joins `entity_registry`, `device_registry`, and `states` once into `DiscoveredEntity` records using Home Assistant-native inheritance (`areaId = entity.area_id ?? device.area_id ?? null`, disabled if either entity or device is disabled, deduplicated union of entity + device labels, state-only fallback entities). `EntityIndex` builds inverted indexes on `entityId` ($O(1)$), `domain`, `deviceClass`, `platform`, `deviceId`, `manufacturer`, `model`, and `label`, excluding disabled entities by default (`includeDisabled` opt-in) while keeping hidden entities visible.
- **Scoped Discovery Released After Init**: `HomeDiscovery` / `AreaDiscovery` (including `primaryTemperatureEntity`, `primaryHumidityEntity`, `devices`, and `home` cross-area lookup) are passed **only** into `setupHome()` and `setupArea()`. Once `afterHydrate()` finishes, `Home.init()` clears raw registries (`registry.initialized()`) and drops all discovery indexes so startup snapshots can be garbage collected.
- **Feature Isolation**: Features cannot look up one another directly; cross-feature reactivity flows exclusively through `Registry` signals.
- **HAIC Feature ([`packages/haic/src/features/indoor-climate.ts`](packages/haic/src/features/indoor-climate.ts))**: `createIndoorClimateFeature(appConfig)` and `createIndoorClimateRuntime()` own all indoor-climate discovery, building-physics/ventilation wiring, 7-day window history hydration (`afterHydrate`), dev-mode `data/*.json` dumps (`onSnapshotLoaded`), and reactive config updates (`applyReactiveConfig`).

### Signal Facade Layer & Ambient Context

Reactive entities are defined using an Angular-signal-inspired facade layer under [`packages/has/src/signals/`](packages/has/src/signals/) over the engine classes (no Angular or third-party signal library is used):

- **Ambient Context ([`packages/has/src/signals/context.ts`](packages/has/src/signals/context.ts))**: `runInEntityContext({registry, logger, area?}, () => { ... })` pushes a synchronous context frame so factories do not repeat `registry`, `logger`, and `area` at every call site. Async / Promise-returning callbacks are rejected. Area metadata uses the structural [`EntityArea`](packages/has/src/classes/entity.ts) interface (`{readonly id: string; readonly name: string}`).
- **Callable Facades ([`packages/has/src/signals/facade.ts`](packages/has/src/signals/facade.ts))**: Every factory returns a frozen callable function wrapping an engine `Entity` via a hidden symbol (`entityOf(signal)` unwraps it for wiring, inspection, and tests). Because `Function.prototype.name` is non-writable, entities use `friendlyName` throughout the engine and facade (Home Assistant's `friendly_name` attribute and the graph UI JSON field `name` are unchanged).
- **Generic Factories ([`packages/has/src/signals/factories.ts`](packages/has/src/signals/factories.ts))**: `haEntity()` (read-only HA-backed entity), `configSignal()` (writable `#config_*` signal with `.set()`/`.update()` returning `boolean` on change), `computed()` (derived signal), `effect()` (tracked side effect with `onCleanup`), and `trigger()` (edge-triggered `when`/`then` sugar with optional `debounceTime`).
- **Generic HA Presets ([`packages/has/src/signals/presets/`](packages/has/src/signals/presets/))**: `sensors.ts` and `specialized.ts` provide generic Home Assistant sensor/device facades (including generic boolean [`WindowSensor`](packages/has/src/classes/entities/sensors/window.ts), which HAIC extends via [`VentilationWindowSensor`](packages/haic/src/classes/entities/ventilation-window-sensor.ts) using the `Entity.onStateChange?` hook).
- **HAIC Domain Presets ([`packages/haic/src/signals/presets/`](packages/haic/src/signals/presets/))**: `building-physics.ts`, `ventilation-necessity.ts`, and `controls.ts` take explicit upstream signal arguments and derive default IDs/names via `presetIdentity()`, which prepends `registry.virtualEntityPrefix`. [`packages/haic/src/signals/index.ts`](packages/haic/src/signals/index.ts) re-exports `@fklrtw/has` alongside the HAIC domain presets.
- **JSON Serialization**: `createSafeReplacer()` in [`packages/haic/src/server/http-server.ts`](packages/haic/src/server/http-server.ts) unwraps signal facades via `entityOf()` and serializes `untrackedValue` (no side effects, cycle-safe).

### Automatic Dependency Recording & `untracked()`

- [`ComputedEntity.update()`](packages/has/src/classes/entities/computed.ts) wraps `this.compute()` in `registry.startRecordingDependencies(this.id)` and `registry.stopRecordingDependencies(this.id)`.
- Reading a signal via call syntax (`temperature()`) delegates to [`Entity.value`](packages/has/src/classes/entity.ts), calling `registry.recordDependency(this.id)` to register the read entity as an upstream dependency on the active recording frame.
- [`untracked()`](packages/has/src/signals/untracked.ts) delegates to the engine-level [`tracking-scope.ts`](packages/has/src/classes/tracking-scope.ts) depth counter. Reads inside `untracked()` skip dependency recording, while a dirty `ComputedEntity` refreshed inside `untracked()` suspends the outer untracked scope so it still records its own upstream dependencies.
- Internal engine self-checks (such as comparing a newly computed value against the stored value in `ComputedEntity.update()` or `ConfigEntity.setConfigValue()`) read `this.untrackedValue` / `this.rawValue`; read-only inspection endpoints use `entityOf(signal).untrackedValue`.

### DAG Cycle Enforcement & Re-Entrant Safety

- `Registry.#buildUpdateMap()` inverts `#dependencyMap` into `#updateMap` (mapping each entity to its downstream dependents) whenever a recording stops, and runs an $O(V + E)$ DFS cycle check that throws immediately if any cycle is detected.
- If `Registry.updatedEntity()` is invoked while `isRecordingDependencies()` is `true`, propagation is deferred onto `#eventQueue` so re-entrant updates cannot corrupt an active recording frame.

### Pausable Event Queue, Startup Sequence & Periodic Ticks

- Incoming WebSocket `state_changed` events and deferred `entity_updated` notifications are buffered in `Registry.#eventQueue` and drained every 250 ms.
- Every 30 minutes, `Registry.refreshReportedStates()` fetches `GET /api/states` through `API`'s serialized queue and calls `Entity.markReported()` on tracked physical sensors whose `last_reported` (or `last_updated`) timestamp is newer than `#lastUpdate` (excluding `unavailable`/`unknown` states), keeping steady sensors fresh without relying on WebSocket `state_reported` subscriptions (which Home Assistant rejects without an internal event filter).
- During startup ([`HomeManager.#buildAndActivateHome()`](packages/haic/src/classes/home-manager.ts) → [`Home.init()`](packages/has/src/classes/home.ts)), `#eventQueue` remains paused while `Home.init()` fetches initial Home Assistant registries/states, invokes `onSnapshotLoaded`, stitches `EntityIndex`es, runs `setupHome()` and hydrates home-level root sensors, creates non-excluded `Area` instances and runs `setupArea()` + hydrates area root sensors, runs `afterHydrate()`, discards startup discovery indexes (`registry.initialized()`), runs `registry.initializeComputedEntities()` (`entity.update(true)`), and finally calls `registry.unpauseEventQueue()`.
- Periodic ticks: `Registry` ticks all [`Schedule`](packages/has/src/classes/entities/schedule.ts) entities every 15 seconds; [`TimeSensor`](packages/has/src/classes/entities/time.ts) (`#time`) ticks every 30 seconds.

### Hybrid Push/Pull, Trailing-Edge Throttle, Staleness & Coercion

- [`ComputedEntity`](packages/has/src/classes/entities/computed.ts) implements [`Destroyable`](packages/has/src/classes/destroyable.ts) and tracks `#isDirty` and `#minimumLatency` (default 30 seconds, accepting any `DurationLike`). When a non-forced upstream update arrives before `#minimumLatency` has elapsed, a single non-stacking trailing-edge timer is scheduled for the remaining duration so bursts coalesce into one deferred evaluation once the latency window closes (ensuring side-effect entities never stall silently). Passing `force = true` (used by config hot-reloads and initial startup computation) cancels any pending timer, bypasses `#minimumLatency`, and propagates immediately. `Registry.destroy()` calls `destroy()` on every entity implementing `Destroyable`.
- [`Entity`](packages/has/src/classes/entity.ts) enforces `#stalenessThreshold` on root/physical sensors (12 hours for temperature, relative humidity, CO2, AQI, and weather; 24 hours for thermostats; 36 hours for `nextAlarmSensor`; 6 days for window sensors; 7 days for schedules; `null` for static Home Assistant helpers such as `input_number.<area>_preheat_offset` so they never expire once hydrated; [`ConfigEntity`](packages/has/src/classes/entities/config-entity.ts) is never stale) and applies optional [`ValueCoercion`](packages/has/src/classes/entities/coercions/types.ts) lambdas on every value assignment.
- [`ComputedEntity`](packages/has/src/classes/entities/computed.ts) derives staleness from its recorded upstream dependencies rather than expiring on an independent wall-clock timeout: it is stale only before its first computation or when any upstream dependency is stale (or `'never'` for aggregating entities such as [`VentilationNecessitySensor`](packages/haic/src/classes/entities/computed/ventilation-necessity.ts) that gracefully ignore individual stale/null sub-sensors).

### Entity ID Prefix Conventions

- `#`-prefixed IDs (e.g., `#time`, `#config_*`) are internal-only entities and are never pushed to Home Assistant (`!entity.id.startsWith('#')`).
- HAIC configures `Registry` with `{virtualEntityPrefix: 'haic_', ignoredEntityPrefixes: ['haic_', 'sensor.haic_', 'binary_sensor.haic_', 'sensor.ventilation_recommendation']}`. Virtual computed entities are published to Home Assistant as `sensor.haic_*` (numeric sensors with `state_class: 'measurement'`, effects with `device_class: 'timestamp'`), and virtual [`EdgeTrigger`](packages/has/src/classes/entities/edge-trigger.ts) entities are published as `binary_sensor.haic_*` (`'on'`/`'off'`). Incoming `state_changed` / `entity_registry_updated` events for ignored prefixes are dropped to prevent feedback loops.
- Outbound metadata changes: `ComputedEntity.update()` compares a serialized signature of resolved `icon` and `customAttributes` across evaluations and notifies the registry even when the primary value is unchanged (still respecting `API.sendEntityState()`'s 30-second throttle).

### Effects & Triggers as Reactive Entities

[`Trigger`](packages/has/src/classes/entities/trigger.ts) is the generic base class extending `ComputedEntity<VALUE_TYPE>` so side effects participate in the same dependency graph, update propagation, `Destroyable` teardown, and `'Trigger'` graph UI role:

- [`EffectEntity`](packages/has/src/classes/entities/effect-entity.ts) (created via `effect()`) tracks all reads inside its callback, invokes registered `onCleanup` callbacks untracked before each re-run and on `destroy()`, uses `stalenessMode: 'never'`, and stores the `DateTime` of its last run.
- [`EdgeTrigger`](packages/has/src/classes/entities/edge-trigger.ts) (created via `trigger()`) tracks `when()`, executes `then()` **untracked** only on `false`/`null` → `true` rising edges (optionally debounced by `debounceTime`), cancels pending timers on falling edge or `destroy()`, and stores the current `boolean` condition.
- Area controllers in [`packages/haic/src/signals/presets/controls.ts`](packages/haic/src/signals/presets/controls.ts):
  - `ventilationNecessityAnnouncement()` fires debounced voice announcements via `sendVoiceAnnouncement()`.
  - `notificationLightControl()` (`effect()`, default 2000 ms latency) synchronizes area notification [`Light`](packages/has/src/classes/entities/light.ts) state/brightness/RGB color with `ventilationNecessitySensor`, `isVentilating`, and `notificationSchedule`, deduplicating redundant service calls.
  - `temperatureControl()` (`effect()`) manages thermostat preset modes (`eco`, `comfort`, `none`) based on heating schedules, bridged alarm pre-heat windows, and 1-hour manual overrides.

---

## 5. Configuration Schema, Persistence & Three-Tier Hot-Reload

### Single Source of Truth

[`packages/haic/src/config.d.ts`](packages/haic/src/config.d.ts), [`packages/haic/src/config-schema.ts`](packages/haic/src/config-schema.ts), and [`packages/haic/config.yaml`](packages/haic/config.yaml) define the application configuration schema:

- `CONFIG_FIELD_METADATA` in `packages/haic/src/config-schema.ts` is typed as `Record<keyof AppConfig, ConfigFieldMetadata>`, providing compile-time exhaustiveness for validation (`validateAppConfig`), diffing (`diffAppConfig`), reload routing (`ConfigReloadMode`), and Settings UI rendering.
- Every new configuration option must be added to `packages/haic/config.yaml`, `packages/haic/src/config.d.ts`, and `CONFIG_FIELD_METADATA` in `packages/haic/src/config-schema.ts`.

### Three-Tier Reload Classification

Each `AppConfig` key is classified into one of three `ConfigReloadMode` values:

1. **`reactive`**: Updates internal `#config_*` [`ConfigEntity`](packages/has/src/classes/entities/config-entity.ts) instances in-place via `Home.applyReactiveConfig()` and `Area.applyReactiveConfig()`. Only computed entities whose effective configuration values actually changed are marked dirty with `force = true` and recomputed.
2. **`structural`**: Changes which areas or root sensors exist; tears down the active `Home` (`destroy()`) and performs a clean re-initialization. Also triggered (with a 5-second debounce in `Registry`) when Home Assistant emits `area_registry_updated`, or `entity_registry_updated` for `create`/`remove` actions or structural `update` changes (`area_id`, `device_id`, `disabled_by`, `entity_id`) affecting tracked entities or discoverable Home Assistant domains (ignoring metadata-only updates such as `mobile_app` sensor refreshes).
3. **`api`**: Updates `api.minimumQueueDelayMs` immediately for subsequent API calls without touching `Home`.

### Persist-Before-Mutate & Serialized Lifecycle

- Generic [`HomeManager<CONFIG, RUNTIME>`](packages/has/src/classes/home-manager.ts) (wired for HAIC via [`createIndoorClimateHomeManager()`](packages/haic/src/classes/home-manager.ts)) serializes `initialize()`, `reloadHome()`, and `updateConfig()` through `#operationQueue` so concurrent reloads or saves cannot interleave.
- `HomeManager.updateConfig()` validates the candidate payload and persists it via generic [`ConfigStore<CONFIG>`](packages/has/src/classes/config-store.ts) (which validates on both load and save, using `POST /addons/self/options` in container mode with a 15s timeout and formatted `./config.json` in dev mode) **before** mutating `#activeConfig` or `#activeRuntime`. If persistence fails, live state remains intact.
- Voice announcements invoke the configured `notification_script` via [`sendVoiceAnnouncement()`](packages/has/src/announcements.ts); a minimal copy-pasteable Home Assistant script satisfying its parameter contract lives at [`examples/voice-announcement-script.yaml`](examples/voice-announcement-script.yaml).

---

## 6. Web UI & Ingress Architecture

- **Reusable HTTP Handler & Parameterized UI Shell** ([`packages/haui/src/http-server.ts`](packages/haui/src/http-server.ts), [`packages/haui/src/ui-shell.ts`](packages/haui/src/ui-shell.ts), [`packages/haic/src/server/ui-config.ts`](packages/haic/src/server/ui-config.ts), [`packages/haic/src/server/http-server.ts`](packages/haic/src/server/http-server.ts)):
  - `createHauiRequestHandler()` centralizes `/health`, `isIngressProxyAddress()`, optional SVG favicon serving, `/registry/*` inspection/graph/SSE/ECharts routes, and top-level `500` error handling (delegating app routes via `handleRoute`), alongside exported `HTTP_HEADERS_TIMEOUT_MILLISECONDS` (`15s`) and `HTTP_REQUEST_TIMEOUT_MILLISECONDS` (`30s`).
  - `normalizeIngressBasePath(request.headers['x-ingress-path'])` normalizes the Supervisor Ingress prefix so all `<a href>`, `<script src>`, and `fetch()` URLs resolve identically under both Home Assistant Ingress (`/api/hassio_ingress/<token>/...`) and direct local access (`/`).
  - `renderAppNavigationHtml()` defaults to only the `Dependency Graph` tab and accepts `{brandLabel, navigationItems}` so `@fklrtw/haui` stays app-agnostic while `@fklrtw/haic` supplies `HAIC_FAVICON_SVG` and `HAIC_NAVIGATION_ITEMS`.
  - Shared Home Assistant-aligned CSS design tokens (light/dark fallback palettes, flat `12px` cards, 56px app bar with underline tabs, `.ha-switch` toggles) are centralized in `renderSharedUiStyles()`.
  - `renderThemeSyncScript()` exposes `window.haicTheme`, which safely reads Home Assistant's live CSS custom properties from `window.parent` under same-origin Ingress (falling back to `localStorage` and `prefers-color-scheme` in standalone dev mode).
  - *Stretch goal (Option B):* If richer interactive widgets (dialogs, searchable entity pickers, etc.) are needed later, the UI can adopt **Web Awesome** (`@awesome.me/webawesome`) Web Components served locally from `node_modules` and styled via the same synced tokens, without coupling to Home Assistant's internal `ha-*` components.
  - *Stretch goal — Longer Retention Window (Home Assistant Long-Term Statistics):* By default, `GET /api/insights/history` queries `history/period` and is therefore bounded by Home Assistant Recorder's `purge_keep_days` window (typically 10 days). To support multi-week and seasonal trends (`30d`, `90d`, `1y`) without local HAIC storage:
    1. *(Implemented)* Numeric `sensor.haic_*` entities emit `state_class: 'measurement'` (alongside `unit_of_measurement`, `device_class`, and `icon`) so Home Assistant's Recorder automatically compiles 5-minute and hourly long-term statistics.
    2. Extend `GET /api/insights/history` to query Home Assistant's WebSocket `recorder/statistics_during_period` for ranges beyond Recorder's short-term retention while keeping `history/period` for high-resolution `24h`–`7d` views.
- **HTTP Endpoints** ([`packages/haic/src/server/http-server.ts`](packages/haic/src/server/http-server.ts)):
  - `GET /health` — Unauthenticated health check (`200 Hi!`), exempt from Ingress proxy IP restriction for the Supervisor watchdog.
  - `GET /`, `GET /insights` — Default landing page serving the Apache ECharts Insights Dashboard ([`packages/haic/src/server/insights-page.ts`](packages/haic/src/server/insights-page.ts)), updated live via SSE and backed by Home Assistant Recorder history, including Whole-Home Heating & Pre-Heat Schedule Gantt and Room Deep-Dive Heating & Pre-Heating Timeline diagnostics.
  - `GET /api/insights/live`, `GET /api/insights/history` — Untracked whole-home live snapshot and batched per-area Home Assistant `history/period` aggregation ([`packages/haic/src/server/insights-data.ts`](packages/haic/src/server/insights-data.ts)).
  - `GET /settings` — Self-contained Settings UI ([`packages/haic/src/server/settings-page.ts`](packages/haic/src/server/settings-page.ts)).
  - `GET /api/settings`, `PUT /api/settings` — Loads current config, field metadata, and live Home Assistant areas/entities; validates, persists, and hot-reloads config updates.
  - `GET /registry/dependency-graph` — Interactive Apache ECharts dependency graph UI ([`packages/haui/src/dependency-graph.ts`](packages/haui/src/dependency-graph.ts), parameterized with `DependencyGraphRenderOptions`).
  - `GET /registry/dependency-graph/data`, `GET /registry/dependency-graph/events`, `GET /registry/dependency-graph/echarts.min.js` — Graph snapshot payload, live Server-Sent Events stream (`entity_updated` and `reload` events from `Registry`), and cached ECharts browser bundle resolved via `resolveEchartsScriptPath()`.
  - `GET /home`, `GET /registry/dependency-map`, `GET /registry/update-map` — JSON inspection endpoints using `createSafeReplacer()` to handle `Map`, `Set`, `Entity`, and circular references.

---

## 7. Current Limitations & Known Technical Debt

The following behaviors exist in the current codebase as environment-specific assumptions or incomplete cleanup rather than target architectural rules:

- **Hardcoded Hardware & Integration Filters**:
  - [`createIndoorClimateFeature()`](packages/haic/src/features/indoor-climate.ts) filters `assist_satellite` devices for `manufacturer === 'Nabu Casa' && model === 'Home Assistant Voice PE'` (and `kiosk_satellite`) to discover `notificationLight` and `announcementTarget`.
  - `temperatureControl()` in [`packages/haic/src/signals/presets/controls.ts`](packages/haic/src/signals/presets/controls.ts) and [`packages/haic/src/util.ts`](packages/haic/src/util.ts) (`isVersatileThermostat`) assume `versatile_thermostat` with `none` / `eco` / `comfort` preset modes.
- **Implicit Per-Area Entity Naming Conventions**:
  - Optional area entities are discovered by exact ID convention: `schedule.<area>_ventilation_recommendation`, `schedule.<area>_heating_schedule`, and `input_number.<area>_preheat_offset`.
- **Debug Snapshots & Inspection Script**:
  - In development mode (`SUPERVISOR_TOKEN` unset), `Home.init()` writes `data/areas.json`, `data/devices.json`, `data/entities.json`, and `data/states.json` on startup.
  - [`packages/haic/src/values.ts`](packages/haic/src/values.ts) is a standalone local inspection script reading `./data/states.json`.
- **Code & Documentation Divergences**:
  - [`documentation.typ`](documentation.typ) describes hysteresis cooldown (`|V| < 0.3`), whereas [`EdgeTrigger`](packages/has/src/classes/entities/edge-trigger.ts) / `trigger()` only implements duration debouncing and rising-edge gating.

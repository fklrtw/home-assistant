import type {DateTime} from 'luxon';
import {ComputedEntity, type ComputedEntityOptions} from '../classes/entities/computed.js';
import {ConfigEntity} from '../classes/entities/config-entity.js';
import {EdgeTrigger, type EdgeTriggerDefinition} from '../classes/entities/edge-trigger.js';
import {EffectEntity, type EffectEntityOptions, type EffectFunction} from '../classes/entities/effect-entity.js';
import {Entity, type EntityOptions, type ValueType} from '../classes/entity.js';
import {currentEntityContext} from './context.js';
import {type ConfigSignal, createFacade, type EffectRef, type Signal} from './facade.js';

/**
 * Required identity metadata for generic signal entity factories.
 */
export interface EntityIdentityOptions {
  /**
   * Unique entity identifier in the {@link Registry} (use `#` prefix for internal-only
   * entities and the registry's configured `virtualEntityPrefix` for virtual entities).
   */
  id: string;

  /**
   * Human-readable friendly name for Home Assistant and the dependency graph UI.
   */
  friendlyName: string;
}

/**
 * Derive a virtual entity `id` and `friendlyName` from the active registry's
 * {@link Registry.virtualEntityPrefix}, the ambient area, and a suffix,
 * allowing callers to override either field explicitly.
 *
 * - With area: `id = "<prefix><area.id>_<suffix>"`, `friendlyName = "<area.name> <suffix with spaces>"`
 * - Without area: `id = "<prefix><suffix>"`, `friendlyName = "<suffix with spaces>"`
 *
 * @param suffix - Snake-case suffix identifying the derived metric (e.g. `'dew_point_temperature'`).
 * @param overrides - Optional explicit `id` and/or `friendlyName` overrides.
 * @returns Resolved {@link EntityIdentityOptions}.
 */
export function presetIdentity(
  suffix: string,
  overrides: Partial<EntityIdentityOptions> = {},
): EntityIdentityOptions {
  const {area, registry} = currentEntityContext();
  const prefix = registry.virtualEntityPrefix;
  const humanReadableSuffix = suffix.replaceAll('_', ' ');

  return {
    id: overrides.id ?? (typeof area !== 'undefined' ? `${prefix}${area.id}_${suffix}` : `${prefix}${suffix}`),
    friendlyName: overrides.friendlyName ?? (
      typeof area !== 'undefined' ? `${area.name} ${humanReadableSuffix}` : humanReadableSuffix
    ),
  };
}

/**
 * Create a read-only Home Assistant-backed root {@link Signal} entity in the
 * active {@link EntityContext}.
 *
 * Values arrive through the registry/Home Assistant state updates (or in unit
 * tests via `entityOf(sensor).value = ...`).
 *
 * @param entityId - Home Assistant entity identifier.
 * @param options - Friendly name and entity configuration options (`area` is injected from context).
 * @returns Frozen read-only {@link Signal} facade.
 */
export function haEntity<VALUE_TYPE extends ValueType>(
  entityId: string,
  options: {friendlyName: string} & Omit<EntityOptions<VALUE_TYPE>, 'area'>,
): Signal<VALUE_TYPE> {
  const {registry, logger, area} = currentEntityContext();
  const {friendlyName, ...restOptions} = options;
  const entityOptions: EntityOptions<VALUE_TYPE> = {
    ...restOptions,
    ...(typeof area !== 'undefined' ? {area} : {}),
  };

  const entity = new Entity<VALUE_TYPE>(
    entityId,
    friendlyName,
    registry,
    logger,
    entityOptions,
  );

  return createFacade(entity);
}

/**
 * Create a writable internal configuration signal (`#config_*`) in the active
 * {@link EntityContext}.
 *
 * Configuration signals never expire (`isStale()` is always `false`) and
 * trigger forced downstream propagation whenever `.set()` or `.update()`
 * changes the stored value.
 *
 * @param initialValue - Initial configuration value.
 * @param options - Entity identity options (`options.id` must start with `#config_`).
 * @returns Frozen writable {@link ConfigSignal} facade.
 * @throws Error if `options.id` does not start with `#config_`.
 */
export function configSignal<VALUE_TYPE extends ValueType>(
  initialValue: VALUE_TYPE,
  options: EntityIdentityOptions,
): ConfigSignal<VALUE_TYPE> {
  if (!options.id.startsWith('#config_')) {
    throw new Error(`configSignal() requires an id starting with "#config_", received "${options.id}".`);
  }

  const {registry, logger, area} = currentEntityContext();
  const entity = new ConfigEntity<VALUE_TYPE>(
    options.id,
    options.friendlyName,
    initialValue,
    registry,
    logger,
    area,
  );

  return createFacade<
    VALUE_TYPE,
    ConfigEntity<VALUE_TYPE>,
    {
      set(nextValue: VALUE_TYPE): boolean;
      update(updater: (currentValue: VALUE_TYPE) => VALUE_TYPE): boolean;
    }
  >(entity, {
    set(nextValue: VALUE_TYPE): boolean {
      return entity.setConfigValue(nextValue);
    },
    update(updater: (currentValue: VALUE_TYPE) => VALUE_TYPE): boolean {
      return entity.setConfigValue(updater(entity.untrackedValue as VALUE_TYPE));
    },
  }) as ConfigSignal<VALUE_TYPE>;
}

/**
 * Create a derived {@link Signal} backed by a {@link ComputedEntity} in the
 * active {@link EntityContext}.
 *
 * Upstream signals read via call syntax inside `computation` are recorded
 * automatically as dependencies by the {@link Registry}.
 *
 * @param computation - Pure computation returning the derived value or `null`.
 * @param options - Entity identity and computed entity options (`area` is injected from context).
 * @returns Frozen read-only {@link Signal} facade over the {@link ComputedEntity}.
 */
export function computed<VALUE_TYPE extends ValueType>(
  computation: () => VALUE_TYPE | null,
  options: EntityIdentityOptions & Omit<ComputedEntityOptions<VALUE_TYPE>, 'area'>,
): Signal<VALUE_TYPE, ComputedEntity<VALUE_TYPE>> {
  const {registry, logger, area} = currentEntityContext();
  const {id, friendlyName, ...restOptions} = options;
  const computedOptions: ComputedEntityOptions<VALUE_TYPE> = {
    ...restOptions,
    ...(typeof area !== 'undefined' ? {area} : {}),
  };

  const entity = new ComputedEntity<VALUE_TYPE>(
    id,
    friendlyName,
    registry,
    computation,
    computedOptions,
    logger,
  );

  return createFacade(entity);
}

/**
 * Create an Angular-style reactive side {@link effect} in the active {@link EntityContext}.
 *
 * All upstream signal reads inside `effectFunction` are tracked automatically.
 * Registered `onCleanup` callbacks run untracked before each re-run and on `destroy()`.
 * The underlying entity stores the {@link DateTime} of the last execution.
 *
 * @param effectFunction - Tracked side-effect callback accepting `onCleanup`.
 * @param options - Identity, optional `minimumLatency` (default 30s), and optional `onDestroy` callback.
 * @returns Frozen {@link EffectRef} handle exposing `destroy()`.
 */
export function effect(
  effectFunction: EffectFunction,
  options: EntityIdentityOptions & Omit<EffectEntityOptions, 'area'>,
): EffectRef<DateTime> {
  const {registry, logger, area} = currentEntityContext();
  const {id, friendlyName, ...restOptions} = options;
  const effectOptions = {
    ...restOptions,
    ...(typeof area !== 'undefined' ? {area} : {}),
  };

  const entity = new EffectEntity(
    id,
    friendlyName,
    registry,
    effectFunction,
    effectOptions,
    logger,
  );

  return createFacade(entity, {
    destroy(): void {
      entity.destroy();
    },
  });
}

/**
 * Create an edge-triggered reactive {@link trigger} in the active {@link EntityContext}.
 *
 * `definition.when()` is tracked; `definition.then()` executes untracked only on
 * `false`/`null` → `true` rising edges (optionally debounced by `definition.debounceTime`).
 * The underlying entity stores the current `boolean` condition.
 *
 * @param definition - Tracked predicate, untracked action, and optional debounce duration.
 * @param options - Identity and optional `minimumLatency` (default 30s).
 * @returns Frozen {@link EffectRef} handle exposing `destroy()`.
 */
export function trigger(
  definition: EdgeTriggerDefinition,
  options: EntityIdentityOptions & Omit<ComputedEntityOptions<boolean>, 'area'>,
): EffectRef<boolean> {
  const {registry, logger, area} = currentEntityContext();
  const {id, friendlyName, ...restOptions} = options;
  const triggerOptions = {
    ...restOptions,
    ...(typeof area !== 'undefined' ? {area} : {}),
  };

  const entity = new EdgeTrigger(
    id,
    friendlyName,
    registry,
    definition,
    triggerOptions,
    logger,
  );

  return createFacade(entity, {
    destroy(): void {
      entity.destroy();
    },
  });
}

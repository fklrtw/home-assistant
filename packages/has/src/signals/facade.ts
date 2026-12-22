import type {ComputedEntity} from '../classes/entities/computed.js';
import type {ConfigEntity} from '../classes/entities/config-entity.js';
import type {
  DeviceClass,
  Entity,
  EntityArea,
  EntityState,
  HassDomain,
  StateClass,
  UnitOfMeasurement,
  ValueType,
} from '../classes/entity.js';

/**
 * Hidden unique symbol linking a callable signal facade to its underlying
 * engine {@link Entity}. Intentionally **not** re-exported from `src/signals/index.ts`;
 * external callers should use {@link entityOf}.
 */
export const ENTITY_SYMBOL: unique symbol = Symbol('@fklrtw/has.entity');

/**
 * Read-only callable facade wrapping an engine {@link Entity}.
 *
 * Calling the facade performs a tracked read (`entity.value`), recording an
 * upstream dependency when invoked inside a `computed()` or `effect()`.
 * Metadata properties (`id`, `friendlyName`, `area`, `deviceClass`,
 * `unitOfMeasurement`, `state`) are exposed as live getters delegating to the
 * underlying entity.
 */
export interface Signal<
  VALUE_TYPE extends ValueType,
  ENTITY_TYPE extends Entity<VALUE_TYPE> = Entity<VALUE_TYPE>,
> {
  /**
   * Perform a tracked read of the entity's current value (or `null` when stale/uninitialized).
   */
  (): VALUE_TYPE | null;

  /**
   * Internal symbol reference to the wrapped engine entity.
   */
  readonly [ENTITY_SYMBOL]: ENTITY_TYPE;

  /**
   * Unique identifier of the underlying entity.
   */
  readonly id: string;

  /**
   * Human-readable friendly name of the underlying entity.
   *
   * Uses `friendlyName` instead of `name` because `Function.prototype.name` is non-writable.
   */
  readonly friendlyName: string;

  /**
   * Optional owning area of the underlying entity.
   */
  readonly area: EntityArea | undefined;

  /**
   * Home Assistant device class of the underlying entity.
   */
  readonly deviceClass: DeviceClass;

  /**
   * Home Assistant domain under which the underlying entity is published.
   */
  readonly hassDomain: HassDomain;

  /**
   * Home Assistant state class of the underlying entity.
   */
  readonly stateClass: StateClass;

  /**
   * Resolved Material Design icon identifier of the underlying entity.
   */
  readonly icon: string | null;

  /**
   * Resolved custom state attributes of the underlying entity.
   */
  readonly customAttributes: Record<string, unknown>;

  /**
   * Unit of measurement of the underlying entity.
   */
  readonly unitOfMeasurement: UnitOfMeasurement;

  /**
   * Read-only mirror of the underlying entity's Home Assistant state and attributes.
   */
  readonly state: EntityState<ENTITY_TYPE['state']['attributes']>;

  /**
   * Determine whether the underlying entity is currently considered stale.
   */
  isStale(): boolean;
}

/**
 * Writable signal facade backed by a {@link ConfigEntity}.
 *
 * Configuration signals never expire (`isStale()` is always `false`), so reading
 * returns `VALUE_TYPE` directly rather than `VALUE_TYPE | null`.
 */
export interface ConfigSignal<VALUE_TYPE extends ValueType> extends Signal<VALUE_TYPE, ConfigEntity<VALUE_TYPE>> {
  /**
   * Perform a tracked read of the current configuration value.
   */
  (): VALUE_TYPE;

  /**
   * Update the configuration value if it differs from the currently stored value.
   *
   * @param nextValue - New configuration value.
   * @returns `true` if the value changed and forced propagation was triggered; `false` otherwise.
   */
  set(nextValue: VALUE_TYPE): boolean;

  /**
   * Compute and apply a new configuration value from the current value.
   *
   * @param updater - Pure function mapping the current value to the next value.
   * @returns `true` if the value changed and forced propagation was triggered; `false` otherwise.
   */
  update(updater: (currentValue: VALUE_TYPE) => VALUE_TYPE): boolean;
}

/**
 * Handle returned by `effect()` and `trigger()`.
 *
 * Exposes the side-effect entity's readable signal facade plus an idempotent
 * {@link destroy} method to clear timers and run pending cleanups.
 */
export interface EffectRef<
  VALUE_TYPE extends ValueType,
  ENTITY_TYPE extends Entity<VALUE_TYPE> = ComputedEntity<VALUE_TYPE>,
> extends Signal<VALUE_TYPE, ENTITY_TYPE> {
  /**
   * Tear down the effect or trigger, running pending cleanups and clearing timers.
   * Implementations are idempotent.
   */
  destroy(): void;
}

/**
 * Unwrap the underlying engine {@link Entity} backing a {@link Signal} facade.
 *
 * Intended for registry/home wiring, inspection endpoints, and unit tests
 * that need to mutate Home Assistant sensor values directly (`entityOf(sensor).value = 21`).
 *
 * @param signal - Callable signal facade.
 * @returns The wrapped engine entity instance.
 */
export function entityOf<VALUE_TYPE extends ValueType, ENTITY_TYPE extends Entity<VALUE_TYPE>>(
  signal: Signal<VALUE_TYPE, ENTITY_TYPE>,
): ENTITY_TYPE {
  return signal[ENTITY_SYMBOL];
}

/**
 * Type guard checking whether an unknown value is a callable {@link Signal} facade.
 *
 * @param candidate - Value to inspect.
 * @returns `true` if `candidate` is a signal facade carrying {@link ENTITY_SYMBOL}.
 */
export function isSignal(candidate: unknown): candidate is Signal<ValueType> {
  return typeof candidate === 'function' && ENTITY_SYMBOL in candidate;
}

/**
 * Build a frozen callable {@link Signal} facade over an engine {@link Entity}.
 *
 * Never assigns to `Function.prototype.name` or `length`. Attaches live getters
 * for entity metadata, a readable `util.inspect` formatter, a `toJSON()` hook
 * that delegates back to the underlying entity (preserving cycle detection in
 * `createSafeReplacer`), and any optional domain extension methods.
 *
 * @param entity - Engine entity instance to wrap.
 * @param extensions - Optional domain-specific properties or methods to attach to the facade.
 * @returns Frozen callable signal facade.
 */
export function createFacade<
  VALUE_TYPE extends ValueType,
  ENTITY_TYPE extends Entity<VALUE_TYPE>,
  EXTENSIONS extends Record<string, unknown> = Record<never, never>,
>(
  entity: ENTITY_TYPE,
  extensions?: EXTENSIONS,
): Signal<VALUE_TYPE, ENTITY_TYPE> & EXTENSIONS {
  const facade = () => entity.value;

  Object.defineProperties(facade, {
    [ENTITY_SYMBOL]: {
      value: entity,
      enumerable: false,
      configurable: false,
      writable: false,
    },
    id: {
      get: () => entity.id,
      enumerable: true,
      configurable: false,
    },
    friendlyName: {
      get: () => entity.friendlyName,
      enumerable: true,
      configurable: false,
    },
    area: {
      get: () => entity.area,
      enumerable: true,
      configurable: false,
    },
    deviceClass: {
      get: () => entity.deviceClass,
      enumerable: true,
      configurable: false,
    },
    hassDomain: {
      get: () => entity.hassDomain,
      enumerable: true,
      configurable: false,
    },
    stateClass: {
      get: () => entity.stateClass,
      enumerable: true,
      configurable: false,
    },
    icon: {
      get: () => entity.icon,
      enumerable: true,
      configurable: false,
    },
    customAttributes: {
      get: () => entity.customAttributes,
      enumerable: true,
      configurable: false,
    },
    unitOfMeasurement: {
      get: () => entity.unitOfMeasurement,
      enumerable: true,
      configurable: false,
    },
    state: {
      get: () => entity.state,
      enumerable: true,
      configurable: false,
    },
    isStale: {
      value: () => entity.isStale(),
      enumerable: true,
      configurable: false,
      writable: false,
    },
    [Symbol.for('nodejs.util.inspect.custom')]: {
      value: () => `Signal<${entity.id}: ${String(entity.untrackedValue)}>`,
      enumerable: false,
      configurable: false,
      writable: false,
    },
    toJSON: {
      value: () => entity,
      enumerable: false,
      configurable: false,
      writable: false,
    },
  });

  if (typeof extensions !== 'undefined') {
    Object.defineProperties(facade, Object.getOwnPropertyDescriptors(extensions));
  }

  return Object.freeze(facade) as unknown as Signal<VALUE_TYPE, ENTITY_TYPE> & EXTENSIONS;
}

import {DateTime, Duration, type DurationLike} from 'luxon';
import type {Logger} from 'pino';
import type {HassState} from '../hass-types.js';
import {snakeCaseToCamelCase, snakify} from '../util.js';
import type {ValueCoercion} from './entities/coercions/types.js';
import type {Registry} from './registry.js';
import {runUntracked} from './tracking-scope.js';

/**
 * Minimal structural area metadata required by {@link Entity}, {@link Registry},
 * and the signal layer. Application-level area classes satisfy this interface
 * structurally without introducing a dependency cycle.
 */
export interface EntityArea {
  /**
   * Unique Home Assistant area identifier.
   */
  readonly id: string;

  /**
   * Human-readable area name.
   */
  readonly name: string;
}

/**
 * Home Assistant domain under which outbound virtual entities are published.
 */
export type HassDomain = 'sensor' | 'binary_sensor';

/**
 * Home Assistant Recorder state class enabling line graphs and long-term statistics.
 */
export type StateClass =
  null
  | 'measurement'
  | 'total'
  | 'total_increasing';

/**
 * Dynamic resolver returning a Material Design icon identifier (e.g. `'mdi:water'`)
 * for the entity's current value, executed inside an untracked scope.
 */
export type IconResolver<VALUE_TYPE extends ValueType> = (value: VALUE_TYPE | null) => string | null;

/**
 * Dynamic resolver returning additional state attributes to include in outbound
 * Home Assistant state payloads, executed inside an untracked scope.
 */
export type AttributesResolver<VALUE_TYPE extends ValueType> = (value: VALUE_TYPE | null) => Record<string, unknown>;

/**
 * Device class of entity/sensor
 */
export type DeviceClass =
  null
  | 'absolute_humidity'
  | 'aqi'
  | 'carbon_dioxide'
  | 'humidity'
  | 'temperature'
  | 'thermostat'
  | 'timestamp'
  | 'window';

/**
 * Value type of entity/sensor
 */
export type ValueType =
  boolean
  | DateTime
  | null
  | number
  | string;

/**
 * Unit of measurement of entity/sensor
 */
export type UnitOfMeasurement =
  null
  | '°C'
  | 'g/m³'
  | 'ppm'
  | '%';

/**
 * Base attribute type
 */
export interface BaseAttributeType {
  /**
   * Index signature for additional attributes
   */
  [key: string]: unknown;

  /**
   * Device class of entity/sensor
   */
  deviceClass: DeviceClass;

  /**
   * Material Design icon identifier of entity/sensor (e.g. `'mdi:water'`).
   */
  icon?: string | null | undefined;

  /**
   * Home Assistant state class of entity/sensor (e.g. `'measurement'`).
   */
  stateClass?: StateClass | undefined;

  /**
   * Unit of measurement of entity/sensor
   */
  unitOfMeasurement: UnitOfMeasurement;
}

/**
 * Entity options
 */
export interface EntityOptions<VALUE_TYPE extends ValueType, ATTRIBUTE_TYPE extends BaseAttributeType = BaseAttributeType> {
  /**
   * Area that the entity belongs to
   */
  area?: EntityArea | undefined;

  /**
   * Additional static attributes or a dynamic resolver evaluated untracked when serializing state.
   */
  attributes?: Record<string, unknown> | AttributesResolver<VALUE_TYPE> | undefined;

  /**
   * Device class of the entity
   */
  deviceClass?: DeviceClass;

  /**
   * Home Assistant domain used when pushing this entity's state (`'sensor'` or `'binary_sensor'`).
   * Defaults to `'sensor'`.
   */
  hassDomain?: HassDomain | undefined;

  /**
   * Static Material Design icon identifier (e.g. `'mdi:water'`) or dynamic resolver evaluated untracked.
   */
  icon?: string | null | IconResolver<VALUE_TYPE> | undefined;

  /**
   * Home Assistant state class for numeric sensors (e.g. `'measurement'`).
   */
  stateClass?: StateClass | undefined;

  /**
   * Coercion for the entity value
   *
   * This lambda is applied to every value set.
   */
  coercion?: ValueCoercion<VALUE_TYPE>;

  /**
   * Duration after which a value should be considered stale, or `null` to disable
   * wall-clock expiration once the entity has received an initial update (intended
   * for static Home Assistant helpers such as `input_number`).
   */
  stalenessThreshold?: DurationLike | null;

  /**
   * Unit of measurement of the entity
   */
  unitOfMeasurement?: UnitOfMeasurement;
}

/**
 * Entity state
 */
export interface EntityState<ATTRIBUTE_TYPE extends BaseAttributeType> {
  /**
   * Attributes of entity
   */
  attributes: ATTRIBUTE_TYPE;

  /**
   * Raw state of entity
   */
  state: null | string;

  /**
   * Timestamp, when the entity was last changed
   */
  lastChanged?: string;

  /**
   * Timestamp, when the entity was last reported
   */
  lastReported?: string;

  /**
   * Timestamp, when the entity was last updated
   */
  lastUpdated?: string;
}

/**
 * An entity
 */
export class Entity<VALUE_TYPE extends ValueType = ValueType, ATTRIBUTE_TYPE extends BaseAttributeType = BaseAttributeType> {
  /**
   * Actual value of entity
   */
  #value: null | VALUE_TYPE = null;

  /**
   * Static or dynamic custom attributes emitted in outbound Home Assistant state payloads.
   */
  #attributesOption: Record<string, unknown> | AttributesResolver<never> | null = null;

  /**
   * Home Assistant domain used when publishing outbound state (`'sensor'` or `'binary_sensor'`).
   */
  #hassDomain: HassDomain = 'sensor';

  /**
   * Static or dynamic Material Design icon identifier for outbound Home Assistant state payloads.
   */
  #iconOption: string | null | IconResolver<never> = null;

  /**
   * Lambda to coerce set values with
   */
  #coercion: null | ValueCoercion<VALUE_TYPE> = null;

  /**
   * Timestamp, when the entity was last updated internally
   *
   * This is different from the lastUpdated property in the state of the entity,
   * which mirrors when it was last updated in Home Assistant.
   */
  #lastUpdate: DateTime | null = null;

  /**
   * Actual state of entity
   */
  #state: EntityState<ATTRIBUTE_TYPE> = {
    attributes: {} as ATTRIBUTE_TYPE,
    state: null,
  };

  /**
   * Staleness threshold of entity, or `null` when wall-clock expiration is disabled.
   *
   * Defaults to 12 hours.
   */
  #stalenessThreshold: Duration | null = Duration.fromObject({hours: 12});

  /**
   * Optional area of entity
   */
  area?: EntityArea;

  /**
   * Logger instance of entity
   */
  logger: Logger;

  /**
   * Create an entity
   *
   * Use an id that starts with '#' for internal entities, that are not automatically synced to Home Assistant.
   *
   * @param id Id of entity
   * @param friendlyName Human-readable friendly name of entity
   * @param registry Registry for dependency tracking and so on
   * @param parentLogger Parent logger to instantiate logger with
   * @param options Entity options
   */
  constructor(
    public id: string,
    public friendlyName: string,
    public registry: Registry,
    parentLogger: Logger,
    options: EntityOptions<VALUE_TYPE, ATTRIBUTE_TYPE> = {},
  ) {
    this.logger = parentLogger.child({name: 'entity'});

    if (typeof options.coercion !== 'undefined') {
      // check if coercion exists
      // => set it

      // CAUTION: set coercion first, to ensure that this is applied to the initial state
      this.#coercion = options.coercion;

      this.logger.debug(`Set coercion function for entity ${this.id}.`);
    }

    const state = registry.getInitialState(id);

    if (typeof state !== 'undefined' && state !== null) {
      this.state = state;
    }

    if (typeof options.area !== 'undefined') {
      this.area = options.area;
    }

    if (typeof options.deviceClass !== 'undefined') {
      this.#state.attributes.deviceClass = options.deviceClass;
    }

    if (typeof options.unitOfMeasurement !== 'undefined') {
      this.#state.attributes.unitOfMeasurement = options.unitOfMeasurement;
    }

    if (typeof options.hassDomain !== 'undefined') {
      this.#hassDomain = options.hassDomain;
    }

    if (typeof options.stateClass !== 'undefined') {
      this.#state.attributes.stateClass = options.stateClass;
    }

    if (typeof options.icon !== 'undefined') {
      if (typeof options.icon === 'function') {
        const iconResolver = options.icon;
        this.#iconOption = ((value: never) => iconResolver(value)) as IconResolver<never>;
      } else {
        this.#iconOption = options.icon;
        this.#state.attributes.icon = options.icon;
      }
    }

    if (typeof options.attributes !== 'undefined') {
      if (typeof options.attributes === 'function') {
        const attributesResolver = options.attributes;
        this.#attributesOption = ((value: never) => attributesResolver(value)) as AttributesResolver<never>;
      } else {
        this.#attributesOption = options.attributes;
      }
    }

    if (options.stalenessThreshold === null) {
      this.#stalenessThreshold = null;
    } else if (typeof options.stalenessThreshold !== 'undefined') {
      this.#stalenessThreshold = Duration.fromDurationLike(options.stalenessThreshold);
    }

    // add entity to registry
    registry.addEntity(this);
  }

  /**
   * Apply value coercion of entity to a value
   * @param value Value to coerce
   */
  coerce(value: null | VALUE_TYPE) {
    if (this.#coercion !== null) {
      return this.#coercion(value);
    }

    return value;
  }

  /**
   * Get device class of entity
   */
  get deviceClass(): DeviceClass {
    return this.state.attributes.deviceClass ?? null;
  }

  /**
   * Home Assistant domain under which this entity is published (`'sensor'` or `'binary_sensor'`).
   */
  get hassDomain(): HassDomain {
    return this.#hassDomain;
  }

  /**
   * Home Assistant state class of entity (e.g. `'measurement'`).
   */
  get stateClass(): StateClass {
    return this.state.attributes.stateClass ?? null;
  }

  /**
   * Resolved Material Design icon identifier of entity.
   *
   * Dynamic icon resolvers are always executed inside an untracked scope so reading
   * metadata during state serialization or inspection never records spurious dependencies.
   */
  get icon(): string | null {
    if (typeof this.#iconOption === 'function') {
      return runUntracked(() => (this.#iconOption as IconResolver<VALUE_TYPE>)(this.#value));
    }

    return this.#iconOption ?? this.state.attributes.icon ?? null;
  }

  /**
   * Resolved custom state attributes of entity.
   *
   * Dynamic attribute resolvers are always executed inside an untracked scope so reading
   * metadata during state serialization or inspection never records spurious dependencies.
   */
  get customAttributes(): Record<string, unknown> {
    if (typeof this.#attributesOption === 'function') {
      return runUntracked(() => (this.#attributesOption as AttributesResolver<VALUE_TYPE>)(this.#value));
    }

    if (this.#attributesOption !== null) {
      return {...this.#attributesOption};
    }

    return {};
  }

  /**
   * Compute a stable serialized signature of this entity's outbound dynamic metadata
   * (`icon` and `customAttributes`) so {@link ComputedEntity.update} can detect
   * metadata-only changes even when the primary entity value is unchanged.
   */
  getOutboundMetadataSignature(): string {
    return JSON.stringify({
      icon: this.icon,
      attributes: this.customAttributes,
    });
  }

  /**
   * Whether this entity has ever recorded an internal update timestamp.
   */
  protected get hasLastUpdate(): boolean {
    return this.#lastUpdate !== null;
  }

  /**
   * Raw stored value of the entity without applying staleness checks or recording a dependency.
   */
  protected get rawValue(): null | VALUE_TYPE {
    return this.#value;
  }

  /**
   * Optional lifecycle hook invoked by {@link Registry} after applying a Home Assistant
   * `state_changed` event to this entity. Used by specialized subclasses to
   * record domain transitions without coupling {@link Registry} to concrete app classes.
   *
   * @param newState - Newly received Home Assistant state object.
   */
  onStateChange?(newState: HassState): void;

  /**
   * Update the internal `#lastUpdate` timestamp without notifying the registry.
   *
   * Used by {@link ComputedEntity.update} when a recomputation succeeds with an
   * unchanged value so `#lastUpdate` reflects the latest evaluation time.
   *
   * @param timestamp - Timestamp to record (defaults to `DateTime.now()`).
   */
  protected markLastUpdate(timestamp: DateTime = DateTime.now()): void {
    this.#lastUpdate = timestamp;
  }

  /**
   * Record that Home Assistant reported a heartbeat (`last_reported` / `last_updated`)
   * for this entity, refreshing `#lastUpdate` without triggering redundant downstream
   * updates unless the entity was previously stale and the new timestamp brings it back
   * within its staleness threshold.
   *
   * @param lastReportedTimestamp - Optional ISO-8601 `last_reported` timestamp from Home Assistant.
   * @param reportedAt - Optional parsed {@link DateTime} to record as `#lastUpdate` (defaults to `DateTime.now()`).
   */
  markReported(lastReportedTimestamp?: string, reportedAt?: DateTime): void {
    const effectiveTimestamp = reportedAt?.isValid ? reportedAt : DateTime.now();
    const wasStale = this.isStale();

    if (typeof lastReportedTimestamp === 'string') {
      this.#state.lastReported = lastReportedTimestamp;
    }

    this.#lastUpdate = effectiveTimestamp;

    this.logger.debug(`Marked entity ${this.id} as reported at ${effectiveTimestamp.toISO()} (wasStale=${wasStale}).`);

    if (wasStale && !this.isStale()) {
      this.registry.updatedEntity(this);
    }
  }

  /**
   * Get timestamp of last update
   */
  getLastUpdateTimestamp(): DateTime {
    if (this.#lastUpdate) {
      return this.#lastUpdate;
    }

    if (typeof this.#state.lastUpdated === 'string') {
      return DateTime.fromISO(this.#state.lastUpdated);
    }

    return DateTime.fromSeconds(0);
  }

  /**
   * Determine whether this entity's stored value is stale.
   *
   * Returns `true` if no value has ever been recorded. When `#stalenessThreshold` is `null`,
   * wall-clock expiration is disabled and the entity remains fresh indefinitely once initialized.
   */
  isStale() {
    if (this.#lastUpdate === null) {
      return true;
    }

    if (this.#stalenessThreshold === null) {
      return false;
    }

    const stalenessCutoff = DateTime.now().minus(this.#stalenessThreshold);

    return this.#lastUpdate < stalenessCutoff;
  }

  /**
   * Get state of entity
   */
  get state(): EntityState<ATTRIBUTE_TYPE> {
    return this.#state;
  }

  /**
   * Set state of entity
   * @param hassState Home Assistant state to set
   */
  set state(hassState: HassState) {
    for (const hassStateKey in hassState) {
      const hassStateValue = hassState[hassStateKey as keyof HassState];
      const stateKey = snakeCaseToCamelCase(hassStateKey) as keyof EntityState<ATTRIBUTE_TYPE>;

      if (typeof hassStateValue === 'object') {
        if (typeof this.state[stateKey] !== 'object') {
          // @ts-expect-error
          this.#state[stateKey] = {};
        }

        for (const nestedKey in hassStateValue) {
          // @ts-expect-error
          this.#state[stateKey][snakeCaseToCamelCase(nestedKey)] = hassState[hassStateKey][nestedKey];
        }

        continue;
      }

      // @ts-expect-error
      this.#state[stateKey] = hassStateValue;
    }

    this.value = hassState.state;

    this.logger.debug(`Setting state for entity ${this.id} -> ${this.state.state}.`);
  }

  /**
   * Convert entity to a Hass state, to be sent via the API
   */
  toHassState(): HassState {
    const serializedState =
      this.#hassDomain === 'binary_sensor' && typeof this.#value === 'boolean'
        ? (this.#value ? 'on' : 'off')
        : (this.#value?.toString() ?? null);

    const outgoingAttributes: Record<string, unknown> = {
      ...snakify(this.state.attributes),
    };

    const resolvedCustomAttributes = snakify(this.customAttributes);
    for (const attributeKey of Object.keys(resolvedCustomAttributes)) {
      const attributeValue = resolvedCustomAttributes[attributeKey];
      if (typeof attributeValue !== 'undefined') {
        outgoingAttributes[attributeKey] = attributeValue;
      }
    }

    outgoingAttributes['friendly_name'] = this.friendlyName;

    if (typeof this.area !== 'undefined') {
      if (typeof outgoingAttributes['area_id'] === 'undefined') {
        outgoingAttributes['area_id'] = this.area.id;
      }
      if (typeof outgoingAttributes['area_name'] === 'undefined') {
        outgoingAttributes['area_name'] = this.area.name;
      }
    }

    const resolvedDeviceClass = this.deviceClass;
    if (resolvedDeviceClass !== null && typeof resolvedDeviceClass !== 'undefined') {
      outgoingAttributes['device_class'] = resolvedDeviceClass;
    } else {
      delete outgoingAttributes['device_class'];
    }

    const resolvedUnitOfMeasurement = this.unitOfMeasurement;
    if (resolvedUnitOfMeasurement !== null && typeof resolvedUnitOfMeasurement !== 'undefined') {
      outgoingAttributes['unit_of_measurement'] = resolvedUnitOfMeasurement;
    } else {
      delete outgoingAttributes['unit_of_measurement'];
    }

    const resolvedStateClass = this.stateClass;
    if (resolvedStateClass !== null && typeof resolvedStateClass !== 'undefined') {
      outgoingAttributes['state_class'] = resolvedStateClass;
    } else {
      delete outgoingAttributes['state_class'];
    }

    const resolvedIcon = this.icon;
    if (resolvedIcon !== null && typeof resolvedIcon !== 'undefined') {
      outgoingAttributes['icon'] = resolvedIcon;
    } else {
      delete outgoingAttributes['icon'];
    }

    return {
      entity_id: this.id,
      state: serializedState,
      attributes: outgoingAttributes as HassState['attributes'],
    };
  }

  /**
   * Get unit of measurement of entity
   */
  get unitOfMeasurement(): UnitOfMeasurement {
    return this.state.attributes.unitOfMeasurement ?? null;
  }

  /**
   * Get the current value of the entity (enforcing the staleness threshold) without
   * recording a dependency on the registry's dependency recording stack.
   *
   * Intended for internal self-checks (such as comparing a newly computed value against
   * the previously stored value in {@link ComputedEntity.update}) and read-only inspection
   * endpoints where reading an entity's value must not register a dependency on any active
   * outer recording.
   */
  get untrackedValue(): null | VALUE_TYPE {
    if (this.isStale()) {
      const stalenessDescription = this.#stalenessThreshold === null
        ? 'uninitialized'
        : `its last update was more than ${this.#stalenessThreshold.toString()} ago`;
      this.logger.debug(`Value of ${this.id} is considered stale as ${stalenessDescription}.`);

      return null;
    }

    return this.#value;
  }

  /**
   * Get value of entity
   */
  get value(): null | VALUE_TYPE {
    this.registry.recordDependency(this.id);

    return this.untrackedValue;
  }

  /**
   * Update the internal stored value with optional coercion and registry notification control.
   *
   * Subclasses such as {@link ConfigEntity} use this helper to initialize values without
   * triggering downstream updates at construction time and to force immediate propagation
   * when configuration values change.
   *
   * @param value - New value to store.
   * @param options - Optional flags controlling notification and forced propagation.
   */
  protected setValueInternal(
    value: null | number | string | VALUE_TYPE,
    options: {
      notify?: boolean;
      force?: boolean;
    } = {},
  ) {
    const shouldNotify = options.notify ?? true;
    const forcePropagation = options.force ?? false;

    if (this.#coercion !== null) {
      const coercedValue = this.#coercion(value);

      this.logger.debug(`Coerced value for entity ${this.id} from ${value} to ${coercedValue}:${typeof coercedValue}.`);

      value = coercedValue;
    }

    this.#value = value as VALUE_TYPE;

    this.logger.debug(`Set value for entity ${this.id} -> ${value}`);

    this.#lastUpdate = DateTime.now();

    if (shouldNotify) {
      this.registry.updatedEntity(this, {force: forcePropagation});
    }
  }

  /**
   * Set value of entity
   * @param value Value of entity to set
   */
  set value(value: null | number | string | VALUE_TYPE) {
    this.setValueInternal(value, {notify: true, force: false});
  }
}


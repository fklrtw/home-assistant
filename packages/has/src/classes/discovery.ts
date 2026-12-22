import type {HassArea, HassDevice, HassEntity, HassState} from '../hass-types.js';

/**
 * Raw startup snapshot fetched from Home Assistant's registries and states endpoint.
 */
export interface HassSnapshot {
  /**
   * All Home Assistant areas from `config/area_registry/list`.
   */
  readonly areas: readonly HassArea[];

  /**
   * All Home Assistant devices from `config/device_registry/list`.
   */
  readonly devices: readonly HassDevice[];

  /**
   * All Home Assistant entities from `config/entity_registry/list`.
   */
  readonly entities: readonly HassEntity[];

  /**
   * Current Home Assistant states from `GET /api/states`.
   */
  readonly states: readonly HassState[];
}

/**
 * Denormalized startup representation of a Home Assistant entity stitched together
 * from `entity_registry`, `device_registry`, and `states` using Home Assistant's
 * native inheritance rules.
 */
export interface DiscoveredEntity {
  /**
   * Unique Home Assistant entity identifier (e.g. `sensor.living_room_temperature`).
   */
  readonly entityId: string;

  /**
   * Entity domain prefix before the first `.` (e.g. `'sensor'`, `'climate'`, `'light'`).
   */
  readonly domain: string;

  /**
   * Effective area identifier using Home Assistant precedence:
   * `entity.area_id ?? device.area_id ?? null`.
   */
  readonly areaId: string | null;

  /**
   * Device class reported on the entity's initial state attributes, or `null` when absent.
   */
  readonly deviceClass: string | null;

  /**
   * Resolved human-readable name preferring explicit entity overrides, then state
   * `friendly_name`, original entity name, device name, and finally `entityId`.
   */
  readonly friendlyName: string;

  /**
   * Integration platform owning the entity (e.g. `'mqtt'`, `'versatile_thermostat'`), or `null`.
   */
  readonly platform: string | null;

  /**
   * Deduplicated union of labels assigned to the entity and its parent device.
   */
  readonly labels: readonly string[];

  /**
   * Whether the entity itself or its parent device is disabled in Home Assistant.
   */
  readonly isDisabled: boolean;

  /**
   * Whether the entity is marked hidden in the entity registry.
   */
  readonly isHidden: boolean;

  /**
   * Raw entity registry record, or `null` for state-only entities (e.g. `sun.sun` or YAML sensors).
   */
  readonly entity: HassEntity | null;

  /**
   * Raw device registry record when linked to a device, or `null` otherwise.
   */
  readonly device: HassDevice | null;

  /**
   * Initial Home Assistant state snapshot when present, or `null` otherwise.
   */
  readonly state: HassState | null;
}

/**
 * Grouped view of a Home Assistant device together with all discovered entities
 * attached to that device within the index scope (`Home` or `Area`).
 */
export interface DiscoveredDevice {
  /**
   * Raw Home Assistant device registry record.
   */
  readonly device: HassDevice;

  /**
   * Area identifier assigned to the device, or `null`.
   */
  readonly areaId: string | null;

  /**
   * Whether the device itself is disabled in Home Assistant.
   */
  readonly isDisabled: boolean;

  /**
   * Discovered entities linked to this device within the current index scope.
   */
  readonly entities: readonly DiscoveredEntity[];
}

/**
 * Declarative selector used to query {@link EntityIndex} during startup discovery.
 *
 * Indexed fields (`entityId` string, `domain`, `deviceClass`, `platform`, `deviceId`,
 * `label`, `device.manufacturer`, and `device.model`) are resolved using inverted index
 * buckets by intersecting from the smallest candidate list.
 */
export interface EntityQuery {
  /**
   * Exact entity ID ($O(1)$ lookup) or regular expression filter.
   */
  readonly entityId?: string | RegExp | undefined;

  /**
   * One or more entity domains (e.g. `'light'` or `['sensor', 'binary_sensor']`).
   */
  readonly domain?: string | readonly string[] | undefined;

  /**
   * One or more state `device_class` values (e.g. `'window'`, `'carbon_dioxide'`).
   */
  readonly deviceClass?: string | readonly string[] | undefined;

  /**
   * One or more integration platform identifiers (e.g. `'versatile_thermostat'`).
   */
  readonly platform?: string | readonly string[] | undefined;

  /**
   * Exact Home Assistant device ID.
   */
  readonly deviceId?: string | undefined;

  /**
   * One or more labels (matches if the entity has at least one of the specified labels).
   */
  readonly label?: string | readonly string[] | undefined;

  /**
   * Optional device metadata constraints.
   */
  readonly device?: {
    /**
     * Exact device manufacturer string.
     */
    readonly manufacturer?: string | undefined;

    /**
     * Exact device model string.
     */
    readonly model?: string | undefined;
  } | undefined;

  /**
   * When `true`, disabled entities are included in results. Defaults to `false`.
   */
  readonly includeDisabled?: boolean | undefined;

  /**
   * Optional custom predicate evaluated after indexed candidate narrowing.
   */
  readonly where?: ((entry: DiscoveredEntity) => boolean) | undefined;
}

/**
 * Scoped discovery view passed into `HomeFeature.setupHome()`.
 * Released immediately after `Home.init()` finishes so startup snapshots can be garbage collected.
 */
export interface HomeDiscovery {
  /**
   * Underlying inverted index covering all stitched entities in this scope.
   */
  readonly index: EntityIndex;

  /**
   * Devices with at least one discovered entity in this scope.
   */
  readonly devices: readonly DiscoveredDevice[];

  /**
   * Look up a single entity by exact ID in $O(1)$ time (ignoring disabled filtering).
   */
  getById(entityId: string): DiscoveredEntity | undefined;

  /**
   * Query entities matching `matcher` using inverted indexes.
   */
  query(matcher?: EntityQuery): DiscoveredEntity[];

  /**
   * Return the first entity matching `matcher`, or `undefined`.
   */
  queryOne(matcher?: EntityQuery): DiscoveredEntity | undefined;
}

/**
 * Scoped discovery view passed into `HomeFeature.setupArea()`.
 * Extends {@link HomeDiscovery} with the area's designated primary temperature and humidity entities.
 */
export interface AreaDiscovery extends HomeDiscovery {
  /**
   * Home-wide discovery index for resolving cross-area or unassigned entities
   * referenced by area devices (e.g. a device's companion media player).
   */
  readonly home: HomeDiscovery;

  /**
   * Primary temperature entity configured on the Home Assistant area, if discovered.
   */
  readonly primaryTemperatureEntity: DiscoveredEntity | undefined;

  /**
   * Primary relative humidity entity configured on the Home Assistant area, if discovered.
   */
  readonly primaryHumidityEntity: DiscoveredEntity | undefined;
}

/**
 * Options controlling snapshot stitching in {@link stitchHassSnapshot}.
 */
export interface StitchSnapshotOptions {
  /**
   * Entity ID prefixes excluded from discovery (e.g. the host app's virtual entities).
   */
  readonly ignoredEntityPrefixes?: readonly string[] | undefined;
}

/**
 * Result returned by {@link stitchHassSnapshot}.
 */
export interface StitchedSnapshot {
  /**
   * Device registry indexed by `device.id`.
   */
  readonly deviceMap: Map<string, HassDevice>;

  /**
   * Entity registry indexed by `entity.entity_id`.
   */
  readonly entityMap: Map<string, HassEntity>;

  /**
   * Initial states indexed by `state.entity_id`.
   */
  readonly stateMap: Map<string, HassState>;

  /**
   * Home-wide inverted index over all discovered entities.
   */
  readonly homeIndex: EntityIndex;

  /**
   * Per-area inverted indexes keyed by effective `areaId`.
   */
  readonly areaIndices: Map<string, EntityIndex>;
}

/**
 * Append `value` to the bucket array stored under `key` in `indexMap`.
 */
function addToIndexBucket<ENTRY_TYPE>(
  indexMap: Map<string, ENTRY_TYPE[]>,
  key: string,
  value: ENTRY_TYPE,
): void {
  const existingBucket = indexMap.get(key);
  if (typeof existingBucket === 'undefined') {
    indexMap.set(key, [value]);
  } else {
    existingBucket.push(value);
  }
}

/**
 * Normalize a single value or array of values into a deduplicated array.
 */
function normalizeToArray(value: string | readonly string[]): readonly string[] {
  return typeof value === 'string' ? [value] : value;
}

/**
 * Test whether `entry` satisfies all predicates specified in `matcher`.
 */
function matchesQuery(entry: DiscoveredEntity, matcher: EntityQuery): boolean {
  if (!matcher.includeDisabled && entry.isDisabled) {
    return false;
  }

  if (typeof matcher.entityId !== 'undefined') {
    if (typeof matcher.entityId === 'string') {
      if (entry.entityId !== matcher.entityId) {
        return false;
      }
    } else if (!matcher.entityId.test(entry.entityId)) {
      return false;
    }
  }

  if (typeof matcher.domain !== 'undefined') {
    const allowedDomains = normalizeToArray(matcher.domain);
    if (!allowedDomains.includes(entry.domain)) {
      return false;
    }
  }

  if (typeof matcher.deviceClass !== 'undefined') {
    if (entry.deviceClass === null) {
      return false;
    }
    const allowedDeviceClasses = normalizeToArray(matcher.deviceClass);
    if (!allowedDeviceClasses.includes(entry.deviceClass)) {
      return false;
    }
  }

  if (typeof matcher.platform !== 'undefined') {
    if (entry.platform === null) {
      return false;
    }
    const allowedPlatforms = normalizeToArray(matcher.platform);
    if (!allowedPlatforms.includes(entry.platform)) {
      return false;
    }
  }

  if (typeof matcher.deviceId !== 'undefined') {
    if (entry.device?.id !== matcher.deviceId) {
      return false;
    }
  }

  if (typeof matcher.label !== 'undefined') {
    const requiredLabels = normalizeToArray(matcher.label);
    const hasAnyMatchingLabel = requiredLabels.some((label) => entry.labels.includes(label));
    if (!hasAnyMatchingLabel) {
      return false;
    }
  }

  if (typeof matcher.device !== 'undefined') {
    if (typeof matcher.device.manufacturer !== 'undefined' && entry.device?.manufacturer !== matcher.device.manufacturer) {
      return false;
    }
    if (typeof matcher.device.model !== 'undefined' && entry.device?.model !== matcher.device.model) {
      return false;
    }
  }

  if (typeof matcher.where !== 'undefined' && !matcher.where(entry)) {
    return false;
  }

  return true;
}

/**
 * Immutable inverted index over {@link DiscoveredEntity} records built once during
 * startup discovery so repeated queries avoid scanning all entities.
 */
export class EntityIndex {
  readonly #all: DiscoveredEntity[];
  readonly #devices: DiscoveredDevice[];
  readonly #byEntityId = new Map<string, DiscoveredEntity>();
  readonly #byDomain = new Map<string, DiscoveredEntity[]>();
  readonly #byDeviceClass = new Map<string, DiscoveredEntity[]>();
  readonly #byPlatform = new Map<string, DiscoveredEntity[]>();
  readonly #byDeviceId = new Map<string, DiscoveredEntity[]>();
  readonly #byManufacturer = new Map<string, DiscoveredEntity[]>();
  readonly #byModel = new Map<string, DiscoveredEntity[]>();
  readonly #byLabel = new Map<string, DiscoveredEntity[]>();

  constructor(entries: readonly DiscoveredEntity[]) {
    this.#all = [...entries];

    const deviceEntitiesMap = new Map<string, {device: HassDevice; entities: DiscoveredEntity[]}>();

    for (const entry of this.#all) {
      this.#byEntityId.set(entry.entityId, entry);
      addToIndexBucket(this.#byDomain, entry.domain, entry);

      if (entry.deviceClass !== null) {
        addToIndexBucket(this.#byDeviceClass, entry.deviceClass, entry);
      }

      if (entry.platform !== null) {
        addToIndexBucket(this.#byPlatform, entry.platform, entry);
      }

      for (const label of entry.labels) {
        addToIndexBucket(this.#byLabel, label, entry);
      }

      if (entry.device !== null) {
        addToIndexBucket(this.#byDeviceId, entry.device.id, entry);
        addToIndexBucket(this.#byManufacturer, entry.device.manufacturer, entry);
        addToIndexBucket(this.#byModel, entry.device.model, entry);

        const existingDeviceGroup = deviceEntitiesMap.get(entry.device.id);
        if (typeof existingDeviceGroup === 'undefined') {
          deviceEntitiesMap.set(entry.device.id, {
            device: entry.device,
            entities: [entry],
          });
        } else {
          existingDeviceGroup.entities.push(entry);
        }
      }
    }

    this.#devices = Array.from(deviceEntitiesMap.values(), ({device, entities}) => ({
      device,
      areaId: device.area_id,
      isDisabled: device.disabled_by !== null,
      entities,
    }));
  }

  /**
   * Total number of indexed entities (including disabled entities).
   */
  get size(): number {
    return this.#all.length;
  }

  /**
   * All indexed entities in insertion order.
   */
  get all(): readonly DiscoveredEntity[] {
    return this.#all;
  }

  /**
   * Devices represented in this index grouped with their discovered entities.
   */
  get devices(): readonly DiscoveredDevice[] {
    return this.#devices;
  }

  /**
   * Look up a single discovered entity by exact ID in $O(1)$ time.
   * Does not filter out disabled entities.
   */
  getById(entityId: string): DiscoveredEntity | undefined {
    return this.#byEntityId.get(entityId);
  }

  /**
   * Collect the union of buckets matching `keys` in `indexMap`, deduplicating when
   * multiple keys are supplied.
   */
  #collectBucket(
    indexMap: Map<string, DiscoveredEntity[]>,
    keys: string | readonly string[],
  ): readonly DiscoveredEntity[] {
    if (typeof keys === 'string') {
      return indexMap.get(keys) ?? [];
    }

    if (keys.length === 0) {
      return [];
    }

    if (keys.length === 1) {
      const singleKey = keys[0]!;
      return indexMap.get(singleKey) ?? [];
    }

    const combinedEntries = new Set<DiscoveredEntity>();
    for (const key of keys) {
      const bucket = indexMap.get(key);
      if (typeof bucket === 'undefined') {
        continue;
      }
      for (const entry of bucket) {
        combinedEntries.add(entry);
      }
    }

    return Array.from(combinedEntries);
  }

  /**
   * Select the smallest indexed candidate list matching `matcher`, or fall back to
   * `#all` when no indexed fields are provided.
   */
  #selectCandidates(matcher: EntityQuery): readonly DiscoveredEntity[] {
    if (typeof matcher.entityId === 'string') {
      const exactEntry = this.#byEntityId.get(matcher.entityId);
      return typeof exactEntry === 'undefined' ? [] : [exactEntry];
    }

    let smallestBucket: readonly DiscoveredEntity[] | undefined;

    const considerBucket = (candidateBucket: readonly DiscoveredEntity[]): void => {
      if (typeof smallestBucket === 'undefined' || candidateBucket.length < smallestBucket.length) {
        smallestBucket = candidateBucket;
      }
    };

    if (typeof matcher.domain !== 'undefined') {
      considerBucket(this.#collectBucket(this.#byDomain, matcher.domain));
    }
    if (typeof matcher.deviceClass !== 'undefined') {
      considerBucket(this.#collectBucket(this.#byDeviceClass, matcher.deviceClass));
    }
    if (typeof matcher.platform !== 'undefined') {
      considerBucket(this.#collectBucket(this.#byPlatform, matcher.platform));
    }
    if (typeof matcher.deviceId !== 'undefined') {
      considerBucket(this.#byDeviceId.get(matcher.deviceId) ?? []);
    }
    if (typeof matcher.label !== 'undefined') {
      considerBucket(this.#collectBucket(this.#byLabel, matcher.label));
    }
    if (typeof matcher.device?.manufacturer !== 'undefined') {
      considerBucket(this.#byManufacturer.get(matcher.device.manufacturer) ?? []);
    }
    if (typeof matcher.device?.model !== 'undefined') {
      considerBucket(this.#byModel.get(matcher.device.model) ?? []);
    }

    return smallestBucket ?? this.#all;
  }

  /**
   * Return all entities matching `matcher` (excluding disabled entities unless
   * `matcher.includeDisabled` is `true`).
   */
  query(matcher: EntityQuery = {}): DiscoveredEntity[] {
    const candidates = this.#selectCandidates(matcher);
    if (candidates.length === 0) {
      return [];
    }

    const matchingEntries: DiscoveredEntity[] = [];
    for (const candidate of candidates) {
      if (matchesQuery(candidate, matcher)) {
        matchingEntries.push(candidate);
      }
    }

    return matchingEntries;
  }

  /**
   * Return the first entity matching `matcher`, or `undefined` if none match.
   */
  queryOne(matcher: EntityQuery = {}): DiscoveredEntity | undefined {
    const candidates = this.#selectCandidates(matcher);
    for (const candidate of candidates) {
      if (matchesQuery(candidate, matcher)) {
        return candidate;
      }
    }

    return undefined;
  }
}

/**
 * Create a {@link HomeDiscovery} facade wrapping an {@link EntityIndex}.
 */
export function createHomeDiscovery(index: EntityIndex): HomeDiscovery {
  return {
    index,
    devices: index.devices,
    getById: (entityId) => index.getById(entityId),
    query: (matcher) => index.query(matcher),
    queryOne: (matcher) => index.queryOne(matcher),
  };
}

/**
 * Create an {@link AreaDiscovery} facade wrapping an area's {@link EntityIndex} and
 * linking its designated primary temperature and humidity entities.
 */
export function createAreaDiscovery(
  hassArea: HassArea,
  areaIndex: EntityIndex,
  homeIndex: EntityIndex,
): AreaDiscovery {
  return {
    home: createHomeDiscovery(homeIndex),
    index: areaIndex,
    devices: areaIndex.devices,
    getById: (entityId) => areaIndex.getById(entityId),
    query: (matcher) => areaIndex.query(matcher),
    queryOne: (matcher) => areaIndex.queryOne(matcher),
    primaryTemperatureEntity:
      hassArea.temperature_entity_id !== null
        ? homeIndex.getById(hassArea.temperature_entity_id)
        : undefined,
    primaryHumidityEntity:
      hassArea.humidity_entity_id !== null
        ? homeIndex.getById(hassArea.humidity_entity_id)
        : undefined,
  };
}

/**
 * Check whether `entityId` matches any configured ignored prefix.
 */
function isIgnoredEntityId(entityId: string, ignoredEntityPrefixes: readonly string[]): boolean {
  for (const ignoredPrefix of ignoredEntityPrefixes) {
    if (ignoredPrefix.length > 0 && entityId.startsWith(ignoredPrefix)) {
      return true;
    }
  }

  return false;
}

/**
 * Stitch a raw {@link HassSnapshot} into denormalized {@link DiscoveredEntity} records
 * and build inverted {@link EntityIndex} instances for the home and each area.
 *
 * Uses Home Assistant-native precedence:
 * - `areaId`: `entity?.area_id ?? device?.area_id ?? null`
 * - `isDisabled`: entity or parent device has non-null `disabled_by`
 * - `labels`: deduplicated union of entity and device labels
 */
export function stitchHassSnapshot(
  snapshot: HassSnapshot,
  options: StitchSnapshotOptions = {},
): StitchedSnapshot {
  const ignoredEntityPrefixes = options.ignoredEntityPrefixes ?? [];

  const deviceMap = new Map<string, HassDevice>();
  for (const device of snapshot.devices) {
    deviceMap.set(device.id, device);
  }

  const entityMap = new Map<string, HassEntity>();
  for (const entity of snapshot.entities) {
    entityMap.set(entity.entity_id, entity);
  }

  const stateMap = new Map<string, HassState>();
  for (const state of snapshot.states) {
    stateMap.set(state.entity_id, state);
  }

  const discoveredEntities: DiscoveredEntity[] = [];
  const entitiesByAreaId = new Map<string, DiscoveredEntity[]>();

  const recordDiscoveredEntity = (discoveredEntity: DiscoveredEntity): void => {
    discoveredEntities.push(discoveredEntity);

    if (discoveredEntity.areaId !== null) {
      addToIndexBucket(entitiesByAreaId, discoveredEntity.areaId, discoveredEntity);
    }
  };

  for (const entity of snapshot.entities) {
    if (isIgnoredEntityId(entity.entity_id, ignoredEntityPrefixes)) {
      continue;
    }

    const device = entity.device_id !== null ? (deviceMap.get(entity.device_id) ?? null) : null;
    const state = stateMap.get(entity.entity_id) ?? null;
    const domain = entity.entity_id.split('.')[0] ?? '';
    const areaId = entity.area_id ?? device?.area_id ?? null;
    const deviceClass = typeof state?.attributes?.device_class === 'string'
      ? state.attributes.device_class
      : null;
    const friendlyName =
      entity.name ??
      state?.attributes?.friendly_name ??
      entity.original_name ??
      device?.name ??
      entity.entity_id;
    const mergedLabels = Array.from(new Set([...(entity.labels ?? []), ...(device?.labels ?? [])]));
    const isDisabled = entity.disabled_by !== null || (device?.disabled_by ?? null) !== null;
    const isHidden = entity.hidden_by !== null;

    recordDiscoveredEntity({
      entityId: entity.entity_id,
      domain,
      areaId,
      deviceClass,
      friendlyName,
      platform: entity.platform,
      labels: mergedLabels,
      isDisabled,
      isHidden,
      entity,
      device,
      state,
    });
  }

  // Include state-only entities (e.g. sun.sun or YAML-only sensors) missing from entity_registry.
  for (const state of snapshot.states) {
    if (entityMap.has(state.entity_id) || isIgnoredEntityId(state.entity_id, ignoredEntityPrefixes)) {
      continue;
    }

    const domain = state.entity_id.split('.')[0] ?? '';
    const deviceClass = typeof state.attributes?.device_class === 'string'
      ? state.attributes.device_class
      : null;
    const friendlyName = state.attributes?.friendly_name ?? state.entity_id;

    recordDiscoveredEntity({
      entityId: state.entity_id,
      domain,
      areaId: null,
      deviceClass,
      friendlyName,
      platform: null,
      labels: [],
      isDisabled: false,
      isHidden: false,
      entity: null,
      device: null,
      state,
    });
  }

  const homeIndex = new EntityIndex(discoveredEntities);
  const areaIndices = new Map<string, EntityIndex>();
  for (const [areaId, areaEntities] of entitiesByAreaId) {
    areaIndices.set(areaId, new EntityIndex(areaEntities));
  }

  return {
    deviceMap,
    entityMap,
    stateMap,
    homeIndex,
    areaIndices,
  };
}

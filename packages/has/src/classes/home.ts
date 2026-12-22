import type {Logger} from 'pino';
import type {HassArea, HassState} from '../hass-types.js';
import {runInEntityContext} from '../signals/context.js';
import {timeSensor, type TimeSignal} from '../signals/presets/specialized.js';
import type {API} from './api.js';
import {Area} from './area.js';
import {
  createAreaDiscovery,
  createHomeDiscovery,
  EntityIndex,
  stitchHassSnapshot,
  type HassSnapshot,
} from './discovery.js';
import {ComputedEntity} from './entities/computed.js';
import type {HomeFeature, HomeFeatureHandle} from './home-feature.js';
import {Registry, type RegistryOptions} from './registry.js';

/**
 * Configuration options for constructing a generic {@link Home}.
 */
export interface HomeOptions {
  /**
   * Options forwarded to the owned {@link Registry} (e.g. `virtualEntityPrefix`, `ignoredEntityPrefixes`).
   */
  readonly registryOptions?: RegistryOptions | undefined;

  /**
   * Area IDs excluded when creating {@link Area} instances during {@link Home.init}.
   */
  readonly excludeAreas?: readonly string[] | undefined;

  /**
   * Optional predicate controlling whether a Home Assistant area is included.
   * Evaluated in addition to {@link excludeAreas}.
   */
  readonly includeArea?: ((hassArea: HassArea) => boolean) | undefined;

  /**
   * Optional hook invoked immediately after fetching raw Home Assistant registries and states,
   * before stitching and indexing. Useful for development snapshot dumps without coupling
   * `@fklrtw/has` to the filesystem.
   */
  readonly onSnapshotLoaded?: ((snapshot: HassSnapshot) => Promise<void> | void) | undefined;
}

/**
 * Internal bookkeeping record for a feature mounted via {@link Home.use}.
 */
interface RegisteredFeatureEntry<HOME_SLICE, AREA_SLICE> {
  readonly feature: HomeFeature<HOME_SLICE, AREA_SLICE>;
  hasHomeSlice: boolean;
  homeSlice: HOME_SLICE | undefined;
  readonly areaSlices: Map<string, AREA_SLICE>;
}

/**
 * Generic Home Assistant host owning the shared {@link Registry}, periodic `#time` signal,
 * discovered {@link Area} instances, and lifecycle orchestration for mounted {@link HomeFeature} modules.
 */
export class Home {
  /**
   * Active non-excluded Home Assistant areas keyed by area ID.
   */
  readonly areas = new Map<string, Area>();

  /**
   * Child logger scoped to this home instance.
   */
  readonly logger: Logger;

  /**
   * Shared reactive entity graph registry for all mounted features.
   */
  readonly registry: Registry;

  /**
   * Internal `#time` clock signal available to all features.
   */
  readonly timeSensor: TimeSignal;

  readonly #options: HomeOptions;
  readonly #features: RegisteredFeatureEntry<unknown, unknown>[] = [];
  #initStarted = false;

  constructor(
    /**
     * Home Assistant REST/WebSocket API client.
     */
    public readonly api: API,
    parentLogger: Logger,
    options: HomeOptions = {},
  ) {
    this.#options = options;
    this.registry = new Registry(api, parentLogger, options.registryOptions);
    this.logger = parentLogger.child({name: 'home'});
    this.timeSensor = runInEntityContext({registry: this.registry, logger: this.logger}, () => timeSensor());
  }

  /**
   * Mount an isolated {@link HomeFeature} onto this home before {@link init} is called.
   *
   * @param feature - Feature definition created with `defineHomeFeature()`.
   * @returns Typed {@link HomeFeatureHandle} populated during {@link init}.
   * @throws Error if called after {@link init} has started.
   */
  use<HOME_SLICE, AREA_SLICE>(
    feature: HomeFeature<HOME_SLICE, AREA_SLICE>,
  ): HomeFeatureHandle<HOME_SLICE, AREA_SLICE> {
    if (this.#initStarted) {
      throw new Error('Cannot register a HomeFeature after Home.init() has started.');
    }

    const entry: RegisteredFeatureEntry<HOME_SLICE, AREA_SLICE> = {
      feature,
      hasHomeSlice: false,
      homeSlice: undefined,
      areaSlices: new Map<string, AREA_SLICE>(),
    };

    this.#features.push(entry as RegisteredFeatureEntry<unknown, unknown>);

    return {
      get home(): HOME_SLICE {
        if (!entry.hasHomeSlice) {
          throw new Error('HomeFeature handle accessed before Home.init() initialized setupHome().');
        }
        return entry.homeSlice as HOME_SLICE;
      },
      areas: entry.areaSlices,
      area: (areaId: string) => entry.areaSlices.get(areaId),
    };
  }

  /**
   * Hydrate all registered non-computed root entities whose value is still `null`
   * and which have an entry in `stateMap`.
   */
  #hydrateRootEntities(stateMap: Map<string, HassState>): void {
    for (const entity of this.registry.listEntities()) {
      if (!(entity instanceof ComputedEntity) && entity.untrackedValue === null && stateMap.has(entity.id)) {
        entity.state = stateMap.get(entity.id)!;
        this.logger.info(`Set initial state/value for sensor ${entity.id}.`);
      }
    }
  }

  /**
   * Fetch Home Assistant registries and states, stitch and index metadata once,
   * execute mounted feature lifecycle hooks in order, discard all startup discovery
   * data to free memory, initialize computed entities, and unpause the live event queue.
   */
  async init(): Promise<void> {
    if (this.#initStarted) {
      throw new Error('Home.init() has already been called.');
    }
    this.#initStarted = true;

    await this.registry.subscribe();

    const [areas, devices, entities, states] = await Promise.all([
      this.api.sendMessage<HassArea[]>({type: 'config/area_registry/list'}),
      this.api.sendMessage<HassSnapshot['devices'][number][]>({type: 'config/device_registry/list'}),
      this.api.sendMessage<HassSnapshot['entities'][number][]>({type: 'config/entity_registry/list'}),
      this.api.sendRequest<HassState[]>('states'),
    ]);

    const snapshot: HassSnapshot = {areas, devices, entities, states};
    await this.#options.onSnapshotLoaded?.(snapshot);

    const stitched = stitchHassSnapshot(snapshot, {
      ignoredEntityPrefixes: this.#options.registryOptions?.ignoredEntityPrefixes,
    });

    this.registry.setInitialDeviceMap(stitched.deviceMap);
    this.registry.setInitialEntityMap(stitched.entityMap);
    this.registry.setInitialStateMap(stitched.stateMap);

    const homeDiscovery = createHomeDiscovery(stitched.homeIndex);

    for (const entry of this.#features) {
      const homeSlice = runInEntityContext(
        {registry: this.registry, logger: this.logger},
        () => entry.feature.setupHome(this, homeDiscovery),
      );
      entry.homeSlice = homeSlice;
      entry.hasHomeSlice = true;
    }

    // Hydrate home-level root sensors before setting up areas so derived area signals can evaluate immediately.
    this.#hydrateRootEntities(stitched.stateMap);

    const excludedAreaIds = new Set(this.#options.excludeAreas ?? []);
    const emptyAreaIndex = new EntityIndex([]);

    for (const hassArea of areas) {
      if (excludedAreaIds.has(hassArea.area_id)) {
        this.logger.info(`Skipping area for ${hassArea.area_id}, because it is excluded.`);
        continue;
      }

      if (typeof this.#options.includeArea !== 'undefined' && !this.#options.includeArea(hassArea)) {
        this.logger.info(`Skipping area for ${hassArea.area_id}, because includeArea returned false.`);
        continue;
      }

      const area = new Area(hassArea, this, this.logger);
      this.areas.set(area.id, area);

      const areaIndex = stitched.areaIndices.get(area.id) ?? emptyAreaIndex;
      const areaDiscovery = createAreaDiscovery(hassArea, areaIndex, stitched.homeIndex);

      for (const entry of this.#features) {
        const areaSlice = runInEntityContext(
          {registry: this.registry, logger: area.logger, area},
          () => entry.feature.setupArea(area, entry.homeSlice, areaDiscovery),
        );
        entry.areaSlices.set(area.id, areaSlice);
      }
    }

    // Hydrate newly registered area-level root sensors before afterHydrate hooks run.
    this.#hydrateRootEntities(stitched.stateMap);

    for (const entry of this.#features) {
      if (typeof entry.feature.afterHydrate === 'function') {
        await entry.feature.afterHydrate(this, entry.homeSlice, entry.areaSlices);
      }
    }

    // Release raw startup registries/states; discovery indexes go out of scope on return.
    this.registry.initialized();
    this.registry.initializeComputedEntities();
    this.registry.unpauseEventQueue();
  }

  /**
   * Run optional feature teardown hooks and destroy the owned {@link Registry}.
   */
  destroy(): void {
    for (const entry of this.#features) {
      if (!entry.hasHomeSlice || typeof entry.feature.destroy !== 'function') {
        continue;
      }

      try {
        entry.feature.destroy(this, entry.homeSlice, entry.areaSlices);
      } catch (error) {
        this.logger.error({err: error}, 'Error while destroying HomeFeature.');
      }
    }

    this.registry.destroy();
  }
}

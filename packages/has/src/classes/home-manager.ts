import type {Logger} from 'pino';
import type {HassArea, HassState} from '../hass-types.js';
import type {API} from './api.js';
import {
  type ConfigStore,
  ConfigValidationError,
  type ConfigValidationResult,
} from './config-store.js';
import type {Home} from './home.js';

/**
 * Default interval in milliseconds between periodic status log callbacks (5 minutes).
 */
const DEFAULT_STATUS_LOG_INTERVAL_MILLISECONDS = 5 * 60 * 1000;

/**
 * Default Home Assistant entity domains returned by {@link HomeManager.getAvailableHomeAssistantOptions}.
 */
const DEFAULT_SELECTABLE_ENTITY_DOMAINS: readonly string[] = ['sensor', 'weather', 'script', 'schedule'];

/**
 * Summary of a Home Assistant area returned for settings dropdowns.
 */
export interface AvailableAreaOption {
  /** Home Assistant area identifier. */
  id: string;

  /** Human-readable area name. */
  name: string;
}

/**
 * Summary of a Home Assistant entity returned for settings dropdowns.
 */
export interface AvailableSensorOption {
  /** Home Assistant entity identifier (e.g. `sensor.outdoor_temperature`). */
  id: string;

  /** Friendly name or entity identifier fallback. */
  name: string;

  /** Home Assistant entity domain (e.g. `sensor`, `weather`, `script`, `schedule`). */
  domain: string;

  /** Optional Home Assistant `device_class` attribute, or `null` when absent. */
  deviceClass: string | null;
}

/**
 * Minimal contract satisfied by any runtime managed by {@link HomeManager}.
 */
export interface ManagedHomeRuntime {
  /** Underlying generic {@link Home} host managed by this runtime. */
  readonly home: Home;
}

/**
 * Classification of changes between a previous and next configuration object.
 */
export interface HomeManagerConfigDiff<CONFIG> {
  /** Configuration keys whose values changed. */
  readonly changedKeys: (keyof CONFIG)[];

  /** Whether the change requires tearing down and rebuilding the active runtime. */
  readonly requiresStructuralReload: boolean;

  /** Whether the change should be applied in-place via reactive configuration entities. */
  readonly requiresReactiveUpdate: boolean;

  /** Whether the change only affects API-level settings. */
  readonly requiresApiUpdate: boolean;
}

/**
 * Result returned after persisting and applying a configuration update.
 */
export interface ConfigUpdateResult<CONFIG> {
  /** Validated and persisted configuration now active in memory. */
  config: CONFIG;

  /** Highest-impact reload path executed for this update. */
  reloadMode: 'none' | 'api' | 'reactive' | 'structural';

  /** Configuration keys that changed compared to the previous configuration. */
  changedKeys: (keyof CONFIG)[];

  /** Identifiers of `#config_*` entities whose effective values changed during a reactive update. */
  updatedConfigEntities: string[];
}

/**
 * Configuration options for constructing a generic {@link HomeManager}.
 */
export interface HomeManagerOptions<CONFIG, RUNTIME extends ManagedHomeRuntime> {
  /** Initial validated configuration active at startup. */
  initialConfig: CONFIG;

  /** Connected Home Assistant API client shared across reloads. */
  api: API;

  /** Persistence store used to save configuration before mutating live state. */
  configStore: ConfigStore<CONFIG>;

  /** Parent Pino logger instance. */
  logger: Logger;

  /** Schema validator invoked before diffing or persisting candidate configuration payloads. */
  validateConfig: (candidateConfig: unknown) => ConfigValidationResult<CONFIG>;

  /** Computes the reload strategy required to move from `previousConfig` to `nextConfig`. */
  diffConfig: (previousConfig: CONFIG, nextConfig: CONFIG) => HomeManagerConfigDiff<CONFIG>;

  /** Factory constructing a fresh runtime instance for the supplied configuration. */
  createRuntime: (config: CONFIG, api: API, logger: Logger) => RUNTIME;

  /** Optional hook invoked after a validated config is persisted (before reload routing). */
  onConfigUpdated?: ((runtime: RUNTIME | undefined, nextConfig: CONFIG, api: API) => void) | undefined;

  /** Optional hook applying reactive config changes in-place and returning updated entity IDs. */
  applyReactiveConfig?: ((runtime: RUNTIME, nextConfig: CONFIG) => string[]) | undefined;

  /** Optional callback invoked after initialization and on the periodic status log interval. */
  onStatusLog?: ((runtime: RUNTIME) => void) | undefined;

  /** Interval in milliseconds for invoking `onStatusLog` (defaults to 5 minutes). */
  statusLogIntervalMilliseconds?: number | undefined;

  /** Entity ID prefixes excluded from {@link HomeManager.getAvailableHomeAssistantOptions}. */
  ignoredSelectableEntityPrefixes?: readonly string[] | undefined;

  /** Entity domains included in {@link HomeManager.getAvailableHomeAssistantOptions}. */
  selectableEntityDomains?: readonly string[] | undefined;
}

/**
 * Generic lifecycle coordinator for a {@link ManagedHomeRuntime}, configuration persistence
 * via {@link ConfigStore}, and serialized hot-reloads triggered either by configuration saves
 * or Home Assistant registry change events.
 */
export class HomeManager<CONFIG, RUNTIME extends ManagedHomeRuntime> {
  #activeConfig: CONFIG;
  #activeRuntime: RUNTIME | undefined;
  #api: API;
  #configStore: ConfigStore<CONFIG>;
  #logger: Logger;
  #options: HomeManagerOptions<CONFIG, RUNTIME>;
  #operationQueue: Promise<void> = Promise.resolve();
  #statusLogInterval: ReturnType<typeof setInterval> | null = null;

  constructor(options: HomeManagerOptions<CONFIG, RUNTIME>) {
    this.#options = options;
    this.#activeConfig = options.initialConfig;
    this.#api = options.api;
    this.#configStore = options.configStore;
    this.#logger = options.logger.child({name: 'home-manager'});
  }

  /**
   * Run an asynchronous operation sequentially behind any pending initialization,
   * reload, or configuration update so concurrent triggers cannot interleave.
   *
   * @param operation - Asynchronous unit of work to serialize.
   * @returns Promise resolving or rejecting with `operation`'s outcome.
   */
  #enqueueOperation<RESULT_TYPE>(operation: () => Promise<RESULT_TYPE>): Promise<RESULT_TYPE> {
    const nextOperation = this.#operationQueue.then(operation, operation);

    // Keep the queue chain alive even if an individual operation rejects.
    this.#operationQueue = nextOperation.then(
      () => undefined,
      () => undefined,
    );

    return nextOperation;
  }

  /**
   * Construct, initialize, and activate a runtime instance for the current configuration.
   */
  async #buildAndActivateHome(): Promise<void> {
    const nextRuntime = this.#options.createRuntime(this.#activeConfig, this.#api, this.#logger);

    nextRuntime.home.registry.setOnStructuralReloadNeeded((reason) => {
      this.#logger.info(`Structural reload requested (${reason}).`);
      void this.reloadHome(reason);
    });

    try {
      await nextRuntime.home.init();
      this.#options.onStatusLog?.(nextRuntime);
    } catch (error) {
      nextRuntime.home.destroy();
      throw error;
    }

    this.#activeRuntime = nextRuntime;

    this.#logger.info(
      `Set up home with ${nextRuntime.home.areas.size} area(s) and ${nextRuntime.home.registry.listEntities().length} entity/-ies.`,
    );
  }

  /**
   * Return the active runtime once initialized.
   */
  getRuntime(): RUNTIME | undefined {
    return this.#activeRuntime;
  }

  /**
   * Return the currently active configuration.
   */
  getConfig(): CONFIG {
    return this.#activeConfig;
  }

  /**
   * Whether the manager is running in Home Assistant container mode.
   */
  get isContainerMode(): boolean {
    return this.#configStore.isContainerMode;
  }

  /**
   * Initialize the initial runtime instance and start periodic status logging when configured.
   */
  async initialize(): Promise<void> {
    await this.#enqueueOperation(async () => {
      await this.#buildAndActivateHome();

      if (this.#statusLogInterval === null && typeof this.#options.onStatusLog === 'function') {
        const intervalMilliseconds =
          this.#options.statusLogIntervalMilliseconds ?? DEFAULT_STATUS_LOG_INTERVAL_MILLISECONDS;
        this.#statusLogInterval = setInterval(() => {
          if (typeof this.#activeRuntime !== 'undefined') {
            this.#options.onStatusLog?.(this.#activeRuntime);
          }
        }, intervalMilliseconds);
      }
    });
  }

  /**
   * Tear down the active runtime instance and perform a clean re-initialization.
   *
   * @param reason - Diagnostic reason logged for observability.
   */
  async reloadHome(reason: string): Promise<void> {
    await this.#enqueueOperation(async () => {
      this.#logger.info(`Re-initializing Home (${reason})...`);

      if (typeof this.#activeRuntime !== 'undefined') {
        this.#activeRuntime.home.destroy();
        this.#activeRuntime = undefined;
      }

      await this.#buildAndActivateHome();
    });
  }

  /**
   * Validate, persist, and hot-reload a new configuration.
   *
   * Persistence runs before mutating live state so a Supervisor or disk rejection leaves the
   * currently running runtime and configuration untouched.
   *
   * @param candidateConfig - Candidate configuration payload from the Settings UI or API.
   * @returns Summary of changed keys and the reload strategy applied.
   */
  async updateConfig(candidateConfig: unknown): Promise<ConfigUpdateResult<CONFIG>> {
    return await this.#enqueueOperation(async () => {
      const validationResult = this.#options.validateConfig(candidateConfig);

      if (!validationResult.valid) {
        throw new ConfigValidationError(
          'Configuration failed schema validation.',
          validationResult.errors,
        );
      }

      const validatedConfig = validationResult.config;
      const configDiff = this.#options.diffConfig(this.#activeConfig, validatedConfig);

      if (configDiff.changedKeys.length === 0) {
        return {
          config: this.#activeConfig,
          reloadMode: 'none',
          changedKeys: [],
          updatedConfigEntities: [],
        };
      }

      // Persist first; if Supervisor or disk rejects the save, live state stays intact.
      await this.#configStore.saveConfig(validatedConfig);

      this.#activeConfig = validatedConfig;
      this.#options.onConfigUpdated?.(this.#activeRuntime, validatedConfig, this.#api);

      if (configDiff.requiresStructuralReload) {
        this.#logger.info(
          `Structural config keys changed (${configDiff.changedKeys.map(String).join(', ')}); performing full Home reload...`,
        );

        if (typeof this.#activeRuntime !== 'undefined') {
          this.#activeRuntime.home.destroy();
          this.#activeRuntime = undefined;
        }

        await this.#buildAndActivateHome();

        return {
          config: this.#activeConfig,
          reloadMode: 'structural',
          changedKeys: configDiff.changedKeys,
          updatedConfigEntities: [],
        };
      }

      if (configDiff.requiresReactiveUpdate && typeof this.#activeRuntime !== 'undefined') {
        const updatedConfigEntities =
          this.#options.applyReactiveConfig?.(this.#activeRuntime, validatedConfig) ?? [];

        this.#logger.info(
          `Applied reactive config update (${configDiff.changedKeys.map(String).join(', ')}); updated ${updatedConfigEntities.length} config entity/-ies.`,
        );

        return {
          config: this.#activeConfig,
          reloadMode: 'reactive',
          changedKeys: configDiff.changedKeys,
          updatedConfigEntities,
        };
      }

      this.#logger.info(`Applied API config update (${configDiff.changedKeys.map(String).join(', ')}).`);

      return {
        config: this.#activeConfig,
        reloadMode: configDiff.requiresApiUpdate ? 'api' : 'none',
        changedKeys: configDiff.changedKeys,
        updatedConfigEntities: [],
      };
    });
  }

  /**
   * Fetch live Home Assistant areas and selectable entities for populating settings UI dropdowns.
   *
   * @returns Sorted lists of areas and selectable Home Assistant entities.
   */
  async getAvailableHomeAssistantOptions(): Promise<{
    areas: AvailableAreaOption[];
    sensors: AvailableSensorOption[];
  }> {
    const ignoredPrefixes = this.#options.ignoredSelectableEntityPrefixes ?? [];
    const allowedDomains = new Set(
      this.#options.selectableEntityDomains ?? DEFAULT_SELECTABLE_ENTITY_DOMAINS,
    );

    const [hassAreas, hassStates] = await Promise.all([
      this.#api.sendMessage<HassArea[]>({type: 'config/area_registry/list'}),
      this.#api.sendRequest<HassState[]>('states'),
    ]);

    const areas: AvailableAreaOption[] = hassAreas
      .map((area) => ({
        id: area.area_id,
        name: area.name,
      }))
      .sort((firstArea, secondArea) => firstArea.name.localeCompare(secondArea.name));

    const sensors: AvailableSensorOption[] = hassStates
      .filter((state) => {
        if (ignoredPrefixes.some((prefix) => state.entity_id.startsWith(prefix))) {
          return false;
        }

        const domain = state.entity_id.split('.')[0] ?? '';
        return allowedDomains.has(domain);
      })
      .map((state) => {
        const domain = state.entity_id.split('.')[0] ?? 'sensor';
        const friendlyName =
          typeof state.attributes?.friendly_name === 'string' && state.attributes.friendly_name.length > 0
            ? state.attributes.friendly_name
            : state.entity_id;
        const deviceClass =
          typeof state.attributes?.device_class === 'string' ? state.attributes.device_class : null;

        return {
          id: state.entity_id,
          name: friendlyName,
          domain,
          deviceClass,
        };
      })
      .sort((firstSensor, secondSensor) => firstSensor.name.localeCompare(secondSensor.name));

    return {areas, sensors};
  }

  /**
   * Stop periodic status logging and tear down the active runtime instance.
   */
  destroy(): void {
    if (this.#statusLogInterval !== null) {
      clearInterval(this.#statusLogInterval);
      this.#statusLogInterval = null;
    }

    if (typeof this.#activeRuntime !== 'undefined') {
      this.#activeRuntime.home.destroy();
      this.#activeRuntime = undefined;
    }
  }
}

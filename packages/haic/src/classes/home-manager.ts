import {type API, type ConfigStore, HomeManager} from '@fklrtw/has';
import type {Logger} from 'pino';
import type {AppConfig} from '../config.js';
import {diffAppConfig, validateAppConfig} from '../config-schema.js';
import {
  createIndoorClimateRuntime,
  type IndoorClimateRuntime,
} from '../features/indoor-climate.js';

/**
 * HAIC specialization of `@fklrtw/has`'s generic {@link HomeManager}.
 */
export type HaicHomeManager = HomeManager<AppConfig, IndoorClimateRuntime>;

/**
 * Create a {@link HomeManager} pre-wired for HAIC's {@link AppConfig} schema,
 * reactive/structural diffing, indoor climate runtime, and selectable entity filters.
 *
 * @param initialConfig - Validated initial {@link AppConfig}.
 * @param api - Connected Home Assistant API client.
 * @param configStore - Persistence store for `AppConfig`.
 * @param parentLogger - Parent Pino logger instance.
 * @returns Configured {@link HaicHomeManager}.
 */
export function createIndoorClimateHomeManager(
  initialConfig: AppConfig,
  api: API,
  configStore: ConfigStore<AppConfig>,
  parentLogger: Logger,
): HaicHomeManager {
  return new HomeManager<AppConfig, IndoorClimateRuntime>({
    initialConfig,
    api,
    configStore,
    logger: parentLogger,
    validateConfig: validateAppConfig,
    diffConfig: diffAppConfig,
    createRuntime: createIndoorClimateRuntime,
    onConfigUpdated: (runtime, nextConfig, activeApi) => {
      activeApi.minimumQueueDelayMs = nextConfig.api_minimum_queue_delay;
      if (typeof runtime !== 'undefined') {
        runtime.climate.home.appConfig = nextConfig;
      }
    },
    applyReactiveConfig: (runtime, nextConfig) =>
      runtime.climate.home.applyReactiveConfig(nextConfig),
    onStatusLog: (runtime) => {
      runtime.climate.home.printStatus();
    },
    ignoredSelectableEntityPrefixes: [
      'sensor.haic_',
      'binary_sensor.haic_',
      'sensor.ventilation_recommendation',
    ],
  });
}

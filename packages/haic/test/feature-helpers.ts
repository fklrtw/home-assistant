import {
  type API,
  Area,
  createAreaDiscovery,
  createHomeDiscovery,
  EntityIndex,
  type HassArea,
  Home,
  runInEntityContext,
} from '@fklrtw/has';
import type {Logger} from 'pino';
import type {AppConfig} from '../src/config.js';
import {
  createIndoorClimateFeature,
  type IndoorClimateArea,
  type IndoorClimateHome,
} from '../src/features/indoor-climate.js';

/**
 * Synchronous test fixture creating a real `@fklrtw/has` {@link Home} and initialized
 * {@link IndoorClimateHome} (plus optional {@link IndoorClimateArea}) without hitting Home Assistant.
 */
export function createTestIndoorClimateHome(
  appConfig: AppConfig,
  api: API,
  logger: Logger,
): IndoorClimateHome {
  const home = new Home(api, logger, {
    registryOptions: {
      virtualEntityPrefix: 'haic_',
      ignoredEntityPrefixes: ['haic_', 'sensor.haic_', 'binary_sensor.haic_', 'sensor.ventilation_recommendation'],
    },
    excludeAreas: appConfig.exclude_rooms,
  });
  const feature = createIndoorClimateFeature(appConfig);
  const emptyDiscovery = createHomeDiscovery(new EntityIndex([]));

  return runInEntityContext({registry: home.registry, logger: home.logger}, () =>
    feature.setupHome(home, emptyDiscovery),
  );
}

/**
 * Synchronously initialize an {@link IndoorClimateArea} on an existing {@link IndoorClimateHome}
 * for unit tests that previously called `new Area(hassArea, home, logger, [], [], [])`.
 */
export function createTestIndoorClimateArea(
  hassArea: HassArea,
  homeSlice: IndoorClimateHome,
  logger: Logger,
): IndoorClimateArea {
  const feature = createIndoorClimateFeature(homeSlice.appConfig);
  const area = new Area(hassArea, homeSlice.home, logger);
  const emptyIndex = new EntityIndex([]);
  const emptyDiscovery = createAreaDiscovery(hassArea, emptyIndex, emptyIndex);

  return runInEntityContext({registry: homeSlice.registry, logger: area.logger, area}, () =>
    feature.setupArea(area, homeSlice, emptyDiscovery),
  );
}

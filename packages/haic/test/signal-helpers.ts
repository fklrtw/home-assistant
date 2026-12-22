import {type API, type EntityArea, Registry, type RegistryOptions, runInEntityContext} from '@fklrtw/has';
import pino, {type Logger} from 'pino';

/**
 * Test fixture returned by {@link createTestSignalEnvironment}.
 */
export interface TestSignalEnvironment {
  registry: Registry;
  logger: Logger;
}

/**
 * Create a silent {@link Registry} and logger backed by a no-op API for unit tests.
 * Defaults `virtualEntityPrefix` to `'haic_'` to match `Home`'s runtime configuration.
 */
export function createTestSignalEnvironment(
  options: RegistryOptions = {virtualEntityPrefix: 'haic_'},
): TestSignalEnvironment {
  const mockApi = {
    async sendEntityState() {
      // No-op for unit tests
    },
  } as unknown as API;
  const logger = pino({level: 'silent'});
  const registry = new Registry(mockApi, logger, options);

  return {registry, logger};
}

/**
 * Run a synchronous test callback inside `runInEntityContext()`.
 */
export function runInTestContext<RESULT>(
  environment: TestSignalEnvironment,
  callback: () => RESULT,
  area?: EntityArea,
): RESULT {
  return runInEntityContext(
    {
      registry: environment.registry,
      logger: environment.logger,
      ...(typeof area !== 'undefined' ? {area} : {}),
    },
    callback,
  );
}

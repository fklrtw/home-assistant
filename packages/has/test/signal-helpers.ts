import pino, {type Logger} from 'pino';
import type {API} from '../src/classes/api.js';
import type {EntityArea} from '../src/classes/entity.js';
import {Registry, type RegistryOptions} from '../src/classes/registry.js';
import {runInEntityContext} from '../src/signals/context.js';

/**
 * Test fixture returned by {@link createTestSignalEnvironment}.
 */
export interface TestSignalEnvironment {
  /**
   * Registry backed by a silent logger and no-op API.
   */
  registry: Registry;

  /**
   * Silent Pino logger suitable for unit tests.
   */
  logger: Logger;
}

/**
 * Create a silent {@link Registry} and logger matching the pattern used in
 * `src/classes/registry.test.ts`.
 *
 * Callers must invoke `registry.destroy()` in `afterEach` so background timers
 * do not keep the test runner process alive.
 *
 * @param options - Optional {@link RegistryOptions} forwarded to {@link Registry}.
 * @returns Fresh {@link TestSignalEnvironment}.
 */
export function createTestSignalEnvironment(options?: RegistryOptions): TestSignalEnvironment {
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
 * Run a synchronous test callback inside {@link runInEntityContext} using the
 * supplied {@link TestSignalEnvironment} and optional {@link EntityArea}.
 *
 * @param environment - Test registry and logger created by {@link createTestSignalEnvironment}.
 * @param callback - Synchronous callback to execute in context.
 * @param area - Optional owning area.
 * @returns The synchronous return value of `callback`.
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

import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {DateTime} from 'luxon';
import pino from 'pino';
import type {API} from '../api.js';
import {Entity} from '../entity.js';
import {Registry} from '../registry.js';
import {EffectEntity} from './effect-entity.js';

/**
 * Create a {@link Registry} backed by a silent logger and no-op API for effect tests.
 */
function createTestRegistry(): Registry {
  const mockApi = {
    async sendEntityState() {
      // No-op for unit tests
    },
  } as unknown as API;

  return new Registry(mockApi, pino({level: 'silent'}));
}

describe('EffectEntity', () => {
  const activeRegistries: Registry[] = [];

  afterEach(() => {
    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('tracks upstream reads, runs onCleanup before re-run and on destroy, and stores DateTime value', () => {
    const registry = createTestRegistry();
    const logger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const sourceEntity = new Entity<number>('sensor.effect_source', 'Source', registry, logger);
    sourceEntity.value = 1;

    const events: string[] = [];
    let destroyCallbackCount = 0;

    const effectEntity = new EffectEntity(
      'haic_test_effect',
      'Test Effect',
      registry,
      (onCleanup) => {
        const value = sourceEntity.value;
        events.push(`run:${String(value)}`);
        onCleanup(() => {
          events.push(`cleanup:${String(value)}`);
        });
      },
      {
        minimumLatency: 0,
        onDestroy: () => {
          destroyCallbackCount += 1;
        },
      },
      logger,
    );

    effectEntity.update(true);
    assert.deepEqual(events, ['run:1']);
    assert.ok(DateTime.isDateTime(effectEntity.untrackedValue));
    assert.equal(effectEntity.isStale(), false);

    sourceEntity.value = 2;
    assert.deepEqual(events, ['run:1', 'cleanup:1', 'run:2']);

    effectEntity.destroy();
    effectEntity.destroy();
    assert.deepEqual(events, ['run:1', 'cleanup:1', 'run:2', 'cleanup:2']);
    assert.equal(destroyCallbackCount, 1);

    // Destroyed effect must not re-run when upstream changes.
    sourceEntity.value = 3;
    assert.deepEqual(events, ['run:1', 'cleanup:1', 'run:2', 'cleanup:2']);
  });

  it('is torn down automatically by Registry.destroy()', () => {
    const registry = createTestRegistry();
    const logger = pino({level: 'silent'});
    let cleanedUp = false;

    const effectEntity = new EffectEntity(
      'haic_registry_teardown_effect',
      'Teardown Effect',
      registry,
      (onCleanup) => {
        onCleanup(() => {
          cleanedUp = true;
        });
      },
      {minimumLatency: 0},
      logger,
    );

    effectEntity.update(true);
    assert.equal(cleanedUp, false);

    registry.destroy();
    assert.equal(cleanedUp, true);
  });

  it('coalesces non-forced updates inside minimumLatency into a single trailing-edge run and cancels on destroy', (testContext) => {
    testContext.mock.timers.enable({apis: ['Date', 'setTimeout']});

    const registry = createTestRegistry();
    const logger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const sourceEntity = new Entity<number>('sensor.effect_throttled', 'Throttled', registry, logger);
    sourceEntity.value = 1;

    const observedValues: Array<number | null> = [];
    const effectEntity = new EffectEntity(
      'haic_throttled_effect',
      'Throttled Effect',
      registry,
      () => {
        observedValues.push(sourceEntity.value);
      },
      {minimumLatency: {seconds: 30}},
      logger,
    );

    effectEntity.update(true);
    assert.deepEqual(observedValues, [1]);

    // Multiple updates within minimumLatency do not run immediately and do not stack timers.
    testContext.mock.timers.tick(5000);
    sourceEntity.value = 2;
    testContext.mock.timers.tick(10000);
    sourceEntity.value = 3;
    assert.deepEqual(observedValues, [1]);

    // When the remaining 15s of the 30s window elapse, a single trailing run observes 3.
    testContext.mock.timers.tick(15000);
    assert.deepEqual(observedValues, [1, 3]);
    assert.equal(effectEntity.isDirty(), false);

    // Another update followed by destroy() cancels the pending trailing timer.
    sourceEntity.value = 4;
    effectEntity.destroy();
    testContext.mock.timers.tick(35000);
    assert.deepEqual(observedValues, [1, 3]);
  });
});

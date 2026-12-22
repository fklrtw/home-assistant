import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import type {API} from '../api.js';
import {Entity} from '../entity.js';
import {Registry} from '../registry.js';
import {ComputedEntity} from './computed.js';

/**
 * Create a {@link Registry} backed by a silent logger and no-op API for computed entity tests.
 */
function createTestRegistry(): Registry {
  const mockApi = {
    async sendEntityState() {
      // No-op for unit tests
    },
  } as unknown as API;

  return new Registry(mockApi, pino({level: 'silent'}));
}

describe('ComputedEntity minimumLatency and trailing-edge throttle', () => {
  const activeRegistries: Registry[] = [];

  afterEach(() => {
    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('honours DurationLike object minimumLatency (e.g. {seconds: 5}) and coalesces bursts into one trailing update', (testContext) => {
    testContext.mock.timers.enable({apis: ['Date', 'setTimeout']});

    const registry = createTestRegistry();
    const logger = pino({level: 'silent'});
    activeRegistries.push(registry);

    let computationCount = 0;
    const observedValues: Array<number | null> = [];
    const sourceEntity = new Entity<number>('sensor.source_object', 'Source Object', registry, logger);
    sourceEntity.value = 1;

    const computedEntity = new ComputedEntity<number>(
      'haic_object_latency',
      'Object Latency',
      registry,
      () => {
        computationCount += 1;
        const value = sourceEntity.value;
        observedValues.push(value);
        return value;
      },
      {minimumLatency: {seconds: 5}},
      logger,
    );

    computedEntity.update(true);
    assert.equal(computationCount, 1);

    // Burst of updates within 5 seconds must not run immediately and must not stack timers.
    testContext.mock.timers.tick(1000);
    sourceEntity.value = 2;
    testContext.mock.timers.tick(1000);
    sourceEntity.value = 3;
    testContext.mock.timers.tick(1000);
    sourceEntity.value = 4;
    assert.equal(computationCount, 1);

    // Remaining 2 seconds expire -> exactly one trailing evaluation runs with the latest value (4).
    testContext.mock.timers.tick(2000);
    assert.equal(computationCount, 2);
    assert.deepEqual(observedValues, [1, 4]);
  });

  it('cancels a pending trailing-edge timer when forced update runs or registry is destroyed', (testContext) => {
    testContext.mock.timers.enable({apis: ['Date', 'setTimeout']});

    const registry = createTestRegistry();
    const logger = pino({level: 'silent'});
    activeRegistries.push(registry);

    let computationCount = 0;
    const sourceEntity = new Entity<number>('sensor.source_cancel', 'Source Cancel', registry, logger);
    sourceEntity.value = 1;

    const computedEntity = new ComputedEntity<number>(
      'haic_cancel_latency',
      'Cancel Latency',
      registry,
      () => {
        computationCount += 1;
        return sourceEntity.value;
      },
      {minimumLatency: {seconds: 5}},
      logger,
    );

    computedEntity.update(true);
    assert.equal(computationCount, 1);

    // Schedule deferred update, then bypass with force = true.
    testContext.mock.timers.tick(1000);
    sourceEntity.value = 2;
    assert.equal(computationCount, 1);
    computedEntity.update(true);
    assert.equal(computationCount, 2);

    // Original timer (due at +4s) must have been cancelled so no redundant third run occurs.
    testContext.mock.timers.tick(4500);
    assert.equal(computationCount, 2);

    // Force a fresh computation to reset the 5s latency window, then schedule another deferred
    // update and destroy registry before it fires.
    computedEntity.update(true);
    assert.equal(computationCount, 3);
    sourceEntity.value = 3;
    assert.equal(computationCount, 3);
    registry.destroy();
    activeRegistries.pop();

    testContext.mock.timers.tick(6000);
    assert.equal(computationCount, 3);
  });

  it('honours numeric millisecond minimumLatency (e.g. 0)', () => {
    const registry = createTestRegistry();
    const logger = pino({level: 'silent'});
    activeRegistries.push(registry);

    let computationCount = 0;
    const sourceEntity = new Entity<number>('sensor.source_number', 'Source Number', registry, logger);
    sourceEntity.value = 1;

    const computedEntity = new ComputedEntity<number>(
      'haic_number_latency',
      'Number Latency',
      registry,
      () => {
        computationCount += 1;
        return sourceEntity.value;
      },
      {minimumLatency: 0},
      logger,
    );

    computedEntity.update(true);
    assert.equal(computationCount, 1);

    // With 0ms latency, non-forced markDirty recomputes immediately.
    computedEntity.markDirty(false);
    assert.equal(computationCount, 2);
  });
});

import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import type {API} from '../api.js';
import {Entity} from '../entity.js';
import {Registry} from '../registry.js';
import {EdgeTrigger} from './edge-trigger.js';

/**
 * Create a {@link Registry} backed by a silent logger and no-op API for edge-trigger tests.
 */
function createTestRegistry(): Registry {
  const mockApi = {
    async sendEntityState() {
      // No-op for unit tests
    },
  } as unknown as API;

  return new Registry(mockApi, pino({level: 'silent'}));
}

describe('EdgeTrigger', () => {
  const activeRegistries: Registry[] = [];

  afterEach(() => {
    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('fires then() only on false/null -> true rising edge and does not track reads inside then()', () => {
    const registry = createTestRegistry();
    const logger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const conditionSource = new Entity<boolean>('binary_sensor.trigger_cond', 'Condition', registry, logger);
    const incidentalSource = new Entity<number>('sensor.trigger_incidental', 'Incidental', registry, logger);
    conditionSource.value = false;
    incidentalSource.value = 42;

    let fireCount = 0;
    let observedIncidental: number | null = null;

    const edgeTrigger = new EdgeTrigger(
      'haic_rising_edge_trigger',
      'Rising Edge Trigger',
      registry,
      {
        when: () => Boolean(conditionSource.value),
        then: () => {
          fireCount += 1;
          observedIncidental = incidentalSource.value;
        },
      },
      {minimumLatency: 0},
      logger,
    );

    edgeTrigger.update(true);
    assert.equal(edgeTrigger.untrackedValue, false);
    assert.equal(fireCount, 0);

    // Rising edge: false -> true fires then().
    conditionSource.value = true;
    assert.equal(edgeTrigger.untrackedValue, true);
    assert.equal(fireCount, 1);
    assert.equal(observedIncidental, 42);

    // Repeated true evaluations must NOT re-fire then() (regression test for old Trigger.#previousValue bug).
    edgeTrigger.update(true);
    assert.equal(edgeTrigger.untrackedValue, true);
    assert.equal(fireCount, 1);

    // Reads inside then() must NOT be recorded as dependencies.
    assert.deepEqual(
      Array.from(registry.getDependencyMap().get('haic_rising_edge_trigger') ?? []),
      ['binary_sensor.trigger_cond'],
    );

    // Falling edge resets state so a subsequent rising edge fires again.
    conditionSource.value = false;
    assert.equal(edgeTrigger.untrackedValue, false);
    conditionSource.value = true;
    assert.equal(fireCount, 2);
  });

  it('debounces firing, cancels on falling edge, and cancels on Registry.destroy()', (testContext) => {
    testContext.mock.timers.enable({apis: ['setTimeout']});

    const registry = createTestRegistry();
    const logger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const conditionSource = new Entity<boolean>('binary_sensor.debounce_cond', 'Debounce Condition', registry, logger);
    conditionSource.value = false;

    let fireCount = 0;

    const edgeTrigger = new EdgeTrigger(
      'haic_debounced_edge_trigger',
      'Debounced Edge Trigger',
      registry,
      {
        when: () => Boolean(conditionSource.value),
        then: () => {
          fireCount += 1;
        },
        debounceTime: {seconds: 5},
      },
      {minimumLatency: 0},
      logger,
    );

    edgeTrigger.update(true);
    conditionSource.value = true;
    testContext.mock.timers.tick(3000);
    assert.equal(fireCount, 0);

    // Falling edge before timeout cancels the pending timer.
    conditionSource.value = false;
    testContext.mock.timers.tick(5000);
    assert.equal(fireCount, 0);

    // Rising edge held past debounceTime fires once.
    conditionSource.value = true;
    testContext.mock.timers.tick(5000);
    assert.equal(fireCount, 1);

    // Falling -> rising -> destroy cancels pending timer.
    conditionSource.value = false;
    conditionSource.value = true;
    registry.destroy();
    activeRegistries.pop();
    testContext.mock.timers.tick(10000);
    assert.equal(fireCount, 1);
  });
});

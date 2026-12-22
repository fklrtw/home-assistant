import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import type {API} from './api.js';
import {ComputedEntity} from './entities/computed.js';
import {Entity} from './entity.js';
import {type EntityUpdateEvent, Registry} from './registry.js';

/**
 * Create a {@link Registry} instance backed by a silent logger and a minimal mock API
 * so dependency graph construction and cycle detection can be tested in isolation.
 */
function createTestRegistry(): Registry {
  const mockApi = {
    async sendEntityState() {
      // No-op for unit tests
    },
  } as unknown as API;
  const silentLogger = pino({level: 'silent'});

  return new Registry(mockApi, silentLogger);
}

/**
 * Record the given `dependencyIds` as dependencies of `entityId` on `registry`,
 * triggering `Registry.#buildUpdateMap()` when recording stops.
 *
 * @param registry Registry instance to record dependencies on
 * @param entityId Identifier of the dependent entity
 * @param dependencyIds Identifiers of the entities that `entityId` depends on
 */
function recordEntityDependencies(
  registry: Registry,
  entityId: string,
  dependencyIds: string[],
): void {
  registry.startRecordingDependencies(entityId);

  for (const dependencyId of dependencyIds) {
    registry.recordDependency(dependencyId);
  }

  registry.stopRecordingDependencies(entityId);
}

describe('Registry dependency cycle detection', () => {
  const activeRegistries: Registry[] = [];

  afterEach(() => {
    // Clear background intervals so the test runner exits cleanly after each test.
    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('builds the update map for an acyclic linear dependency chain', () => {
    const registry = createTestRegistry();
    activeRegistries.push(registry);

    recordEntityDependencies(registry, 'computed_first', ['raw_sensor']);
    recordEntityDependencies(registry, 'computed_second', ['computed_first']);

    const updateMap = registry.getUpdateMap();

    assert.deepEqual(updateMap.get('raw_sensor'), new Set(['computed_first']));
    assert.deepEqual(updateMap.get('computed_first'), new Set(['computed_second']));
    assert.equal(updateMap.has('computed_second'), false);
  });

  it('handles deep diamond DAGs in linear time without hitting iteration limits', () => {
    const registry = createTestRegistry();
    activeRegistries.push(registry);

    // 20 diamond layers across 41 nodes create 2^20 distinct paths, which previously
    // exceeded the O(V^2) maxIterations cap in the unvisited BFS.
    const layerCount = 20;

    recordEntityDependencies(registry, 'layer_1_left', ['layer_0']);
    recordEntityDependencies(registry, 'layer_1_right', ['layer_0']);

    for (let layerIndex = 2; layerIndex <= layerCount; layerIndex++) {
      const previousLeftId = `layer_${layerIndex - 1}_left`;
      const previousRightId = `layer_${layerIndex - 1}_right`;

      recordEntityDependencies(registry, `layer_${layerIndex}_left`, [previousLeftId, previousRightId]);
      recordEntityDependencies(registry, `layer_${layerIndex}_right`, [previousLeftId, previousRightId]);
    }

    const updateMap = registry.getUpdateMap();

    assert.deepEqual(updateMap.get('layer_0'), new Set(['layer_1_left', 'layer_1_right']));
    assert.deepEqual(
      updateMap.get(`layer_${layerCount - 1}_left`),
      new Set([`layer_${layerCount}_left`, `layer_${layerCount}_right`]),
    );
  });

  it('detects a direct 2-node cycle and reports the cycle path', () => {
    const registry = createTestRegistry();
    activeRegistries.push(registry);

    recordEntityDependencies(registry, 'entity_alpha', ['entity_beta']);

    assert.throws(
      () => {
        recordEntityDependencies(registry, 'entity_beta', ['entity_alpha']);
      },
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /^Dependency cycle detected:/);
        assert.ok(error.message.includes('entity_alpha'));
        assert.ok(error.message.includes('entity_beta'));
        assert.equal(error.message.includes('Max iterations reached'), false);
        return true;
      },
    );
  });

  it('detects a downstream cycle reachable from an acyclic root without hitting maxIterations', () => {
    const registry = createTestRegistry();
    activeRegistries.push(registry);

    // Insert `root_sensor` into `#updateMap` before `entity_alpha` and `entity_beta`.
    // The previous BFS started from `root_sensor` and spun forever looking for `root_sensor`.
    recordEntityDependencies(registry, 'entity_alpha', ['root_sensor', 'entity_beta']);

    assert.throws(
      () => {
        recordEntityDependencies(registry, 'entity_beta', ['entity_alpha']);
      },
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, 'Dependency cycle detected: entity_alpha -> entity_beta -> entity_alpha.');
        return true;
      },
    );
  });

  it('detects a 3-node cycle and reports the full cycle path', () => {
    const registry = createTestRegistry();
    activeRegistries.push(registry);

    recordEntityDependencies(registry, 'entity_one', ['entity_two']);
    recordEntityDependencies(registry, 'entity_two', ['entity_three']);

    assert.throws(
      () => {
        recordEntityDependencies(registry, 'entity_three', ['entity_one']);
      },
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(
          error.message,
          'Dependency cycle detected: entity_two -> entity_one -> entity_three -> entity_two.',
        );
        return true;
      },
    );
  });
});

describe('Registry re-entrant update deferral and untrackedValue', () => {
  const activeRegistries: Registry[] = [];

  afterEach(() => {
    // Clear background intervals so the test runner exits cleanly after each test.
    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('does not record a spurious dependency when ComputedEntity.update() checks untrackedValue', () => {
    const registry = createTestRegistry();
    const silentLogger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const innerComputedEntity = new ComputedEntity<number>(
      'inner_computed',
      'Inner Computed',
      registry,
      () => 42,
      {minimumLatency: 0},
      silentLogger,
    );

    registry.startRecordingDependencies('outer_entity');
    innerComputedEntity.update();
    registry.stopRecordingDependencies('outer_entity');

    const outerDependencies = registry.getDependencyMap().get('outer_entity');

    assert.ok(outerDependencies instanceof Set);
    assert.equal(outerDependencies.has('inner_computed'), false);
  });

  it('defers updatedEntity() onto the event queue while recording so re-entrant updates cannot create a cycle', async () => {
    const registry = createTestRegistry();
    const silentLogger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const rawSensor = new Entity<number>(
      'raw_sensor',
      'Raw Sensor',
      registry,
      silentLogger,
    );
    rawSensor.value = 1;

    const entityB = new ComputedEntity<number>(
      'entity_b',
      'Entity B',
      registry,
      () => rawSensor.value,
      {minimumLatency: 40},
      silentLogger,
    );

    const entityA = new ComputedEntity<number>(
      'entity_a',
      'Entity A',
      registry,
      () => (entityB.value !== null ? entityB.value * 2 : null),
      {minimumLatency: 0},
      silentLogger,
    );

    const entityD = new ComputedEntity<number>(
      'entity_d',
      'Entity D',
      registry,
      () => (entityA.value ?? 0) + (entityB.value ?? 0),
      {minimumLatency: 0},
      silentLogger,
    );

    registry.initializeComputedEntities();

    assert.equal(entityA.value, 2);
    assert.equal(entityD.value, 3);

    // Update rawSensor while entityB is still inside its 40ms minimumLatency window,
    // leaving entityB dirty with its old cached value (1).
    rawSensor.value = 5;
    entityB.markDirty();

    // Wait for entityB's minimumLatency to elapse so pulling entityB.value recomputes it.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 60);
    });

    // Recompute entityA while entityB is dirty: entityA pulls entityB.value, which recomputes
    // entityB to 5 and calls updatedEntity(entityB) while entityA is still on the recording stack.
    // Deferring updatedEntity() prevents entityD from running mid-recording and polluting entityA.
    entityA.markDirty();

    assert.deepEqual(registry.getDependencyMap().get('entity_a'), new Set(['entity_b']));
    assert.equal(entityA.value, 10);

    // Unpause the event queue and wait for the 250ms interval to drain the deferred entity_updated event.
    registry.unpauseEventQueue();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 320);
    });

    assert.equal(entityD.value, 15);
  });
});

describe('Registry entity update and destroy listeners', () => {
  const activeRegistries: Registry[] = [];

  afterEach(() => {
    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('notifies subscribers with read-only metadata on entity and computed updates and respects unsubscribe', () => {
    const registry = createTestRegistry();
    const silentLogger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const receivedEvents: EntityUpdateEvent[] = [];
    const unsubscribe = registry.onEntityUpdated((event) => {
      receivedEvents.push(event);
    });

    const sourceSensor = new Entity<number>('sensor.room_temperature', 'Room Temperature', registry, silentLogger);
    let computationCount = 0;

    const derivedSensor = new ComputedEntity<number>(
      'haic_room_temperature_doubled',
      'Room Temperature Doubled',
      registry,
      () => {
        computationCount += 1;
        return (sourceSensor.value ?? 0) * 2;
      },
      {minimumLatency: 0},
      silentLogger,
    );

    sourceSensor.value = 21;
    derivedSensor.update();

    assert.equal(computationCount, 1);
    assert.equal(registry.isRecordingDependencies(), false);
    assert.ok(receivedEvents.length >= 2);
    assert.equal(receivedEvents[0]?.id, 'sensor.room_temperature');
    assert.equal(receivedEvents[0]?.value, '21');
    assert.equal(receivedEvents[0]?.isStale, false);
    assert.ok(typeof receivedEvents[0]?.lastUpdated === 'string');

    const derivedEvent = receivedEvents.find((event) => event.id === 'haic_room_temperature_doubled');
    assert.ok(derivedEvent);
    assert.equal(derivedEvent.value, '42');
    assert.equal(derivedEvent.isStale, false);

    const eventCountBeforeUnsubscribe = receivedEvents.length;
    unsubscribe();
    sourceSensor.value = 22;

    assert.equal(receivedEvents.length, eventCountBeforeUnsubscribe);
  });

  it('isolates throwing update listeners from subsequent listeners and downstream propagation', () => {
    const registry = createTestRegistry();
    const silentLogger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const sourceSensor = new Entity<number>('sensor.humidity', 'Humidity', registry, silentLogger);
    const derivedSensor = new ComputedEntity<number>(
      'haic_humidity_plus_one',
      'Humidity Plus One',
      registry,
      () => (sourceSensor.value ?? 0) + 1,
      {minimumLatency: 0},
      silentLogger,
    );

    sourceSensor.value = 40;
    derivedSensor.update();

    const secondaryEvents: EntityUpdateEvent[] = [];

    registry.onEntityUpdated(() => {
      throw new Error('Simulated listener failure');
    });
    registry.onEntityUpdated((event) => {
      secondaryEvents.push(event);
    });

    sourceSensor.value = 45;

    assert.equal(derivedSensor.value, 46);
    assert.ok(secondaryEvents.some((event) => event.id === 'sensor.humidity' && event.value === '45'));
  });

  it('invokes and clears destroy listeners on Registry.destroy()', () => {
    const registry = createTestRegistry();
    let destroyCallCount = 0;

    registry.onDestroy(() => {
      destroyCallCount += 1;
    });

    registry.destroy();
    registry.destroy();

    assert.equal(destroyCallCount, 1);
  });

  it('invokes destroy() on any registered entity implementing Destroyable', () => {
    const registry = createTestRegistry();
    const logger = pino({level: 'silent'});
    let destroyCallCount = 0;

    class DestroyableTestEntity extends Entity<boolean> {
      destroy(): void {
        destroyCallCount += 1;
      }
    }

    new DestroyableTestEntity('haic_destroyable_entity', 'Destroyable Entity', registry, logger);

    registry.destroy();

    assert.equal(destroyCallCount, 1);
  });

  it('invokes Entity.onStateChange hook and honours RegistryOptions virtual/ignored prefixes', async () => {
    const callbacksByEventType = new Map<string, (event: unknown) => void>();
    const mockApi = {
      async sendEntityState() {
        // No-op for unit tests
      },
      async subscribe(callback: (event: unknown) => void, eventType = 'all') {
        callbacksByEventType.set(eventType, callback);
        return () => {
          callbacksByEventType.delete(eventType);
        };
      },
    } as unknown as API;
    const logger = pino({level: 'silent'});
    const registry = new Registry(mockApi, logger, {
      virtualEntityPrefix: 'custom_',
      ignoredEntityPrefixes: ['custom_', 'sensor.custom_'],
    });
    activeRegistries.push(registry);

    let stateChangeCount = 0;
    const customEntity = new Entity<boolean>('binary_sensor.custom_hook', 'Hook Entity', registry, logger);
    customEntity.onStateChange = () => {
      stateChangeCount += 1;
    };

    let structuralReloadReason: string | null = null;
    registry.setOnStructuralReloadNeeded((reason) => {
      structuralReloadReason = reason;
    }, 0);

    await registry.subscribe();
    registry.unpauseEventQueue();

    // Ignored virtual entity_registry_updated event must not schedule a structural reload.
    callbacksByEventType.get('entity_registry_updated')?.({
      data: {action: 'create', entity_id: 'sensor.custom_virtual'},
    });
    assert.equal(structuralReloadReason, null);

    // State change for tracked entity invokes onStateChange hook.
    callbacksByEventType.get('state_changed')?.({
      data: {
        entity_id: 'binary_sensor.custom_hook',
        new_state: {entity_id: 'binary_sensor.custom_hook', state: 'on', attributes: {}},
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(stateChangeCount, 1);
  });
});

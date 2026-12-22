import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import type {API} from './api.js';
import {ComputedEntity} from './entities/computed.js';
import {Entity} from './entity.js';
import {Registry} from './registry.js';
import {isUntracked, runUntracked} from './tracking-scope.js';

/**
 * Create a {@link Registry} backed by a silent logger and no-op API for tracking-scope tests.
 */
function createTestRegistry(): Registry {
  const mockApi = {
    async sendEntityState() {
      // No-op for unit tests
    },
  } as unknown as API;

  return new Registry(mockApi, pino({level: 'silent'}));
}

describe('tracking-scope', () => {
  const activeRegistries: Registry[] = [];

  afterEach(() => {
    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('tracks nested runUntracked calls accurately', () => {
    assert.equal(isUntracked(), false);

    runUntracked(() => {
      assert.equal(isUntracked(), true);

      runUntracked(() => {
        assert.equal(isUntracked(), true);
      });

      assert.equal(isUntracked(), true);
    });

    assert.equal(isUntracked(), false);
  });

  it('restores untracked depth when the callback throws', () => {
    assert.equal(isUntracked(), false);

    assert.throws(() => {
      runUntracked(() => {
        assert.equal(isUntracked(), true);
        throw new Error('boom');
      });
    }, /boom/);

    assert.equal(isUntracked(), false);
  });

  it('suppresses outer dependency recording while allowing a dirty inner ComputedEntity to record its own dependencies', () => {
    const registry = createTestRegistry();
    const logger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const sourceEntity = new Entity<number>('sensor.source', 'Source', registry, logger);
    sourceEntity.value = 10;

    const innerComputed = new ComputedEntity<number>(
      'haic_inner',
      'Inner',
      registry,
      () => {
        const sourceValue = sourceEntity.value;
        return sourceValue === null ? null : sourceValue * 2;
      },
      {minimumLatency: 0},
      logger,
    );

    const outerComputed = new ComputedEntity<number>(
      'haic_outer',
      'Outer',
      registry,
      () => {
        return runUntracked(() => innerComputed.value);
      },
      {minimumLatency: 0},
      logger,
    );

    // Dirty innerComputed is refreshed inside runUntracked(), so it must record its own dependency on sensor.source
    // while outerComputed records no dependency on haic_inner.
    outerComputed.update(true);

    assert.equal(outerComputed.untrackedValue, 20);
    assert.equal(innerComputed.untrackedValue, 20);
    assert.deepEqual(
      Array.from(registry.getDependencyMap().get('haic_inner') ?? []),
      ['sensor.source'],
    );
    assert.deepEqual(
      Array.from(registry.getDependencyMap().get('haic_outer') ?? []),
      [],
    );
    assert.equal(isUntracked(), false);
  });
});

import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {computed, haEntity} from './factories.js';
import {createTestSignalEnvironment, runInTestContext, type TestSignalEnvironment} from '../../test/signal-helpers.js';
import {untracked} from './untracked.js';

describe('untracked', () => {
  const activeEnvironments: TestSignalEnvironment[] = [];

  afterEach(() => {
    while (activeEnvironments.length > 0) {
      activeEnvironments.pop()!.registry.destroy();
    }
  });

  it('works outside runInEntityContext and suppresses dependency recording while refreshing dirty computed signals', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    const {source, inner, outer} = runInTestContext(environment, () => {
      const source = haEntity<number>('sensor.untracked_source', {friendlyName: 'Source'});
      const inner = computed(() => {
        const value = source();
        return value === null ? null : value + 5;
      }, {id: 'haic_untracked_inner', friendlyName: 'Inner', minimumLatency: 0});
      const outer = computed(() => {
        return untracked(() => inner());
      }, {id: 'haic_untracked_outer', friendlyName: 'Outer', minimumLatency: 0});

      return {source, inner, outer};
    });

    // Update outside runInEntityContext
    untracked(() => {
      assert.equal(source(), null);
    });

    environment.registry.getEntity('sensor.untracked_source')!.value = 10;
    assert.equal(outer(), 15);
    assert.equal(inner(), 15);

    assert.deepEqual(Array.from(environment.registry.getDependencyMap().get('haic_untracked_inner') ?? []), [
      'sensor.untracked_source',
    ]);
    assert.deepEqual(Array.from(environment.registry.getDependencyMap().get('haic_untracked_outer') ?? []), []);
  });
});

import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {inspect} from 'node:util';
import {Entity} from '../classes/entity.js';
import {createFacade, entityOf, isSignal} from './facade.js';
import {computed, haEntity} from './factories.js';
import {createTestSignalEnvironment, runInTestContext, type TestSignalEnvironment} from '../../test/signal-helpers.js';
import {untracked} from './untracked.js';

describe('signal facade', () => {
  const activeEnvironments: TestSignalEnvironment[] = [];

  afterEach(() => {
    while (activeEnvironments.length > 0) {
      activeEnvironments.pop()!.registry.destroy();
    }
  });

  it('exposes live metadata, entityOf round-trip, inspect formatting, and is frozen', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    const entity = new Entity<number>('sensor.facade_temp', 'Living Room Temperature', environment.registry, environment.logger, {
      deviceClass: 'temperature',
      unitOfMeasurement: '°C',
    });
    const facade = createFacade(entity);

    assert.equal(isSignal(facade), true);
    assert.equal(isSignal(entity), false);
    assert.equal(isSignal(() => 1), false);
    assert.equal(isSignal(null), false);

    assert.equal(entityOf(facade), entity);
    assert.equal(Object.isFrozen(facade), true);
    assert.equal(facade.id, 'sensor.facade_temp');
    assert.equal(facade.friendlyName, 'Living Room Temperature');
    assert.equal(facade.deviceClass, 'temperature');
    assert.equal(facade.unitOfMeasurement, '°C');
    assert.equal(facade.isStale(), true);
    assert.equal(facade(), null);

    // Function.prototype.name and length remain intact.
    assert.equal(typeof facade.name, 'string');
    assert.equal(facade.length, 0);

    // Metadata getters stay live when entity changes.
    entity.friendlyName = 'Updated Temperature';
    entity.value = 21.5;

    assert.equal(facade.friendlyName, 'Updated Temperature');
    assert.equal(facade.isStale(), false);
    assert.equal(facade(), 21.5);
    assert.equal(facade.state.attributes.deviceClass, 'temperature');
    assert.equal(inspect(facade), 'Signal<sensor.facade_temp: 21.5>');
  });

  it('records dependencies on tracked reads and skips them inside untracked()', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    const {trackedSource, untrackedSource, derived} = runInTestContext(environment, () => {
      const trackedSource = haEntity<number>('sensor.tracked_src', {friendlyName: 'Tracked'});
      const untrackedSource = haEntity<number>('sensor.untracked_src', {friendlyName: 'Untracked'});
      const derived = computed(() => {
        const trackedValue = trackedSource();
        const ignoredValue = untracked(() => untrackedSource());

        if (trackedValue === null) {
          return null;
        }

        return trackedValue + (ignoredValue ?? 0);
      }, {id: 'haic_facade_derived', friendlyName: 'Derived', minimumLatency: 0});

      return {trackedSource, untrackedSource, derived};
    });

    entityOf(trackedSource).value = 10;
    entityOf(untrackedSource).value = 3;

    assert.equal(derived(), 13);
    assert.deepEqual(
      Array.from(environment.registry.getDependencyMap().get('haic_facade_derived') ?? []),
      ['sensor.tracked_src'],
    );
  });
});

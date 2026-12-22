import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {entityOf} from './facade.js';
import {computed, configSignal, effect, haEntity, presetIdentity, trigger} from './factories.js';
import {createTestSignalEnvironment, runInTestContext, type TestSignalEnvironment} from '../../test/signal-helpers.js';

describe('signal factories', () => {
  const activeEnvironments: TestSignalEnvironment[] = [];

  afterEach(() => {
    while (activeEnvironments.length > 0) {
      activeEnvironments.pop()!.registry.destroy();
    }
  });

  it('haEntity registers an entity and forwards options', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    const sensor = runInTestContext(environment, () => {
      return haEntity<number>('sensor.factory_temp', {
        friendlyName: 'Factory Temperature',
        deviceClass: 'temperature',
        unitOfMeasurement: '°C',
      });
    });

    assert.equal(environment.registry.hasEntity('sensor.factory_temp'), true);
    assert.equal(sensor.friendlyName, 'Factory Temperature');
    assert.equal(sensor.deviceClass, 'temperature');
    assert.equal(sensor.unitOfMeasurement, '°C');
    assert.equal(sensor(), null);

    entityOf(sensor).value = 19.5;
    assert.equal(sensor(), 19.5);
  });

  it('configSignal enforces #config_ prefix, returns non-null, and forces downstream updates only on change', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    assert.throws(() => {
      runInTestContext(environment, () => {
        configSignal(1, {id: 'invalid_config', friendlyName: 'Invalid'});
      });
    }, /#config_/);

    let computeCount = 0;

    const {thresholdConfig, derived} = runInTestContext(environment, () => {
      const thresholdConfig = configSignal<number>(20, {
        id: '#config_threshold',
        friendlyName: 'Threshold Config',
      });
      const derived = computed(() => {
        computeCount += 1;
        return thresholdConfig() * 2;
      }, {
        id: 'haic_config_derived',
        friendlyName: 'Config Derived',
        minimumLatency: {hours: 1},
      });

      return {thresholdConfig, derived};
    });

    assert.equal(thresholdConfig(), 20);
    assert.equal(thresholdConfig.isStale(), false);
    assert.equal(derived(), 40);
    assert.equal(computeCount, 1);

    // Setting the same value returns false and does not recompute.
    assert.equal(thresholdConfig.set(20), false);
    assert.equal(computeCount, 1);

    // Setting a new value forces propagation even within minimumLatency.
    assert.equal(thresholdConfig.set(25), true);
    assert.equal(computeCount, 2);
    assert.equal(entityOf(derived).untrackedValue, 50);

    // update() applies the updater function and propagates.
    assert.equal(thresholdConfig.update((currentValue) => currentValue + 5), true);
    assert.equal(thresholdConfig(), 30);
    assert.equal(entityOf(derived).untrackedValue, 60);
  });

  it('computed forwards minimumLatency, stalenessMode, deviceClass, and unitOfMeasurement', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    const {source, derived, neverStale} = runInTestContext(environment, () => {
      const source = haEntity<number>('sensor.computed_source', {friendlyName: 'Computed Source'});
      const derived = computed(() => source(), {
        id: 'haic_computed_derived',
        friendlyName: 'Computed Derived',
        deviceClass: 'humidity',
        unitOfMeasurement: '%',
        minimumLatency: {seconds: 10},
      });
      const neverStale = computed(() => source() ?? 0, {
        id: 'haic_computed_never_stale',
        friendlyName: 'Never Stale',
        stalenessMode: 'never',
      });

      return {source, derived, neverStale};
    });

    assert.equal(derived.deviceClass, 'humidity');
    assert.equal(derived.unitOfMeasurement, '%');

    // Initial evaluation with stale source: 'any-dependency' is stale, 'never' is fresh.
    entityOf(derived).update(true);
    entityOf(neverStale).update(true);
    assert.equal(derived.isStale(), true);
    assert.equal(neverStale.isStale(), false);

    entityOf(source).value = 55;
    entityOf(derived).update(true);
    assert.equal(derived.isStale(), false);
    assert.equal(derived(), 55);
  });

  it('effect() and trigger() return EffectRef handles wired into the Registry', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    let effectRuns = 0;
    let triggerFires = 0;

    const {source, effectRef, triggerRef} = runInTestContext(environment, () => {
      const source = haEntity<boolean>('binary_sensor.factory_trigger', {friendlyName: 'Trigger Source'});
      const effectRef = effect(() => {
        void source();
        effectRuns += 1;
      }, {id: 'haic_factory_effect', friendlyName: 'Factory Effect', minimumLatency: 0});
      const triggerRef = trigger({
        when: () => Boolean(source()),
        then: () => {
          triggerFires += 1;
        },
      }, {id: 'haic_factory_trigger', friendlyName: 'Factory Trigger', minimumLatency: 0});

      return {source, effectRef, triggerRef};
    });

    entityOf(source).value = false;
    entityOf(effectRef).update(true);
    entityOf(triggerRef).update(true);
    assert.equal(effectRuns, 1);
    assert.equal(triggerFires, 0);

    entityOf(source).value = true;
    assert.equal(effectRuns, 2);
    assert.equal(triggerFires, 1);
    assert.equal(triggerRef(), true);

    effectRef.destroy();
    triggerRef.destroy();
    entityOf(source).value = false;
    assert.equal(effectRuns, 2);
    assert.equal(triggerFires, 1);
  });

  it('presetIdentity uses registry.virtualEntityPrefix and respects explicit overrides', () => {
    const defaultEnvironment = createTestSignalEnvironment();
    activeEnvironments.push(defaultEnvironment);

    const prefixedEnvironment = createTestSignalEnvironment({virtualEntityPrefix: 'app_'});
    activeEnvironments.push(prefixedEnvironment);

    const fakeArea = {id: 'living_room', name: 'Living Room'};

    // Unconfigured registry produces unprefixed IDs.
    assert.deepEqual(
      runInTestContext(defaultEnvironment, () => presetIdentity('dew_point_temperature')),
      {id: 'dew_point_temperature', friendlyName: 'dew point temperature'},
    );
    assert.deepEqual(
      runInTestContext(defaultEnvironment, () => presetIdentity('dew_point_temperature'), fakeArea),
      {id: 'living_room_dew_point_temperature', friendlyName: 'Living Room dew point temperature'},
    );

    // Configured registry applies virtualEntityPrefix.
    assert.deepEqual(
      runInTestContext(prefixedEnvironment, () => presetIdentity('dew_point_temperature')),
      {id: 'app_dew_point_temperature', friendlyName: 'dew point temperature'},
    );
    assert.deepEqual(
      runInTestContext(prefixedEnvironment, () => presetIdentity('dew_point_temperature'), fakeArea),
      {id: 'app_living_room_dew_point_temperature', friendlyName: 'Living Room dew point temperature'},
    );

    // Explicit overrides always win.
    assert.deepEqual(
      runInTestContext(
        prefixedEnvironment,
        () => presetIdentity('dew_point_temperature', {id: 'custom_dew_point', friendlyName: 'Custom Dew Point'}),
        fakeArea,
      ),
      {id: 'custom_dew_point', friendlyName: 'Custom Dew Point'},
    );
  });
});

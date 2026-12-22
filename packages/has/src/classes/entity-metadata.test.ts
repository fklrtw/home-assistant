import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {DateTime} from 'luxon';
import pino from 'pino';
import {API} from './api.js';
import {Entity} from './entity.js';
import {computed, effect, haEntity, trigger} from '../signals/factories.js';
import {entityOf} from '../signals/facade.js';
import {createTestSignalEnvironment, runInTestContext, type TestSignalEnvironment} from '../../test/signal-helpers.js';

describe('Entity outbound Home Assistant metadata', () => {
  let environment: TestSignalEnvironment | undefined;

  afterEach(() => {
    environment?.registry.destroy();
    environment = undefined;
  });

  it('emits standard metadata, area info, and snake-cased custom attributes while omitting null standard keys', () => {
    environment = createTestSignalEnvironment();
    const area = {id: 'living_room', name: 'Living Room'};

    const temperatureSignal = runInTestContext(
      environment,
      () =>
        haEntity<number>('haic_living_room_temperature', {
          friendlyName: 'Living Room Temperature',
          deviceClass: 'temperature',
          unitOfMeasurement: '°C',
          stateClass: 'measurement',
          icon: 'mdi:thermometer',
          attributes: {
            customFlag: true,
            ignoredUndefined: undefined,
            explicitNull: null,
          },
        }),
      area,
    );

    entityOf(temperatureSignal).value = 21.5;

    const hassState = entityOf(temperatureSignal).toHassState();
    assert.equal(hassState.state, '21.5');
    assert.equal(hassState.attributes.friendly_name, 'Living Room Temperature');
    assert.equal(hassState.attributes.device_class, 'temperature');
    assert.equal(hassState.attributes.unit_of_measurement, '°C');
    assert.equal(hassState.attributes.state_class, 'measurement');
    assert.equal(hassState.attributes.icon, 'mdi:thermometer');
    assert.equal(hassState.attributes['area_id'], 'living_room');
    assert.equal(hassState.attributes['area_name'], 'Living Room');
    assert.equal(hassState.attributes['custom_flag'], true);
    assert.equal(hassState.attributes['explicit_null'], null);
    assert.equal('ignored_undefined' in hassState.attributes, false);

    // Omitting null standard metadata keys
    const bareEntity = new Entity<number>('bare_entity', 'Bare Entity', environment.registry, environment.logger);
    bareEntity.value = 3;
    const bareState = bareEntity.toHassState();
    assert.equal('device_class' in bareState.attributes, false);
    assert.equal('unit_of_measurement' in bareState.attributes, false);
    assert.equal('state_class' in bareState.attributes, false);
    assert.equal('icon' in bareState.attributes, false);
  });

  it('serializes boolean binary_sensor entities as on/off and routes API.sendEntityState by hassDomain', async () => {
    environment = createTestSignalEnvironment();
    const postedEndpoints: string[] = [];
    const postedBodies: unknown[] = [];

    const api = new API('http://localhost:8123', 'token', {}, pino({level: 'silent'}));
    api.sendRequest = (async (endpoint: string, _method?: string, params?: unknown) => {
      postedEndpoints.push(endpoint);
      postedBodies.push(params);
      return params;
    }) as API['sendRequest'];

    const binaryEntity = new Entity<boolean>(
      'haic_test_trigger',
      'Test Trigger',
      environment.registry,
      environment.logger,
      {hassDomain: 'binary_sensor', icon: (value) => (value ? 'mdi:bullhorn' : 'mdi:bullhorn-outline')},
    );

    binaryEntity.value = true;
    assert.equal(binaryEntity.toHassState().state, 'on');
    assert.equal(binaryEntity.icon, 'mdi:bullhorn');
    await api.sendEntityState(binaryEntity);

    const sensorEntity = new Entity<number>(
      'haic_test_sensor',
      'Test Sensor',
      environment.registry,
      environment.logger,
      {stateClass: 'measurement', icon: 'mdi:gauge'},
    );
    sensorEntity.value = 42;
    await api.sendEntityState(sensorEntity);

    assert.deepEqual(postedEndpoints, [
      'states/binary_sensor.haic_test_trigger',
      'states/sensor.haic_test_sensor',
    ]);
    assert.equal((postedBodies[0] as {state: string}).state, 'on');
    assert.equal((postedBodies[1] as {state: string}).state, '42');
  });

  it('evaluates dynamic icon and attribute resolvers inside an untracked scope', () => {
    environment = createTestSignalEnvironment();

    const helperSignal = runInTestContext(environment!, () =>
      haEntity<string>('sensor.helper_label', {friendlyName: 'Helper Label'}),
    );
    entityOf(helperSignal).value = 'warm';

    const derivedSignal = runInTestContext(environment!, () =>
      computed(
        () => 10,
        {
          id: 'haic_derived',
          friendlyName: 'Derived',
          icon: () => (helperSignal() === 'warm' ? 'mdi:fire' : 'mdi:snowflake'),
          attributes: () => ({mode: helperSignal()}),
        },
      ),
    );

    const observerSignal = runInTestContext(environment!, () =>
      computed(
        () => {
          // Calling toHassState() during another computation must not record helperSignal.
          void entityOf(derivedSignal).toHassState();
          return 1;
        },
        {
          id: 'haic_observer',
          friendlyName: 'Observer',
        },
      ),
    );

    assert.equal(derivedSignal(), 10);
    assert.equal(observerSignal(), 1);
    const observerDependencies = environment.registry.getDependencyMap().get('haic_observer');
    assert.equal(observerDependencies?.has('sensor.helper_label') ?? false, false);
    assert.equal(entityOf(derivedSignal).icon, 'mdi:fire');
    assert.deepEqual(entityOf(derivedSignal).customAttributes, {mode: 'warm'});
  });

  it('notifies registry when dynamic metadata changes even if the computed value is unchanged', () => {
    environment = createTestSignalEnvironment();
    const receivedEvents: Array<{id: string; icon: string | null; attributes: Record<string, unknown>}> = [];

    environment.registry.onEntityUpdated((event) => {
      if (event.id === 'haic_meta_computed') {
        receivedEvents.push({
          id: event.id,
          icon: event.icon,
          attributes: event.attributes,
        });
      }
    });

    const sourceFlag = runInTestContext(environment, () =>
      haEntity<boolean>('sensor.source_flag', {friendlyName: 'Source Flag'}),
    );
    entityOf(sourceFlag).value = false;

    const metaComputed = runInTestContext(environment, () =>
      computed(
        () => {
          void sourceFlag();
          return 0;
        },
        {
          id: 'haic_meta_computed',
          friendlyName: 'Meta Computed',
          icon: () => (sourceFlag() ? 'mdi:window-open-variant' : 'mdi:window-closed-variant'),
          attributes: () => ({isVentilating: Boolean(sourceFlag())}),
        },
      ),
    );

    entityOf(metaComputed).update(true);
    receivedEvents.length = 0;

    entityOf(sourceFlag).value = true;
    entityOf(metaComputed).update(true);

    assert.equal(receivedEvents.length, 1);
    assert.equal(receivedEvents[0]?.icon, 'mdi:window-open-variant');
    assert.deepEqual(receivedEvents[0]?.attributes, {is_ventilating: true});
  });

  it('defaults EffectEntity to deviceClass timestamp and EdgeTrigger to hassDomain binary_sensor', () => {
    environment = createTestSignalEnvironment();

    const effectRef = runInTestContext(environment, () =>
      effect(
        () => {
          // no-op
        },
        {
          id: 'haic_test_effect',
          friendlyName: 'Test Effect',
          icon: 'mdi:play-circle',
        },
      ),
    );

    const triggerRef = runInTestContext(environment, () =>
      trigger(
        {
          when: () => false,
          then: () => {
            // no-op
          },
        },
        {
          id: 'haic_test_edge_trigger',
          friendlyName: 'Test Edge Trigger',
          attributes: {threshold: 0.75},
        },
      ),
    );

    assert.equal(effectRef.hassDomain, 'sensor');
    assert.equal(effectRef.deviceClass, 'timestamp');
    assert.equal(effectRef.icon, 'mdi:play-circle');
    assert.equal(entityOf(effectRef).toHassState().attributes.device_class, 'timestamp');

    assert.equal(triggerRef.hassDomain, 'binary_sensor');
    assert.equal(entityOf(triggerRef).toHassState().attributes['threshold'], 0.75);
    assert.equal(DateTime.isDateTime(entityOf(effectRef).value), true);
  });
});

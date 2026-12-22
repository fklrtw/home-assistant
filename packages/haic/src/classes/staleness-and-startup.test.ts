import {Settings} from 'luxon';
import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {env} from 'node:process';
import pino from 'pino';
import type {AppConfig} from '../config.js';
import {
  type API,
  ComputedEntity,
  Entity,
  type HassArea,
  type HassDevice,
  type HassEntity,
  type HassState,
  Registry,
} from '@fklrtw/has';
import {
  airQualityIndexSensor,
  carbonDioxideSensor,
  entityOf,
  relativeHumiditySensor,
  runInEntityContext,
  temperatureSensor,
} from '../signals/index.js';
import {createIndoorClimateRuntime} from '../features/indoor-climate.js';

const silentLogger = pino({level: 'silent'});

/**
 * Create a baseline valid {@link AppConfig} fixture for staleness and startup tests.
 */
function createConfigFixture(): AppConfig {
  return {
    outdoor_temperature_sensor: 'sensor.outdoor_temperature',
    outdoor_relative_humidity_sensor: 'sensor.outdoor_humidity',
    weather_sensor: null,
    outdoor_air_quality_index_sensor: null,
    next_alarm_sensor: null,
    indoor_target_temperature: 20,
    thermal_resistance: 0.13,
    thermal_transmittance: 1.8,
    carbon_dioxide_problem_threshold: 750,
    carbon_dioxide_critical_threshold: 2000,
    relative_humidity_problem_threshold: 60,
    relative_humidity_critical_threshold: 75,
    minimum_ventilation_duration: 5,
    ventilation_recency_inhibition_hours: 6,
    ventilation_enforcement_hours: 24,
    exclude_rooms: [],
    rooms_unaffected_by_bad_weather: [],
    room_overrides: [],
    notification_script: null,
    notification_schedule: null,
    notification_cooldown: 15,
    announcement_triggers: [],
    api_minimum_queue_delay: 0,
  };
}

/**
 * Create a mock {@link API} that supports event subscription dispatch and
 * customizable responses for `Home.init()` registry and state queries.
 */
function createMockApi(
  appConfig: AppConfig,
  fixtures: {
    areas?: HassArea[];
    devices?: HassDevice[];
    entities?: HassEntity[];
    states?: HassState[];
  } = {},
) {
  const listenersByEventType = new Map<string, Set<(event: unknown) => void>>();

  let statesOverride: HassState[] | null = null;

  const mockApi = {
    appConfig,
    async subscribe(callback: (event: unknown) => void, eventType = 'all') {
      if (!listenersByEventType.has(eventType)) {
        listenersByEventType.set(eventType, new Set());
      }
      listenersByEventType.get(eventType)!.add(callback);

      return () => {
        listenersByEventType.get(eventType)?.delete(callback);
      };
    },
    async sendEntityState() {
      return undefined;
    },
    async sendMessage(message: {type?: string}) {
      if (message.type === 'config/area_registry/list') {
        return fixtures.areas ?? [];
      }
      if (message.type === 'config/device_registry/list') {
        return fixtures.devices ?? [];
      }
      if (message.type === 'config/entity_registry/list') {
        return fixtures.entities ?? [];
      }
      return [];
    },
    async sendRequest(endpoint: string) {
      if (endpoint === 'states') {
        return statesOverride ?? fixtures.states ?? [];
      }
      return [];
    },
  } as unknown as API;

  function setStates(nextStates: HassState[]) {
    statesOverride = nextStates;
  }

  function emitEvent(eventType: string, payload: unknown) {
    const callbacks = listenersByEventType.get(eventType);
    if (!callbacks) {
      return;
    }
    for (const callback of callbacks) {
      callback(payload);
    }
  }

  return {mockApi, emitEvent, setStates};
}

describe('Staleness handling, state_reported, and Mold Risk startup', () => {
  const activeRegistries: Registry[] = [];
  const defaultLuxonNow = Settings.now;

  afterEach(() => {
    Settings.now = defaultLuxonNow;

    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('refreshes #lastUpdate via refreshReportedStates without redundant recomputations and recovers stale dependents', async () => {
    let currentTimeMillis = new Date('2026-12-09T12:00:00.000Z').getTime();
    Settings.now = () => currentTimeMillis;

    const {mockApi, setStates} = createMockApi(createConfigFixture());
    const registry = new Registry(mockApi, silentLogger);
    activeRegistries.push(registry);

    const humiditySensor = new Entity<number>(
      'sensor.office_humidity',
      'Office humidity',
      registry,
      silentLogger,
      {stalenessThreshold: {minutes: 30}},
    );
    humiditySensor.value = 55;

    let computeCount = 0;
    const derivedSensor = new ComputedEntity<number>(
      'haic_office_derived',
      'Office derived',
      registry,
      () => {
        computeCount += 1;
        return humiditySensor.value !== null ? humiditySensor.value * 2 : null;
      },
      {minimumLatency: 0},
      silentLogger,
    );

    registry.initializeComputedEntities();
    registry.unpauseEventQueue();

    assert.equal(derivedSensor.value, 110);
    assert.equal(computeCount, 1);

    // Advance 20 minutes (still fresh): refreshReportedStates updates timestamp without recomputing.
    currentTimeMillis += 20 * 60 * 1000;
    setStates([
      {
        entity_id: 'sensor.office_humidity',
        state: '55',
        attributes: {},
        last_reported: new Date(currentTimeMillis).toISOString(),
      },
    ]);
    await registry.refreshReportedStates();

    assert.equal(humiditySensor.isStale(), false);
    assert.equal(computeCount, 1);

    // Advance another 35 minutes without newer reports: sensor becomes stale, derived becomes stale & null.
    currentTimeMillis += 35 * 60 * 1000;
    assert.equal(humiditySensor.isStale(), true);
    assert.equal(derivedSensor.isStale(), true);
    assert.equal(derivedSensor.value, null);

    // Unavailable state with a newer timestamp must NOT mark the sensor fresh.
    setStates([
      {
        entity_id: 'sensor.office_humidity',
        state: 'unavailable',
        attributes: {},
        last_reported: new Date(currentTimeMillis).toISOString(),
      },
    ]);
    await registry.refreshReportedStates();
    assert.equal(humiditySensor.isStale(), true);

    // A valid state with a fresh last_reported timestamp must mark the sensor fresh and recover dependents.
    setStates([
      {
        entity_id: 'sensor.office_humidity',
        state: '55',
        attributes: {},
        last_reported: new Date(currentTimeMillis).toISOString(),
      },
    ]);
    await registry.refreshReportedStates();

    assert.equal(humiditySensor.isStale(), false);
    assert.equal(derivedSensor.isStale(), false);
    assert.equal(derivedSensor.value, 110);
  });

  it('uses a 12-hour staleness threshold on RH, Temperature, CO2, and AQI sensors', () => {
    let currentTimeMillis = new Date('2026-12-09T12:00:00.000Z').getTime();
    Settings.now = () => currentTimeMillis;

    const {mockApi} = createMockApi(createConfigFixture());
    const registry = new Registry(mockApi, silentLogger);
    activeRegistries.push(registry);

    const {rhSensor, tempSensor, co2Sensor, aqiSensor} = runInEntityContext(
      {registry, logger: silentLogger},
      () => ({
        rhSensor: relativeHumiditySensor('sensor.rh', {friendlyName: 'RH'}),
        tempSensor: temperatureSensor('sensor.temp', {friendlyName: 'Temp'}),
        co2Sensor: carbonDioxideSensor('sensor.co2', {friendlyName: 'CO2'}),
        aqiSensor: airQualityIndexSensor('sensor.aqi', {friendlyName: 'AQI'}),
      }),
    );

    entityOf(rhSensor).value = 50;
    entityOf(tempSensor).value = 21;
    entityOf(co2Sensor).value = 600;
    entityOf(aqiSensor).value = 20;

    // At 11 hours, none of the sensors should be stale.
    currentTimeMillis += 11 * 60 * 60 * 1000;
    assert.equal(rhSensor.isStale(), false);
    assert.equal(tempSensor.isStale(), false);
    assert.equal(co2Sensor.isStale(), false);
    assert.equal(aqiSensor.isStale(), false);

    // At 12 hours + 1 second, all four sensors should be stale.
    currentTimeMillis += 60 * 60 * 1000 + 1000;
    assert.equal(rhSensor.isStale(), true);
    assert.equal(tempSensor.isStale(), true);
    assert.equal(co2Sensor.isStale(), true);
    assert.equal(aqiSensor.isStale(), true);
  });

  it('derives ComputedEntity staleness from upstream dependencies instead of a 2h timer', () => {
    let currentTimeMillis = new Date('2026-12-09T12:00:00.000Z').getTime();
    Settings.now = () => currentTimeMillis;

    const {mockApi} = createMockApi(createConfigFixture());
    const registry = new Registry(mockApi, silentLogger);
    activeRegistries.push(registry);

    const rootSensor = runInEntityContext({registry, logger: silentLogger}, () =>
      relativeHumiditySensor('sensor.room_rh', {friendlyName: 'Room RH'}));
    entityOf(rootSensor).value = 55;

    const computedSensor = new ComputedEntity<number>(
      'haic_room_computed',
      'Room computed',
      registry,
      () => {
        const rootValue = rootSensor();
        return rootValue !== null ? rootValue + 1 : null;
      },
      {minimumLatency: 0},
      silentLogger,
    );

    const downstreamComputed = new ComputedEntity<number>(
      'haic_room_downstream',
      'Room downstream',
      registry,
      () => (computedSensor.value !== null ? computedSensor.value * 2 : null),
      {minimumLatency: 0},
      silentLogger,
    );

    registry.initializeComputedEntities();

    assert.equal(computedSensor.value, 56);
    assert.equal(downstreamComputed.value, 112);

    // Advance 5 hours (well past the old 2-hour computed staleness threshold):
    // because rootSensor (12h threshold) is still fresh, computed sensors stay fresh.
    currentTimeMillis += 5 * 60 * 60 * 1000;
    assert.equal(rootSensor.isStale(), false);
    assert.equal(computedSensor.isStale(), false);
    assert.equal(downstreamComputed.isStale(), false);
    assert.equal(downstreamComputed.value, 112);

    // Advance past 12 hours: rootSensor goes stale, which propagates staleness through the DAG.
    currentTimeMillis += 7 * 60 * 60 * 1000 + 1000;
    assert.equal(rootSensor.isStale(), true);
    assert.equal(computedSensor.isStale(), true);
    assert.equal(downstreamComputed.isStale(), true);
    assert.equal(downstreamComputed.value, null);

    // Refreshing rootSensor recovers the entire chain.
    entityOf(rootSensor).markReported();
    assert.equal(computedSensor.isStale(), false);
    assert.equal(downstreamComputed.isStale(), false);
    assert.equal(downstreamComputed.value, 112);
  });

  it('computes WallSurfaceTemperature, MoldRisk, and VentilationNecessity immediately on Home.init() and tolerates a stale optional sensor', async () => {
    let currentTimeMillis = new Date('2026-12-09T12:00:00.000Z').getTime();
    Settings.now = () => currentTimeMillis;

    const previousSupervisorToken = env.SUPERVISOR_TOKEN;
    env.SUPERVISOR_TOKEN = 'test-supervisor-token';

    try {
      const config = createConfigFixture();
      const areas: HassArea[] = [
        {
          area_id: 'living_room',
          name: 'Living Room',
          aliases: [],
          floor_id: 'ground',
          humidity_entity_id: 'sensor.living_room_humidity',
          temperature_entity_id: 'sensor.living_room_temperature',
          icon: '',
          labels: [],
          picture: null,
          created_at: 0,
          modified_at: 0,
        },
      ];
      const devices: HassDevice[] = [
        {
          id: 'device_co2',
          area_id: 'living_room',
          configuration_url: null,
          config_entries: [],
          config_entries_subentries: {},
          config_entry_id: 'ce_1',
          config_subentry_id: null,
          connections: [],
          created_at: 0,
          disabled_by: null,
          entry_type: 'service',
          hw_version: null,
          identifiers: [],
          labels: [],
          manufacturer: 'Generic',
          model: 'CO2',
          model_id: null,
          modified_at: 0,
          name_by_user: null,
          name: 'Living Room CO2',
          next_name_part: null,
          parent_device_id: null,
          primary_config_entry: 'ce_1',
          serial_number: null,
          sw_version: null,
          via_device_id: null,
        },
      ];
      const entities: HassEntity[] = [
        {
          id: 'e_out_t',
          entity_id: 'sensor.outdoor_temperature',
          area_id: null,
          categories: {},
          config_entry_id: null,
          config_subentry_id: null,
          created_at: 0,
          device_id: null,
          disabled_by: null,
          entity_category: null,
          has_entity_name: false,
          hidden_by: null,
          icon: null,
          labels: [],
          modified_at: 0,
          name: 'Outdoor Temperature',
          next_name_part: null,
          options: {conversation: {should_expose: false}, 'cloud.google_assistant': {should_expose: false}},
          original_name: null,
          platform: 'test',
          translation_key: null,
          unique_id: null,
        },
        {
          id: 'e_out_rh',
          entity_id: 'sensor.outdoor_humidity',
          area_id: null,
          categories: {},
          config_entry_id: null,
          config_subentry_id: null,
          created_at: 0,
          device_id: null,
          disabled_by: null,
          entity_category: null,
          has_entity_name: false,
          hidden_by: null,
          icon: null,
          labels: [],
          modified_at: 0,
          name: 'Outdoor Humidity',
          next_name_part: null,
          options: {conversation: {should_expose: false}, 'cloud.google_assistant': {should_expose: false}},
          original_name: null,
          platform: 'test',
          translation_key: null,
          unique_id: null,
        },
        {
          id: 'e_lr_t',
          entity_id: 'sensor.living_room_temperature',
          area_id: 'living_room',
          categories: {},
          config_entry_id: null,
          config_subentry_id: null,
          created_at: 0,
          device_id: null,
          disabled_by: null,
          entity_category: null,
          has_entity_name: false,
          hidden_by: null,
          icon: null,
          labels: [],
          modified_at: 0,
          name: 'Living Room Temperature',
          next_name_part: null,
          options: {conversation: {should_expose: false}, 'cloud.google_assistant': {should_expose: false}},
          original_name: null,
          platform: 'test',
          translation_key: null,
          unique_id: null,
        },
        {
          id: 'e_lr_rh',
          entity_id: 'sensor.living_room_humidity',
          area_id: 'living_room',
          categories: {},
          config_entry_id: null,
          config_subentry_id: null,
          created_at: 0,
          device_id: null,
          disabled_by: null,
          entity_category: null,
          has_entity_name: false,
          hidden_by: null,
          icon: null,
          labels: [],
          modified_at: 0,
          name: 'Living Room Humidity',
          next_name_part: null,
          options: {conversation: {should_expose: false}, 'cloud.google_assistant': {should_expose: false}},
          original_name: null,
          platform: 'test',
          translation_key: null,
          unique_id: null,
        },
        {
          id: 'e_lr_co2',
          entity_id: 'sensor.living_room_co2',
          area_id: 'living_room',
          categories: {},
          config_entry_id: null,
          config_subentry_id: null,
          created_at: 0,
          device_id: 'device_co2',
          disabled_by: null,
          entity_category: null,
          has_entity_name: false,
          hidden_by: null,
          icon: null,
          labels: [],
          modified_at: 0,
          name: 'Living Room CO2',
          next_name_part: null,
          options: {conversation: {should_expose: false}, 'cloud.google_assistant': {should_expose: false}},
          original_name: null,
          platform: 'test',
          translation_key: null,
          unique_id: null,
        },
      ];
      const states: HassState[] = [
        {entity_id: 'sensor.outdoor_temperature', state: '0', attributes: {device_class: 'temperature', unit_of_measurement: '°C'}},
        {entity_id: 'sensor.outdoor_humidity', state: '80', attributes: {device_class: 'humidity', unit_of_measurement: '%'}},
        {entity_id: 'sensor.living_room_temperature', state: '20', attributes: {device_class: 'temperature', unit_of_measurement: '°C'}},
        {entity_id: 'sensor.living_room_humidity', state: '70', attributes: {device_class: 'humidity', unit_of_measurement: '%'}},
        {entity_id: 'sensor.living_room_co2', state: '600', attributes: {device_class: 'carbon_dioxide', unit_of_measurement: 'ppm'}},
      ];

      const {mockApi} = createMockApi(config, {areas, devices, entities, states});
      const runtime = createIndoorClimateRuntime(config, mockApi, silentLogger);
      const home = runtime.home;
      activeRegistries.push(home.registry);

      await home.init();

      const livingRoom = runtime.climate.area('living_room');
      assert.ok(livingRoom);
      assert.ok(livingRoom.outerWallsInnerSurfaceTemperatureSensor);
      assert.ok(livingRoom.moldRiskSensor);

      // Immediately after startup (no 30s wait), wall surface temperature and mold risk are computed.
      assert.notEqual(entityOf(livingRoom.outerWallsInnerSurfaceTemperatureSensor).untrackedValue, null);
      assert.notEqual(entityOf(livingRoom.moldRiskSensor).untrackedValue, null);

      // MoldRiskSensor is registered inside VentilationNecessitySensor.sensors and contributes to its value.
      assert.equal(livingRoom.ventilationNecessitySensor.sensors.includes(livingRoom.moldRiskSensor), true);
      const initialNecessity = entityOf(livingRoom.ventilationNecessitySensor).untrackedValue;
      assert.notEqual(initialNecessity, null);

      // Advance 13 hours while refreshing all sensors except CO2:
      // CO2 becomes stale, but VentilationNecessitySensor (stalenessMode: 'never') stays non-stale and valid.
      currentTimeMillis += 13 * 60 * 60 * 1000;
      entityOf(runtime.climate.home.outdoorTemperatureSensor).markReported();
      entityOf(runtime.climate.home.outdoorRelativeHumiditySensor).markReported();
      entityOf(livingRoom.temperatureSensor!).markReported();
      entityOf(livingRoom.relativeHumiditySensor!).markReported();

      assert.equal(livingRoom.carbonDioxideSensor!.isStale(), true);
      assert.equal(livingRoom.ventilationNecessitySensor.isStale(), false);
      assert.notEqual(livingRoom.ventilationNecessitySensor(), null);

      home.destroy();
    } finally {
      if (typeof previousSupervisorToken === 'undefined') {
        delete env.SUPERVISOR_TOKEN;
      } else {
        env.SUPERVISOR_TOKEN = previousSupervisorToken;
      }
    }
  });
});

import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import type {API, ComputedEntity, HassArea} from '@fklrtw/has';
import type {AppConfig} from '../../../config.js';
import {computed, entityOf, runInEntityContext, weatherSensor as createWeatherSensor} from '../../../signals/index.js';
import type {IndoorClimateHome} from '../../../features/indoor-climate.js';
import {createTestIndoorClimateArea, createTestIndoorClimateHome} from '../../../../test/feature-helpers.js';
import {ventilationWindowSensor as createVentilationWindowSensor} from '../ventilation-window-sensor.js';

/**
 * Create a baseline {@link AppConfig} fixture for {@link VentilationNecessitySensor} tests.
 *
 * @returns Valid {@link AppConfig} object.
 */
function createTestConfig(): AppConfig {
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
 * Create a {@link VentilationNecessitySensor} test context with controllable synthetic sub-sensors,
 * a window sensor, and an optional weather sensor.
 *
 * @returns Context containing `home`, `area`, `windowSensor`, `weatherSensor`, and `necessitySensor`.
 */
function createVentilationNecessityTestContext(activeHomes: IndoorClimateHome[]) {
  const logger = pino({level: 'silent'});
  const appConfig = createTestConfig();
  const mockApi = {
    appConfig,
    async sendAnnouncement() {
      return undefined;
    },
    async sendEntityState() {
      return undefined;
    },
  } as unknown as API;

  const home = createTestIndoorClimateHome(appConfig, mockApi, logger);
  activeHomes.push(home);
  const weatherSensor = runInEntityContext({registry: home.registry, logger}, () =>
    createWeatherSensor('weather.home', {friendlyName: 'Home Weather'}));
  entityOf(weatherSensor).value = 'cloudy';
  home.weatherSensor = weatherSensor;

  const hassArea: HassArea = {
    area_id: 'bedroom',
    name: 'Bedroom',
    aliases: [],
    floor_id: 'first_floor',
    humidity_entity_id: null,
    temperature_entity_id: null,
    icon: 'mdi:bed',
    labels: [],
    picture: null,
    created_at: 0,
    modified_at: 0,
  };

  const area = createTestIndoorClimateArea(hassArea, home, logger);
  const windowSensor = runInEntityContext({registry: home.registry, logger, area}, () =>
    createVentilationWindowSensor('binary_sensor.bedroom_window', area, {friendlyName: 'Bedroom Window'}));
  entityOf(windowSensor).value = false;
  area.windowSensors.push(windowSensor);

  const necessitySensor = area.ventilationNecessitySensor;

  let syntheticPositiveValue = 0;
  let syntheticNegativeValue = 0;

  const {positiveStubSensor, negativeStubSensor} = runInEntityContext({registry: home.registry, logger, area}, () => ({
    positiveStubSensor: computed(() => syntheticPositiveValue, {id: 'haic_bedroom_test_positive', friendlyName: 'Test Positive'}),
    negativeStubSensor: computed(() => syntheticNegativeValue, {id: 'haic_bedroom_test_negative', friendlyName: 'Test Negative'}),
  }));

  // Replace sub-sensors with controlled stubs plus the real badWeatherSensor so arithmetic
  // and window-state clamping can be tested deterministically.
  entityOf(necessitySensor).sensors = [
    positiveStubSensor,
    negativeStubSensor,
    necessitySensor.badWeatherSensor,
  ];

  const setPressures = (positive: number, negative: number) => {
    syntheticPositiveValue = positive;
    syntheticNegativeValue = negative;
    entityOf(positiveStubSensor).update(true);
    entityOf(negativeStubSensor).update(true);
    (entityOf(necessitySensor.badWeatherSensor) as ComputedEntity<number>).update(true);
    entityOf(necessitySensor).update(true);
  };

  return {
    home,
    area,
    windowSensor,
    weatherSensor,
    necessitySensor,
    setPressures,
  };
}

describe('VentilationNecessitySensor', () => {
  const activeHomes: IndoorClimateHome[] = [];

  afterEach(() => {
    while (activeHomes.length > 0) {
      activeHomes.pop()!.home.destroy();
    }
  });

  it('clamps closed-window net necessity to [0, 1] even when negative inhibitors dominate', () => {
    const {windowSensor, necessitySensor, setPressures} = createVentilationNecessityTestContext(activeHomes);

    entityOf(windowSensor).value = false;

    setPressures(0.4, -0.8);
    assert.equal(necessitySensor(), 0);
    assert.equal(Object.is(necessitySensor(), 0), true);

    setPressures(0.7, -0.2);
    assert.equal(necessitySensor(), 0.5);
  });

  it('clamps open-window net necessity to [-1, 0] while letting positive pressure delay closure', () => {
    const {windowSensor, necessitySensor, setPressures} = createVentilationNecessityTestContext(activeHomes);

    entityOf(windowSensor).value = true;

    // Positive indoor air pressure exceeds negative duration pressure -> clamped to 0 instead of positive.
    setPressures(0.8, -0.2);
    assert.equal(necessitySensor(), 0);
    assert.equal(Object.is(necessitySensor(), 0), true);

    // Negative duration pressure overcomes positive pressure -> smooth negative transition.
    setPressures(0.3, -0.5);
    assert.equal(necessitySensor(), -0.2);
  });

  it('applies bad weather (-0.5) in normal arithmetic for both open and closed windows', () => {
    const {windowSensor, weatherSensor, necessitySensor, setPressures} = createVentilationNecessityTestContext(activeHomes);

    entityOf(weatherSensor).value = 'rainy';

    // Closed window: 0.7 - 0.5 = 0.2.
    entityOf(windowSensor).value = false;
    setPressures(0.7, 0);
    assert.equal(necessitySensor(), 0.2);

    // Open window: 0.2 - 0.5 = -0.3.
    entityOf(windowSensor).value = true;
    setPressures(0.2, 0);
    assert.equal(necessitySensor(), -0.3);
  });

  it('short-circuits to -1 on very bad weather only when ventilating, and clamps to [0, 1] when closed', () => {
    const {windowSensor, weatherSensor, necessitySensor, setPressures} = createVentilationNecessityTestContext(activeHomes);

    entityOf(weatherSensor).value = 'lightning-rainy';

    // Closed window: -1 participates in normal arithmetic (0.9 - 1.0 = -0.1) and clamps to 0.
    entityOf(windowSensor).value = false;
    setPressures(0.9, 0);
    assert.equal(necessitySensor(), 0);

    // Open window: emergency storm override immediately returns -1 regardless of high positive pressure.
    entityOf(windowSensor).value = true;
    setPressures(0.9, 0);
    assert.equal(necessitySensor(), -1);
  });
});

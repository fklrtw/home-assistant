import assert from 'node:assert/strict';
import {DateTime} from 'luxon';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import type {API, HassArea, HassState} from '@fklrtw/has';
import type {AppConfig} from '../../../../config.js';
import {entityOf, runInEntityContext, type Signal} from '../../../../signals/index.js';
import type {IndoorClimateHome} from '../../../../features/indoor-climate.js';
import {createTestIndoorClimateArea, createTestIndoorClimateHome} from '../../../../../test/feature-helpers.js';
import {ventilationWindowSensor as createVentilationWindowSensor, type VentilationWindowSignal} from '../../ventilation-window-sensor.js';
import {VentilationEvent} from '../../../ventilation/ventilation-event.js';
import {
  calculateVentilationNecessityDueToTimeSinceLastVentilation,
  VentilationNecessityDueToTimeSinceLastVentilation,
} from './time-since-last-ventilation.js';

/**
 * Create a baseline {@link AppConfig} fixture for time-since-last-ventilation tests.
 *
 * @param overrides - Optional overrides for ventilation timing configuration fields.
 * @returns Valid {@link AppConfig} object.
 */
function createTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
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
    ...overrides,
  };
}

/**
 * Create a {@link Home} and {@link Area} test context with an optional window sensor.
 *
 * @param includeWindowSensor - Whether to register a window sensor on the area.
 * @param configOverrides - Optional overrides for {@link AppConfig}.
 * @returns Context containing `home`, `area`, and optional `windowSensor`.
 */
function createTimeSinceLastVentilationContext(
  activeHomes: IndoorClimateHome[],
  includeWindowSensor: boolean,
  configOverrides: Partial<AppConfig> = {},
) {
  const logger = pino({level: 'silent'});
  const appConfig = createTestConfig(configOverrides);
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
  const hassArea: HassArea = {
    area_id: 'office',
    name: 'Office',
    aliases: [],
    floor_id: 'ground_floor',
    humidity_entity_id: null,
    temperature_entity_id: null,
    icon: 'mdi:desk',
    labels: [],
    picture: null,
    created_at: 0,
    modified_at: 0,
  };

  const area = createTestIndoorClimateArea(hassArea, home, logger);

  let windowSensor: VentilationWindowSignal | null = null;
  if (includeWindowSensor) {
    windowSensor = runInEntityContext({registry: home.registry, logger, area}, () =>
      createVentilationWindowSensor('binary_sensor.office_window', area, {friendlyName: 'Office Window'}));
    entityOf(windowSensor).value = false;
    area.windowSensors.push(windowSensor);
  }

  const sensor = area.ventilationNecessitySensor.sensors.find(
    (candidate): candidate is Signal<number, VentilationNecessityDueToTimeSinceLastVentilation> =>
      entityOf(candidate) instanceof VentilationNecessityDueToTimeSinceLastVentilation,
  )!;

  return {home, area, windowSensor, sensor};
}

describe('calculateVentilationNecessityDueToTimeSinceLastVentilation', () => {
  it('evaluates the piecewise-quadratic curve across inhibition and promotion phases', () => {
    const testCases: Array<{elapsedHours: number; expected: number}> = [
      {elapsedHours: -1, expected: -1},
      {elapsedHours: 0, expected: -1},
      {elapsedHours: 1, expected: -0.694},
      {elapsedHours: 2, expected: -0.444},
      {elapsedHours: 3, expected: -0.25},
      {elapsedHours: 6, expected: 0},
      {elapsedHours: 12, expected: 0.111},
      {elapsedHours: 15, expected: 0.25},
      {elapsedHours: 18, expected: 0.444},
      {elapsedHours: 24, expected: 1},
      {elapsedHours: 30, expected: 1},
    ];

    for (const {elapsedHours, expected} of testCases) {
      const actual = calculateVentilationNecessityDueToTimeSinceLastVentilation(elapsedHours, 6, 24);
      assert.equal(actual, expected, `Expected ${expected} at ${elapsedHours}h, got ${actual}`);
    }

    // Ensure 6h returns +0 and never -0.
    const valueAtBoundary = calculateVentilationNecessityDueToTimeSinceLastVentilation(6, 6, 24);
    assert.equal(Object.is(valueAtBoundary, 0), true);
  });

  it('supports zero recency inhibition hours without division by zero', () => {
    assert.equal(calculateVentilationNecessityDueToTimeSinceLastVentilation(0, 0, 24), 0);
    assert.equal(calculateVentilationNecessityDueToTimeSinceLastVentilation(12, 0, 24), 0.25);
    assert.equal(calculateVentilationNecessityDueToTimeSinceLastVentilation(24, 0, 24), 1);
  });
});

describe('VentilationNecessityDueToTimeSinceLastVentilation', () => {
  const activeHomes: IndoorClimateHome[] = [];

  afterEach(() => {
    while (activeHomes.length > 0) {
      activeHomes.pop()!.home.destroy();
    }
  });

  it('returns 0 when the area is currently ventilating', () => {
    const {windowSensor, sensor} = createTimeSinceLastVentilationContext(activeHomes, true);

    entityOf(windowSensor!).value = true;
    entityOf(sensor).update(true);

    assert.equal(sensor(), 0);
  });

  it('returns 0 when the area has no window sensors', () => {
    const {sensor} = createTimeSinceLastVentilationContext(activeHomes, false);

    entityOf(sensor).update(true);

    assert.equal(sensor(), 0);
  });

  it('returns 1 when the area has window sensors and no interval exceeds minimum_ventilation_duration', () => {
    const {home, area, windowSensor, sensor} = createTimeSinceLastVentilationContext(activeHomes, true);

    const baseTime = DateTime.fromISO('2026-12-09T12:00:00.000Z');
    entityOf(home.timeSensor).value = baseTime;

    // Add a closed interval of exactly 5 minutes (must NOT qualify under strict `> 5`).
    const openTimestamp = baseTime.minus({minutes: 35}).toISO()!;
    const closeTimestamp = baseTime.minus({minutes: 30}).toISO()!;
    const createWindowState = (isOpen: boolean, timestampIso: string): HassState => ({
      entity_id: windowSensor!.id,
      state: isOpen ? 'on' : 'off',
      attributes: {},
      last_changed: timestampIso,
      last_reported: timestampIso,
      last_updated: timestampIso,
      context: {id: 'test', parent_id: null, user_id: null},
    });
    area.addVentilationEvent(new VentilationEvent(entityOf(windowSensor!), createWindowState(true, openTimestamp)));
    area.addVentilationEvent(new VentilationEvent(entityOf(windowSensor!), createWindowState(false, closeTimestamp)));

    entityOf(sensor).update(true);

    assert.equal(sensor(), 1);
  });

  it('matches intervals strictly longer than minimum_ventilation_duration and reacts to config updates', () => {
    const {home, area, windowSensor, sensor} = createTimeSinceLastVentilationContext(activeHomes, true);

    const baseTime = DateTime.fromISO('2026-12-09T15:00:00.000Z');
    entityOf(home.timeSensor).value = baseTime;

    // 5.1-minute interval ending 3 hours ago.
    const intervalEnd = baseTime.minus({hours: 3});
    const intervalStart = intervalEnd.minus({minutes: 5.1});
    const createWindowState = (isOpen: boolean, timestampIso: string): HassState => ({
      entity_id: windowSensor!.id,
      state: isOpen ? 'on' : 'off',
      attributes: {},
      last_changed: timestampIso,
      last_reported: timestampIso,
      last_updated: timestampIso,
      context: {id: 'test', parent_id: null, user_id: null},
    });
    area.addVentilationEvent(new VentilationEvent(entityOf(windowSensor!), createWindowState(true, intervalStart.toISO()!)));
    area.addVentilationEvent(new VentilationEvent(entityOf(windowSensor!), createWindowState(false, intervalEnd.toISO()!)));

    entityOf(sensor).update(true);

    // At 3h with 6h inhibition: -(1 - 3/6)^2 = -0.25.
    assert.equal(sensor(), -0.25);

    // Lowering minimum_ventilation_duration still matches, while changing inhibition hours to 3h shifts 3h to 0.
    home.applyReactiveConfig(createTestConfig({
      ventilation_recency_inhibition_hours: 3,
      ventilation_enforcement_hours: 15,
    }));
    entityOf(sensor).update(true);
    assert.equal(sensor(), 0);

    // Raising minimum_ventilation_duration to 10 minutes disqualifies the 5.1-minute interval -> overdue (1).
    home.applyReactiveConfig(createTestConfig({
      minimum_ventilation_duration: 10,
      ventilation_recency_inhibition_hours: 3,
      ventilation_enforcement_hours: 15,
    }));
    entityOf(sensor).update(true);
    assert.equal(sensor(), 1);
  });
});

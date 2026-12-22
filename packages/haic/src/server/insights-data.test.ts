import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {DateTime, Interval} from 'luxon';
import type {IndoorClimateArea, IndoorClimateHome} from '../features/indoor-climate.js';
import {createFacade, type Entity, type HassState, type ValueType} from '@fklrtw/has';
import {
  buildAreaInsightsHistoryFromStates,
  buildInsightsLiveSnapshot,
  computeBridgedPreheatIntervals,
  describeNecessityFactor,
  toHomeAssistantEntityId,
} from './insights-data.js';

/**
 * Create a minimal {@link Signal} facade whose `.value` getter throws if called, verifying
 * that Insights snapshot builders strictly read `entityOf(signal).untrackedValue`.
 */
function createUntrackedEntityStub<
  VALUE_TYPE extends ValueType,
  EXTENSIONS extends Record<string, unknown> = Record<never, never>,
>(
  id: string,
  untrackedValue: VALUE_TYPE | null,
  extensions?: EXTENSIONS,
  entityProperties?: Record<string, unknown>,
) {
  const entityStub = {
    id,
    untrackedValue,
    ...entityProperties,
  };
  Object.defineProperty(entityStub, 'value', {
    enumerable: false,
    get(): VALUE_TYPE | null {
      throw new Error(`Unexpected tracked .value read on ${id}`);
    },
  });
  return createFacade(entityStub as unknown as Entity<VALUE_TYPE>, extensions);
}

describe('insights-data', () => {
  it('maps necessity factor entity IDs to human-readable descriptors and HA entity IDs', () => {
    assert.deepEqual(describeNecessityFactor('haic_office_ventilation_necessity_due_to_carbon_dioxide'), {
      key: 'carbon_dioxide',
      label: 'CO₂',
    });
    assert.deepEqual(describeNecessityFactor('haic_office_ventilation_necessity_due_to_bad_weather'), {
      key: 'bad_weather',
      label: 'Bad Weather',
    });
    assert.equal(toHomeAssistantEntityId('haic_office_mold_risk'), 'sensor.haic_office_mold_risk');
    assert.equal(toHomeAssistantEntityId('sensor.office_temperature'), 'sensor.office_temperature');
  });

  it('builds a live snapshot using untrackedValue and computes condensation margin and intervals', () => {
    const referenceTime = DateTime.fromISO('2026-12-09T12:00:00.000+01:00');
    const completedInterval = Interval.fromDateTimes(
      DateTime.fromISO('2026-12-09T08:00:00.000+01:00'),
      DateTime.fromISO('2026-12-09T08:12:00.000+01:00'),
    );
    const ongoingStart = DateTime.fromISO('2026-12-09T11:50:00.000+01:00');

    const officeBadWeatherSensor = createUntrackedEntityStub(
      'haic_office_ventilation_necessity_due_to_bad_weather',
      0,
    );
    const officeArea = {
      id: 'office',
      name: 'Office',
      ventilationNecessitySensor: createUntrackedEntityStub('haic_office_ventilation_necessity', 0.62, {
        sensors: [
          createUntrackedEntityStub('haic_office_ventilation_necessity_due_to_carbon_dioxide', 0.55),
          createUntrackedEntityStub('haic_office_ventilation_necessity_due_to_absolute_humidity', -0.1),
          officeBadWeatherSensor,
        ],
        badWeatherSensor: officeBadWeatherSensor,
      }),
      moldRiskSensor: createUntrackedEntityStub('haic_office_mold_risk', 0.25),
      temperatureSensor: createUntrackedEntityStub('sensor.office_temperature', 21.4),
      targetTemperatureSensor: createUntrackedEntityStub('haic_office_target_temperature', 21),
      relativeHumiditySensor: createUntrackedEntityStub('sensor.office_humidity', 54),
      absoluteHumiditySensor: createUntrackedEntityStub('haic_office_absolute_humidity', 10.1),
      dewPointTemperatureSensor: createUntrackedEntityStub('haic_office_dew_point_temperature', 11.7),
      outerWallsInnerSurfaceTemperatureSensor: createUntrackedEntityStub(
        'haic_office_outer_walls_inner_surface_temperature',
        15.2,
      ),
      carbonDioxideSensor: createUntrackedEntityStub('sensor.office_co2', 1120),
      windowSensors: [createUntrackedEntityStub('binary_sensor.office_window', true)],
      heatingSchedule: null,
      preheatOffsetSensor: null,
      temperatureControl: {
        mainThermostat: null,
        targetPreset: 'eco',
        activeReason: 'inactive',
        manualOverrideEndsAt: null,
      },
      getLastAggregatedVentilationEvent: () => ({
        timestamp: ongoingStart,
        value: true,
      }),
      getLastVentilationIntervalMatching: () => completedInterval,
      getVentilationIntervals: () => [completedInterval],
    } as unknown as IndoorClimateArea;

    const briefClosedInterval = Interval.fromDateTimes(
      DateTime.fromISO('2026-12-09T11:40:00.000+01:00'),
      DateTime.fromISO('2026-12-09T11:42:00.000+01:00'),
    );
    const qualifyingClosedInterval = Interval.fromDateTimes(
      DateTime.fromISO('2026-12-09T09:50:00.000+01:00'),
      DateTime.fromISO('2026-12-09T10:00:00.000+01:00'),
    );

    const bedroomBadWeatherSensor = createUntrackedEntityStub(
      'haic_bedroom_ventilation_necessity_due_to_bad_weather',
      0,
    );
    const bedroomArea = {
      id: 'bedroom',
      name: 'Bedroom',
      ventilationNecessitySensor: createUntrackedEntityStub('haic_bedroom_ventilation_necessity', 0.15, {
        sensors: [
          createUntrackedEntityStub('haic_bedroom_ventilation_necessity_due_to_relative_humidity', 0.15),
          bedroomBadWeatherSensor,
        ],
        badWeatherSensor: bedroomBadWeatherSensor,
      }),
      moldRiskSensor: null,
      temperatureSensor: null,
      targetTemperatureSensor: createUntrackedEntityStub('haic_bedroom_target_temperature', 19),
      relativeHumiditySensor: null,
      absoluteHumiditySensor: null,
      dewPointTemperatureSensor: null,
      outerWallsInnerSurfaceTemperatureSensor: null,
      carbonDioxideSensor: null,
      windowSensors: [],
      heatingSchedule: null,
      preheatOffsetSensor: null,
      temperatureControl: {
        mainThermostat: null,
        targetPreset: 'eco',
        activeReason: 'inactive',
        manualOverrideEndsAt: null,
      },
      getLastAggregatedVentilationEvent: () => ({
        timestamp: DateTime.fromISO('2026-12-09T11:42:00.000+01:00'),
        value: false,
      }),
      getLastVentilationIntervalMatching: (condition: (interval: Interval) => boolean) => {
        return [qualifyingClosedInterval, briefClosedInterval].find(condition) ?? null;
      },
      getVentilationIntervals: () => [qualifyingClosedInterval, briefClosedInterval],
    } as unknown as IndoorClimateArea;

    const mockHome = {
      appConfig: {
        carbon_dioxide_problem_threshold: 750,
        carbon_dioxide_critical_threshold: 2000,
        relative_humidity_problem_threshold: 60,
        relative_humidity_critical_threshold: 75,
        minimum_ventilation_duration: 5,
        ventilation_recency_inhibition_hours: 6,
        ventilation_enforcement_hours: 24,
        indoor_target_temperature: 20,
      },
      outdoorTemperatureSensor: createUntrackedEntityStub('sensor.outdoor_temperature', 5.2),
      outdoorRelativeHumiditySensor: createUntrackedEntityStub('sensor.outdoor_humidity', 82),
      outdoorAbsoluteHumiditySensor: createUntrackedEntityStub('haic_outdoor_absolute_humidity', 5.6),
      outdoorDewPointTemperatureSensor: createUntrackedEntityStub('haic_outdoor_dew_point_temperature', 2.4),
      weatherSensor: createUntrackedEntityStub('weather.home', 'sunny'),
      outdoorAirQualitySensor: createUntrackedEntityStub('sensor.outdoor_aqi', 28),
      nextAlarmSensor: null,
      areas: new Map<string, IndoorClimateArea>([
        ['office', officeArea],
        ['bedroom', bedroomArea],
      ]),
    } as unknown as IndoorClimateHome;

    const snapshot = buildInsightsLiveSnapshot(mockHome, referenceTime);

    assert.equal(snapshot.outdoor.isGoodWeather, true);
    assert.equal(snapshot.outdoor.airQualityIndex, 28);
    assert.equal(snapshot.areas.length, 2);
    // Alphabetical ordering: Bedroom before Office
    assert.equal(snapshot.areas[0]!.areaId, 'bedroom');
    assert.equal(snapshot.areas[0]!.condensationMargin, null);
    // Brief 2-min interval is ignored for minutesSinceLastVentilation; uses 10:00 qualifying end (120 min)
    assert.equal(snapshot.areas[0]!.minutesSinceLastVentilation, 120);
    assert.equal(snapshot.areas[0]!.ventilationIntervals.length, 2);
    assert.equal(snapshot.areas[0]!.ventilationIntervals[0]!.meetsMinimumDuration, true);
    assert.equal(snapshot.areas[0]!.ventilationIntervals[1]!.meetsMinimumDuration, false);

    const officeSnapshot = snapshot.areas[1]!;
    assert.equal(officeSnapshot.areaId, 'office');
    assert.equal(officeSnapshot.condensationMargin, 3.5);
    assert.equal(officeSnapshot.isVentilating, true);
    assert.equal(officeSnapshot.minutesSinceLastVentilation, 0);
    assert.equal(officeSnapshot.necessityFactors.length, 3);
    assert.equal(officeSnapshot.necessityFactors.filter((factor) => factor.key === 'bad_weather').length, 1);
    assert.equal(officeSnapshot.ventilationIntervals.length, 2);
    assert.equal(officeSnapshot.ventilationIntervals[0]!.durationMinutes, 12);
    assert.equal(officeSnapshot.ventilationIntervals[0]!.isOngoing, false);
    assert.equal(officeSnapshot.ventilationIntervals[0]!.meetsMinimumDuration, true);
    assert.equal(officeSnapshot.ventilationIntervals[1]!.durationMinutes, 10);
    assert.equal(officeSnapshot.ventilationIntervals[1]!.isOngoing, true);
    assert.equal(officeSnapshot.ventilationIntervals[1]!.meetsMinimumDuration, true);
  });

  it('parses HA minimal_response history batches, intervals, effectiveness, and heatmaps', () => {
    const startDateTime = DateTime.fromISO('2026-12-09T09:00:00.000+01:00');
    const endDateTime = DateTime.fromISO('2026-12-09T11:00:00.000+01:00');

    const mockHomeStub = {
      outdoorTemperatureSensor: {id: 'sensor.outdoor_temperature'},
      nextAlarmSensor: null,
    };

    const mockArea = {
      id: 'office',
      name: 'Office',
      home: mockHomeStub,
      ventilationNecessitySensor: {
        id: 'haic_office_ventilation_necessity',
        sensors: [
          {id: 'haic_office_ventilation_necessity_due_to_carbon_dioxide'},
          {id: 'haic_office_ventilation_necessity_due_to_bad_weather'},
        ],
        badWeatherSensor: {id: 'haic_office_ventilation_necessity_due_to_bad_weather'},
      },
      temperatureSensor: {id: 'sensor.office_temperature'},
      targetTemperatureSensor: {id: 'haic_office_target_temperature'},
      relativeHumiditySensor: {id: 'sensor.office_humidity'},
      carbonDioxideSensor: {id: 'sensor.office_co2'},
      absoluteHumiditySensor: {id: 'haic_office_absolute_humidity'},
      dewPointTemperatureSensor: null,
      outerWallsInnerSurfaceTemperatureSensor: null,
      moldRiskSensor: null,
      heatingSchedule: null,
      preheatOffsetSensor: null,
      windowSensors: [{id: 'binary_sensor.office_window'}],
    } as unknown as IndoorClimateArea;

    // Note: minimal_response omits entity_id on subsequent elements of each batch.
    const rawHistoryBatches = [
      [
        {
          entity_id: 'sensor.haic_office_ventilation_necessity',
          state: '0.7',
          last_changed: '2026-12-09T09:15:00.000+01:00',
        },
        {
          state: 'unavailable',
          last_changed: '2026-12-09T09:30:00.000+01:00',
        },
        {
          state: '0.2',
          last_changed: '2026-12-09T10:15:00.000+01:00',
        },
      ],
      [
        {
          entity_id: 'sensor.haic_office_ventilation_necessity_due_to_carbon_dioxide',
          state: '0.7',
          last_changed: '2026-12-09T09:10:00.000+01:00',
        },
        {
          state: '0.2',
          last_changed: '2026-12-09T10:10:00.000+01:00',
        },
      ],
      [
        {
          entity_id: 'sensor.office_co2',
          state: '1300',
          last_changed: '2026-12-09T09:28:00.000+01:00',
        },
        {
          state: '650',
          last_changed: '2026-12-09T09:46:00.000+01:00',
        },
      ],
      [
        {
          entity_id: 'sensor.haic_office_absolute_humidity',
          state: '11.2',
          last_changed: '2026-12-09T09:29:00.000+01:00',
        },
        {
          state: '8.4',
          last_changed: '2026-12-09T09:47:00.000+01:00',
        },
      ],
      [
        {
          entity_id: 'sensor.office_temperature',
          state: '21.5',
          last_changed: '2026-12-09T09:29:00.000+01:00',
        },
        {
          state: '19.8',
          last_changed: '2026-12-09T09:47:00.000+01:00',
        },
      ],
      [
        {
          entity_id: 'binary_sensor.office_window',
          state: 'off',
          last_changed: '2026-12-09T09:00:00.000+01:00',
        },
        {
          state: 'on',
          last_changed: '2026-12-09T09:30:00.000+01:00',
        },
        {
          state: 'off',
          last_changed: '2026-12-09T09:45:00.000+01:00',
        },
      ],
    ] as unknown as HassState[][];

    const history = buildAreaInsightsHistoryFromStates(mockArea, rawHistoryBatches, startDateTime, endDateTime, 24);

    assert.equal(history.timeline.ventilationNecessity.length, 2);
    assert.equal(history.openWindowIntervals.length, 1);
    assert.equal(history.necessityDriverSeries.length, 1);
    assert.equal(history.necessityDriverSeries[0]!.key, 'carbon_dioxide');
    assert.ok(history.necessityDriverSeries[0]!.points.length > 0);

    assert.equal(history.ventilationEffectiveness.length, 1);
    assert.equal(history.ventilationEffectiveness[0]!.durationMinutes, 15);
    assert.equal(history.ventilationEffectiveness[0]!.meetsMinimumDuration, true);
    assert.equal(history.ventilationEffectiveness[0]!.carbonDioxideBefore, 1300);
    assert.equal(history.ventilationEffectiveness[0]!.carbonDioxideAfter, 650);
    assert.equal(history.ventilationEffectiveness[0]!.carbonDioxideDelta, -650);
    assert.equal(history.ventilationEffectiveness[0]!.absoluteHumidityDelta, -2.8);
    assert.equal(history.ventilationEffectiveness[0]!.temperatureDelta, -1.7);

    assert.equal(history.hourlyHeatmap.ventilationNecessity.length, 2);
  });

  it('uses step-held values for effectiveness when sensors were steady > 15m before opening', () => {
    const startDateTime = DateTime.fromISO('2026-12-09T09:00:00.000+01:00');
    const endDateTime = DateTime.fromISO('2026-12-09T11:00:00.000+01:00');

    const mockHomeStub = {
      outdoorTemperatureSensor: {id: 'sensor.outdoor_temperature'},
      nextAlarmSensor: null,
    };

    const mockArea = {
      id: 'office',
      name: 'Office',
      home: mockHomeStub,
      ventilationNecessitySensor: {
        id: 'haic_office_ventilation_necessity',
        sensors: [{id: 'haic_office_ventilation_necessity_due_to_bad_weather'}],
        badWeatherSensor: {id: 'haic_office_ventilation_necessity_due_to_bad_weather'},
      },
      temperatureSensor: {id: 'sensor.office_temperature'},
      targetTemperatureSensor: {id: 'haic_office_target_temperature'},
      relativeHumiditySensor: null,
      carbonDioxideSensor: null,
      absoluteHumiditySensor: null,
      dewPointTemperatureSensor: null,
      outerWallsInnerSurfaceTemperatureSensor: null,
      moldRiskSensor: null,
      heatingSchedule: null,
      preheatOffsetSensor: null,
      windowSensors: [{id: 'binary_sensor.office_window'}],
    } as unknown as IndoorClimateArea;

    const rawHistoryBatches = [
      [
        {
          entity_id: 'sensor.office_temperature',
          state: '22.0',
          last_changed: '2026-12-09T09:05:00.000+01:00',
        },
        {
          state: '20.4',
          last_changed: '2026-12-09T09:58:00.000+01:00',
        },
      ],
      [
        {
          entity_id: 'binary_sensor.office_window',
          state: 'on',
          last_changed: '2026-12-09T09:50:00.000+01:00',
        },
        {
          state: 'off',
          last_changed: '2026-12-09T10:00:00.000+01:00',
        },
      ],
    ] as unknown as HassState[][];

    const history = buildAreaInsightsHistoryFromStates(mockArea, rawHistoryBatches, startDateTime, endDateTime, 24);
    assert.equal(history.ventilationEffectiveness.length, 1);
    assert.equal(history.ventilationEffectiveness[0]!.temperatureBefore, 22);
    assert.equal(history.ventilationEffectiveness[0]!.temperatureAfter, 20.4);
    assert.equal(history.ventilationEffectiveness[0]!.temperatureDelta, -1.6);
  });

  it('reconstructs heating schedule bands, alarm pre-heat windows, and thermostat preset/heating lanes', () => {
    const startDateTime = DateTime.fromISO('2026-12-10T05:00:00.000+01:00');
    const endDateTime = DateTime.fromISO('2026-12-10T08:00:00.000+01:00');
    const upcomingAlarm = DateTime.fromISO('2026-12-10T10:00:00.000+01:00');

    const mockArea = {
      id: 'bedroom',
      name: 'Bedroom',
      home: {
        outdoorTemperatureSensor: {id: 'sensor.outdoor_temperature'},
        nextAlarmSensor: createUntrackedEntityStub('sensor.phone_next_alarm', upcomingAlarm),
      },
      ventilationNecessitySensor: {
        id: 'haic_bedroom_ventilation_necessity',
        sensors: [{id: 'haic_bedroom_ventilation_necessity_due_to_bad_weather'}],
        badWeatherSensor: {id: 'haic_bedroom_ventilation_necessity_due_to_bad_weather'},
      },
      temperatureSensor: {id: 'sensor.bedroom_temperature'},
      targetTemperatureSensor: {id: 'haic_bedroom_target_temperature'},
      relativeHumiditySensor: null,
      carbonDioxideSensor: null,
      absoluteHumiditySensor: null,
      dewPointTemperatureSensor: null,
      outerWallsInnerSurfaceTemperatureSensor: null,
      moldRiskSensor: null,
      heatingSchedule: {
        id: 'schedule.bedroom_heating_schedule',
        getActiveIntervalsBetween: () => [
          [
            DateTime.fromISO('2026-12-10T11:00:00.000+01:00').valueOf(),
            DateTime.fromISO('2026-12-10T13:00:00.000+01:00').valueOf(),
          ],
        ],
      },
      preheatOffsetSensor: createUntrackedEntityStub('input_number.bedroom_preheat_offset', 45),
      windowSensors: [],
    } as unknown as IndoorClimateArea;

    const rawHistoryBatches = [
      [
        {
          entity_id: 'schedule.bedroom_heating_schedule',
          state: 'off',
          last_changed: '2026-12-10T05:00:00.000+01:00',
        },
        {
          state: 'on',
          last_changed: '2026-12-10T06:00:00.000+01:00',
        },
        {
          state: 'off',
          last_changed: '2026-12-10T07:00:00.000+01:00',
        },
      ],
      [
        {
          entity_id: 'input_number.bedroom_preheat_offset',
          state: '45',
          last_changed: '2026-12-10T05:00:00.000+01:00',
        },
      ],
      [
        {
          entity_id: 'sensor.phone_next_alarm',
          state: '2026-12-10T07:30:00.000+01:00',
          last_changed: '2026-12-10T05:10:00.000+01:00',
        },
      ],
      [
        {
          entity_id: 'sensor.outdoor_temperature',
          state: '2.5',
          last_changed: '2026-12-10T05:30:00.000+01:00',
        },
      ],
    ] as unknown as HassState[][];

    const thermostatHistoryStates = [
      {
        entity_id: 'climate.bedroom_thermostat',
        state: 'heat',
        last_changed: '2026-12-10T05:00:00.000+01:00',
        attributes: {temperature: 17, preset_mode: 'eco', hvac_action: 'idle'},
      },
      {
        entity_id: 'climate.bedroom_thermostat',
        state: 'heat',
        last_changed: '2026-12-10T06:45:00.000+01:00',
        attributes: {temperature: 21, preset_mode: 'comfort', hvac_action: 'heating'},
      },
      {
        entity_id: 'climate.bedroom_thermostat',
        state: 'heat',
        last_changed: '2026-12-10T07:30:00.000+01:00',
        attributes: {temperature: 21, preset_mode: 'none', hvac_action: 'idle'},
      },
    ] as unknown as HassState[];

    const history = buildAreaInsightsHistoryFromStates(
      mockArea,
      rawHistoryBatches,
      startDateTime,
      endDateTime,
      24,
      thermostatHistoryStates,
    );

    assert.equal(history.heating.scheduleOnIntervals.length, 2);
    assert.equal(history.heating.alarmTimestamps.length, 2);
    assert.equal(history.heating.preheatIntervals.length, 2);
    // The 10:00 alarm pre-heat (09:15-10:00) is 60m before the 11:00-13:00 schedule,
    // producing 1 bridged interval [10:00, 11:00].
    assert.equal(history.heating.bridgedPreheatIntervals.length, 1);
    assert.equal(history.heating.thermostatSetpoint.length, 3);
    assert.equal(history.heating.presetModeIntervals.length, 3);
    assert.equal(history.heating.manualOverrideIntervals.length, 1);
    assert.equal(history.heating.heatingActiveIntervals.length, 1);
    assert.equal(history.heating.outdoorTemperature.length, 1);
  });

  it('computes bridged pre-heat intervals for <= 1h gaps and includes latched live bridges', () => {
    const baseMs = DateTime.fromISO('2026-12-10T07:00:00.000+01:00').valueOf();
    const minuteMs = 60_000;

    // Pre-heat [06:30, 07:00], schedule [05:30, 06:00] (30m before), [08:00, 09:00] (60m after),
    // and [10:31, 11:30] after a second pre-heat [09:00, 09:30] (61m gap -> excluded).
    const bridged = computeBridgedPreheatIntervals(
      [
        [baseMs - 30 * minuteMs, baseMs],
        [baseMs + 120 * minuteMs, baseMs + 150 * minuteMs],
      ],
      [
        [baseMs - 90 * minuteMs, baseMs - 60 * minuteMs],
        [baseMs + 60 * minuteMs, baseMs + 120 * minuteMs],
        [baseMs + 211 * minuteMs, baseMs + 270 * minuteMs],
      ],
      baseMs - 120 * minuteMs,
      baseMs + 300 * minuteMs,
    );

    assert.deepEqual(bridged, [
      [baseMs - 60 * minuteMs, baseMs - 30 * minuteMs],
      [baseMs, baseMs + 60 * minuteMs],
    ]);

    // Verify live snapshot includes an active latched post-alarm bridge after alarm rollover.
    const liveNow = DateTime.fromISO('2026-12-10T07:15:00.000+01:00');
    const mockHome = {
      appConfig: {
        carbon_dioxide_problem_threshold: 750,
        carbon_dioxide_critical_threshold: 2000,
        relative_humidity_problem_threshold: 60,
        relative_humidity_critical_threshold: 75,
        indoor_target_temperature: 20,
      },
      timeSensor: createUntrackedEntityStub('#time', liveNow),
      nextAlarmSensor: createUntrackedEntityStub(
        'sensor.phone_next_alarm',
        DateTime.fromISO('2026-12-11T07:00:00.000+01:00'),
        undefined,
        {
          state: {state: '2026-12-11T07:00:00.000+01:00'},
          isStale: () => false,
        },
      ),
      outdoorTemperatureSensor: createUntrackedEntityStub('sensor.outdoor_temperature', null),
      outdoorRelativeHumiditySensor: createUntrackedEntityStub('sensor.outdoor_humidity', null),
      outdoorAbsoluteHumiditySensor: createUntrackedEntityStub('haic_outdoor_absolute_humidity', null),
      outdoorDewPointTemperatureSensor: createUntrackedEntityStub('haic_outdoor_dew_point_temperature', null),
      weatherSensor: null,
      outdoorAirQualitySensor: null,
      areas: [
        {
          id: 'bedroom',
          name: 'Bedroom',
          ventilationNecessitySensor: createUntrackedEntityStub('haic_bedroom_ventilation_necessity', 0, {
            sensors: [],
          }),
          moldRiskSensor: null,
          temperatureSensor: null,
          targetTemperatureSensor: createUntrackedEntityStub('haic_bedroom_target_temperature', 21),
          relativeHumiditySensor: null,
          absoluteHumiditySensor: null,
          dewPointTemperatureSensor: null,
          outerWallsInnerSurfaceTemperatureSensor: null,
          carbonDioxideSensor: null,
          windowSensors: [],
          getLastAggregatedVentilationEvent: () => null,
          getLastVentilationIntervalMatching: () => null,
          getVentilationIntervals: () => [],
          heatingSchedule: createUntrackedEntityStub(
            'schedule.bedroom_heating_schedule',
            false,
            {getActiveIntervalsBetween: () => []},
            {isStale: () => false},
          ),
          preheatOffsetSensor: createUntrackedEntityStub(
            'input_number.bedroom_preheat_offset',
            30,
            undefined,
            {isStale: () => false},
          ),
          temperatureControl: {
            mainThermostat: null,
            targetPreset: 'comfort',
            activeReason: 'preheat',
            manualOverrideEndsAt: null,
            activePreheatWindow: {
              start: DateTime.fromISO('2026-12-10T06:30:00.000+01:00'),
              end: DateTime.fromISO('2026-12-10T07:45:00.000+01:00'),
            },
          },
        },
      ],
    } as unknown as IndoorClimateHome;

    const liveSnapshot = buildInsightsLiveSnapshot(mockHome, liveNow);
    assert.deepEqual(liveSnapshot.areas[0]?.heating.bridgedPreheatIntervals, [
      [
        DateTime.fromISO('2026-12-10T07:15:00.000+01:00').valueOf(),
        DateTime.fromISO('2026-12-10T07:45:00.000+01:00').valueOf(),
      ],
    ]);
  });
});

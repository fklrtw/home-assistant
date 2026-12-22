import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {DateTime} from 'luxon';
import pino from 'pino';
import {type API, dateTimeCoercion, type HassArea, type HassSchedulePeriod} from '@fklrtw/has';
import type {AppConfig} from '../../../config.js';
import type {IndoorClimateHome} from '../../../features/indoor-climate.js';
import {createTestIndoorClimateArea, createTestIndoorClimateHome} from '../../../../test/feature-helpers.js';
import {
  entityOf,
  preheatOffsetSensor as createPreheatOffsetSensor,
  runInEntityContext,
  schedule as createSchedule,
  thermostat as createThermostat,
  type TemperatureControlRef,
} from '../../../signals/index.js';

/**
 * Create a baseline {@link AppConfig} fixture for {@link TemperatureControl} teardown tests.
 *
 * @returns Valid {@link AppConfig} object.
 */
function createTemperatureControlTestConfig(): AppConfig {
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

describe('TemperatureControl teardown', () => {
  const activeHomes: IndoorClimateHome[] = [];

  afterEach(() => {
    while (activeHomes.length > 0) {
      activeHomes.pop()?.home.destroy();
    }
  });

  it('cancels a pending manual-override resetTimeout when Registry.destroy() runs', (testContext) => {
    testContext.mock.timers.enable({apis: ['setTimeout']});

    const logger = pino({level: 'silent'});
    const appConfig = createTemperatureControlTestConfig();
    const recordedServiceCalls: Array<{domain: string; service: string; data: unknown}> = [];

    const mockApi = {
      appConfig,
      async callService(domain: string, service: string, data?: unknown) {
        recordedServiceCalls.push({domain, service, data});
      },
      async sendEntityState() {
        return undefined;
      },
      async getScheduleDefinition() {
        return null;
      },
    } as unknown as API;

    const home = createTestIndoorClimateHome(appConfig, mockApi, logger);
    activeHomes.push(home);

    const hassArea: HassArea = {
      area_id: 'living_room',
      name: 'Living Room',
      aliases: [],
      floor_id: 'ground_floor',
      humidity_entity_id: null,
      icon: 'mdi:sofa',
      labels: [],
      picture: null,
      temperature_entity_id: null,
      created_at: 0,
      modified_at: 0,
    };

    const area = createTestIndoorClimateArea(hassArea, home, logger);

    const mockHeatingSchedule = runInEntityContext({registry: home.registry, logger, area}, () =>
      createSchedule('schedule.living_room_heating_schedule', {friendlyName: 'Living Room Heating Schedule'}));
    entityOf(mockHeatingSchedule).value = true;
    area.heatingSchedule = mockHeatingSchedule;

    const mockThermostat = runInEntityContext({registry: home.registry, logger, area}, () =>
      createThermostat('climate.living_room_thermostat', {
        friendlyName: 'Living Room Thermostat',
        platform: 'versatile_thermostat',
      }));
    mockThermostat.state.attributes = {
      ...mockThermostat.state.attributes,
      presetMode: 'none',
      presetModes: ['none', 'eco', 'comfort'],
    };
    entityOf(mockThermostat).value = 'heat';

    const temperatureControl: TemperatureControlRef = area.temperatureControl;
    temperatureControl.mainThermostat = mockThermostat;

    // Trigger evaluation so the manual override branch schedules the 60-minute resetTimeout.
    entityOf(temperatureControl).update(true);

    assert.notEqual(temperatureControl.resetTimeout, null);

    // Tear down the home/registry before the 60-minute timer fires.
    home.home.destroy();
    activeHomes.pop();

    assert.equal(temperatureControl.resetTimeout, null);

    // Advance past the 60-minute manual override duration and verify no service call happens.
    testContext.mock.timers.tick(60 * 60 * 1000 + 1000);

    assert.equal(recordedServiceCalls.length, 0);
  });

  it('activates pre-heating with non-expiring preheatOffsetSensor, keeps dependencies recorded, and retries failed service calls', async () => {
    const logger = pino({level: 'silent'});
    const appConfig = {
      ...createTemperatureControlTestConfig(),
      next_alarm_sensor: 'sensor.phone_next_alarm',
    };

    const recordedServiceCalls: Array<{domain: string; service: string; data: unknown}> = [];
    let shouldFailNextCall = true;

    const mockApi = {
      appConfig,
      async callService(domain: string, service: string, data?: unknown) {
        recordedServiceCalls.push({domain, service, data});
        if (shouldFailNextCall) {
          shouldFailNextCall = false;
          throw new Error('Temporary Home Assistant error');
        }
      },
      async sendEntityState() {
        return undefined;
      },
      async getScheduleDefinition() {
        return null;
      },
    } as unknown as API;

    const home = createTestIndoorClimateHome(appConfig, mockApi, logger);
    activeHomes.push(home);

    const hassArea: HassArea = {
      area_id: 'kitchen',
      name: 'Kitchen',
      aliases: [],
      floor_id: 'ground_floor',
      humidity_entity_id: null,
      icon: 'mdi:stove',
      labels: [],
      picture: null,
      temperature_entity_id: null,
      created_at: 0,
      modified_at: 0,
    };

    const area = createTestIndoorClimateArea(hassArea, home, logger);

    const mockHeatingSchedule = runInEntityContext({registry: home.registry, logger, area}, () =>
      createSchedule('schedule.kitchen_heating_schedule', {friendlyName: 'Kitchen Heating Schedule'}));
    entityOf(mockHeatingSchedule).value = false;
    area.heatingSchedule = mockHeatingSchedule;

    const preheatOffset = runInEntityContext({registry: home.registry, logger, area}, () =>
      createPreheatOffsetSensor('input_number.kitchen_preheat_offset', {friendlyName: 'Kitchen preheat offset'}));
    entityOf(preheatOffset).value = 30;
    // Simulate > 48 hours passing without any state_changed event on the input_number helper.
    (entityOf(preheatOffset) as unknown as {markLastUpdate: (ts: DateTime) => void}).markLastUpdate(
      DateTime.now().minus({hours: 48}),
    );
    assert.equal(preheatOffset.isStale(), false);
    assert.equal(entityOf(preheatOffset).untrackedValue, 30);
    area.preheatOffsetSensor = preheatOffset;

    const mockThermostat = runInEntityContext({registry: home.registry, logger, area}, () =>
      createThermostat('climate.kitchen_thermostat', {
        friendlyName: 'Kitchen Thermostat',
        platform: 'versatile_thermostat',
      }));
    mockThermostat.state.attributes = {
      ...mockThermostat.state.attributes,
      presetMode: 'eco',
      presetModes: ['none', 'eco', 'comfort'],
    };
    entityOf(mockThermostat).value = 'heat';

    const temperatureControl = area.temperatureControl;
    temperatureControl.mainThermostat = mockThermostat;

    // 1. Even when nextAlarmSensor is null, dependencies must still be recorded.
    entityOf(home.nextAlarmSensor!).value = null;
    entityOf(temperatureControl).update(true);
    const recordedDependencies = home.registry.getDependencyMap().get(temperatureControl.id);
    assert.ok(recordedDependencies?.has('#time'));
    assert.ok(recordedDependencies?.has('sensor.phone_next_alarm'));
    assert.ok(recordedDependencies?.has('input_number.kitchen_preheat_offset'));
    assert.equal(temperatureControl.activeReason, 'eco');
    assert.equal(temperatureControl.targetPreset, 'eco');

    // 2. Enter pre-heat window [alarm - 30m, alarm): first callService fails so presetMode stays 'eco'.
    const alarmTime = DateTime.fromISO('2026-12-10T07:00:00+01:00', {setZone: true});
    entityOf(home.nextAlarmSensor!).value = dateTimeCoercion(alarmTime);
    entityOf(home.timeSensor).value = alarmTime.minus({minutes: 15});
    entityOf(temperatureControl).update(true);

    // Flush microtask queue so the rejected Promise settles.
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(temperatureControl.activeReason, 'preheat');
    assert.equal(temperatureControl.targetPreset, 'comfort');
    assert.equal(recordedServiceCalls.length, 1);
    assert.equal(mockThermostat.state.attributes.presetMode, 'eco');

    // 3. Next update retries and succeeds, updating presetMode to 'comfort'.
    entityOf(temperatureControl).update(true);
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(recordedServiceCalls.length, 2);
    assert.deepEqual(recordedServiceCalls[1]?.data, {preset_mode: 'comfort'});
    assert.equal(mockThermostat.state.attributes.presetMode, 'comfort');

    // 4. At or after alarm time (with heatingSchedule = false), reverts to 'eco'.
    entityOf(home.timeSensor).value = alarmTime;
    entityOf(temperatureControl).update(true);
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(temperatureControl.activeReason, 'eco');
    assert.equal(temperatureControl.targetPreset, 'eco');
    assert.equal(mockThermostat.state.attributes.presetMode, 'eco');
  });

  /**
   * Build an isolated {@link Home}, {@link Area}, {@link Schedule}, pre-heat offset sensor,
   * and versatile {@link Thermostat} for pre-heat gap-bridging tests.
   */
  function createPreheatBridgeFixture(
    schedulePeriods: Array<{from: string; to: string}>,
    preheatOffsetMinutes = 30,
  ) {
    const logger = pino({level: 'silent'});
    const appConfig = {
      ...createTemperatureControlTestConfig(),
      next_alarm_sensor: 'sensor.phone_next_alarm',
    };

    const mockApi = {
      appConfig,
      async callService() {
        return undefined;
      },
      async sendEntityState() {
        return undefined;
      },
      async getScheduleDefinition() {
        return null;
      },
    } as unknown as API;

    const home = createTestIndoorClimateHome(appConfig, mockApi, logger);
    activeHomes.push(home);

    const hassArea: HassArea = {
      area_id: 'bedroom',
      name: 'Bedroom',
      aliases: [],
      floor_id: 'first_floor',
      humidity_entity_id: null,
      icon: 'mdi:bed',
      labels: [],
      picture: null,
      temperature_entity_id: null,
      created_at: 0,
      modified_at: 0,
    };

    const area = createTestIndoorClimateArea(hassArea, home, logger);

    const {heatingSchedule, preheatOffsetSensor, mockThermostat} = runInEntityContext(
      {registry: home.registry, logger, area},
      () => {
        const createdSchedule = createSchedule('schedule.bedroom_heating_schedule', {
          friendlyName: 'Bedroom Heating Schedule',
        });
        createdSchedule.setDefinition({
          monday: [],
          tuesday: [],
          wednesday: [],
          thursday: schedulePeriods as unknown as HassSchedulePeriod[],
          friday: [],
          saturday: [],
          sunday: [],
        });
        entityOf(createdSchedule).value = false;

        const createdPreheatOffset = createPreheatOffsetSensor('input_number.bedroom_preheat_offset', {
          friendlyName: 'Bedroom preheat offset',
        });
        entityOf(createdPreheatOffset).value = preheatOffsetMinutes;

        const createdThermostat = createThermostat('climate.bedroom_thermostat', {
          friendlyName: 'Bedroom Thermostat',
          platform: 'versatile_thermostat',
        });
        createdThermostat.state.attributes = {
          ...createdThermostat.state.attributes,
          presetMode: 'eco',
          presetModes: ['none', 'eco', 'comfort'],
        };
        entityOf(createdThermostat).value = 'heat';

        return {
          heatingSchedule: createdSchedule,
          preheatOffsetSensor: createdPreheatOffset,
          mockThermostat: createdThermostat,
        };
      },
    );
    area.heatingSchedule = heatingSchedule;
    area.preheatOffsetSensor = preheatOffsetSensor;

    const temperatureControl = area.temperatureControl;
    temperatureControl.mainThermostat = mockThermostat;

    return {
      home,
      heatingSchedule,
      temperatureControl,
    };
  }

  it('bridges a post-preheat gap shorter than 1 hour across alarm rollover until scheduled heating starts', () => {
    // 2026-12-10 is a Thursday. Alarm at 07:00, 30m pre-heat (06:30–07:00), schedule 07:45–10:00 (45m gap).
    const {home, heatingSchedule, temperatureControl} = createPreheatBridgeFixture([
      {from: '07:45:00', to: '10:00:00'},
    ]);

    const alarmTime = DateTime.fromISO('2026-12-10T07:00:00+01:00', {setZone: true});
    entityOf(home.nextAlarmSensor!).value = dateTimeCoercion(alarmTime);

    // Inside pre-heat window [06:30, 07:00).
    entityOf(home.timeSensor).value = alarmTime.minus({minutes: 15});
    entityOf(temperatureControl).update(true);
    assert.equal(temperatureControl.activeReason, 'preheat');
    assert.equal(temperatureControl.targetPreset, 'comfort');
    assert.equal(temperatureControl.activePreheatWindow?.start.toISO(), '2026-12-10T06:30:00.000+01:00');
    assert.equal(temperatureControl.activePreheatWindow?.end.toISO(), '2026-12-10T07:45:00.000+01:00');

    // At 07:00, alarm sensor rolls over to tomorrow's alarm; bridge must keep comfort active.
    entityOf(home.nextAlarmSensor!).value = dateTimeCoercion(alarmTime.plus({days: 1}));
    entityOf(home.timeSensor).value = alarmTime;
    entityOf(temperatureControl).update(true);
    assert.equal(temperatureControl.activeReason, 'preheat');
    assert.equal(temperatureControl.targetPreset, 'comfort');

    // At 07:20, even if nextAlarmSensor becomes null, bridge must still keep comfort active.
    entityOf(home.nextAlarmSensor!).value = null;
    entityOf(home.timeSensor).value = alarmTime.plus({minutes: 20});
    entityOf(temperatureControl).update(true);
    assert.equal(temperatureControl.activeReason, 'preheat');
    assert.equal(temperatureControl.targetPreset, 'comfort');

    // At 07:45, scheduled heating turns on and takes over cleanly.
    entityOf(heatingSchedule).value = true;
    entityOf(home.timeSensor).value = alarmTime.plus({minutes: 45});
    entityOf(temperatureControl).update(true);
    assert.equal(temperatureControl.activeReason, 'schedule');
    assert.equal(temperatureControl.targetPreset, 'comfort');
    assert.equal(temperatureControl.activePreheatWindow, null);
  });

  it('bridges a post-preheat gap of exactly 1 hour (inclusive) and stops bridging at 61 minutes', () => {
    const alarmTime = DateTime.fromISO('2026-12-10T07:00:00+01:00', {setZone: true});

    // Exact 60-minute gap: alarm 07:00, schedule 08:00–10:00.
    const exactBoundary = createPreheatBridgeFixture([{from: '08:00:00', to: '10:00:00'}]);
    entityOf(exactBoundary.home.nextAlarmSensor!).value = dateTimeCoercion(alarmTime);
    entityOf(exactBoundary.home.timeSensor).value = alarmTime.plus({minutes: 30});
    entityOf(exactBoundary.temperatureControl).update(true);
    assert.equal(exactBoundary.temperatureControl.activeReason, 'preheat');
    assert.equal(exactBoundary.temperatureControl.targetPreset, 'comfort');
    assert.equal(
      exactBoundary.temperatureControl.activePreheatWindow?.end.toISO(),
      '2026-12-10T08:00:00.000+01:00',
    );

    // 61-minute gap: alarm 07:00, schedule 08:01–10:00 -> reverts to eco at 07:00.
    const overBoundary = createPreheatBridgeFixture([{from: '08:01:00', to: '10:00:00'}]);
    entityOf(overBoundary.home.nextAlarmSensor!).value = dateTimeCoercion(alarmTime);
    entityOf(overBoundary.home.timeSensor).value = alarmTime;
    entityOf(overBoundary.temperatureControl).update(true);
    assert.equal(overBoundary.temperatureControl.activeReason, 'eco');
    assert.equal(overBoundary.temperatureControl.targetPreset, 'eco');
    assert.equal(overBoundary.temperatureControl.activePreheatWindow, null);
  });

  it('bridges a pre-preheat gap up to 1 hour inclusive and reverts to eco at 61 minutes', () => {
    const alarmTime = DateTime.fromISO('2026-12-10T07:00:00+01:00', {setZone: true});
    // Pre-heat starts at 06:30.

    // 30-minute gap before pre-heat: schedule 05:00–06:00. At 06:10, schedule is false -> keep comfort.
    const thirtyMinuteGap = createPreheatBridgeFixture([{from: '05:00:00', to: '06:00:00'}]);
    entityOf(thirtyMinuteGap.home.nextAlarmSensor!).value = dateTimeCoercion(alarmTime);
    entityOf(thirtyMinuteGap.home.timeSensor).value = DateTime.fromISO('2026-12-10T06:10:00+01:00', {setZone: true});
    entityOf(thirtyMinuteGap.temperatureControl).update(true);
    assert.equal(thirtyMinuteGap.temperatureControl.activeReason, 'preheat');
    assert.equal(thirtyMinuteGap.temperatureControl.targetPreset, 'comfort');
    assert.equal(
      thirtyMinuteGap.temperatureControl.activePreheatWindow?.start.toISO(),
      '2026-12-10T06:00:00.000+01:00',
    );

    // Exact 60-minute gap before pre-heat: schedule 04:30–05:30. At 05:30, keep comfort.
    const exactSixtyMinuteGap = createPreheatBridgeFixture([{from: '04:30:00', to: '05:30:00'}]);
    entityOf(exactSixtyMinuteGap.home.nextAlarmSensor!).value = dateTimeCoercion(alarmTime);
    entityOf(exactSixtyMinuteGap.home.timeSensor).value = DateTime.fromISO('2026-12-10T05:30:00+01:00', {setZone: true});
    entityOf(exactSixtyMinuteGap.temperatureControl).update(true);
    assert.equal(exactSixtyMinuteGap.temperatureControl.activeReason, 'preheat');
    assert.equal(exactSixtyMinuteGap.temperatureControl.targetPreset, 'comfort');

    // 61-minute gap before pre-heat: schedule 04:30–05:29. At 05:40, revert to eco.
    const sixtyOneMinuteGap = createPreheatBridgeFixture([{from: '04:30:00', to: '05:29:00'}]);
    entityOf(sixtyOneMinuteGap.home.nextAlarmSensor!).value = dateTimeCoercion(alarmTime);
    entityOf(sixtyOneMinuteGap.home.timeSensor).value = DateTime.fromISO('2026-12-10T05:40:00+01:00', {setZone: true});
    entityOf(sixtyOneMinuteGap.temperatureControl).update(true);
    assert.equal(sixtyOneMinuteGap.temperatureControl.activeReason, 'eco');
    assert.equal(sixtyOneMinuteGap.temperatureControl.targetPreset, 'eco');
  });

  it('drops the post-preheat bridge if the alarm is cancelled well before the alarm time', () => {
    const {home, temperatureControl} = createPreheatBridgeFixture([
      {from: '07:45:00', to: '10:00:00'},
    ]);

    const alarmTime = DateTime.fromISO('2026-12-10T07:00:00+01:00', {setZone: true});
    entityOf(home.nextAlarmSensor!).value = dateTimeCoercion(alarmTime);
    entityOf(home.timeSensor).value = DateTime.fromISO('2026-12-10T06:40:00+01:00', {setZone: true});
    entityOf(temperatureControl).update(true);
    assert.equal(temperatureControl.activeReason, 'preheat');
    assert.equal(temperatureControl.targetPreset, 'comfort');

    // Alarm cancelled 15 minutes before 07:00 -> must revert to eco immediately.
    entityOf(home.nextAlarmSensor!).value = null;
    entityOf(home.timeSensor).value = DateTime.fromISO('2026-12-10T06:45:00+01:00', {setZone: true});
    entityOf(temperatureControl).update(true);
    assert.equal(temperatureControl.activeReason, 'eco');
    assert.equal(temperatureControl.targetPreset, 'eco');
    assert.equal(temperatureControl.activePreheatWindow, null);
  });
});

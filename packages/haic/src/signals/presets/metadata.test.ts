import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {
  configSignal,
  entityOf,
  haEntity,
  relativeHumiditySensor,
  temperatureSensor,
  thermostat,
  timeSensor,
  type ThermostatSignal,
} from '@fklrtw/has';
import {
  absoluteHumidity,
  dewPointTemperature,
  moldRisk,
  targetTemperature,
  wallSurfaceTemperature,
} from './building-physics.js';
import {
  notificationLightControl,
  temperatureControl,
  ventilationNecessityAnnouncement,
} from './controls.js';
import {
  scheduledVentilation,
  ventilationNecessityDueToAbsoluteHumidity,
  ventilationNecessityDueToBadOutdoorAir,
  ventilationNecessityDueToBadWeather,
  ventilationNecessityDueToCarbonDioxide,
  ventilationNecessityDueToRelativeHumidity,
  ventilationNecessityDueToTargetTemperature,
  ventilationNecessityDueToVentilationTime,
} from './ventilation-necessity.js';
import {createTestSignalEnvironment, runInTestContext, type TestSignalEnvironment} from '../../../test/signal-helpers.js';

describe('HAIC virtual entity metadata', () => {
  let environment: TestSignalEnvironment | undefined;

  afterEach(() => {
    environment?.registry.destroy();
    environment = undefined;
  });

  it('assigns state_class, device_class, unit, and dynamic mold_risk icon on building physics presets', () => {
    environment = createTestSignalEnvironment();
    const area = {id: 'office', name: 'Office'};

    const signals = runInTestContext(
      environment,
      () => {
        const indoorTemperature = temperatureSensor('sensor.office_temp', {friendlyName: 'Office Temp'});
        const indoorHumidity = relativeHumiditySensor('sensor.office_rh', {friendlyName: 'Office RH'});
        const outdoorTemperature = temperatureSensor('sensor.outdoor_temp', {friendlyName: 'Outdoor Temp'});
        const thermalResistance = configSignal(0.13, {id: '#config_r_si', friendlyName: 'R_si'});
        const thermalTransmittance = configSignal(1.2, {id: '#config_u', friendlyName: 'U'});
        const indoorTargetConfig = configSignal(21, {id: '#config_target', friendlyName: 'Target'});
        const officeThermostat: ThermostatSignal = thermostat('climate.office', {
          friendlyName: 'Office Thermostat',
          platform: 'versatile_thermostat',
        });

        return {
          indoorTemperature,
          indoorHumidity,
          outdoorTemperature,
          absoluteHumiditySignal: absoluteHumidity({
            relativeHumidity: indoorHumidity,
            temperature: indoorTemperature,
          }),
          dewPointSignal: dewPointTemperature({
            relativeHumidity: indoorHumidity,
            temperature: indoorTemperature,
          }),
          wallSurfaceSignal: wallSurfaceTemperature({
            indoorTemperature,
            outdoorTemperature,
            thermalResistance,
            thermalTransmittance,
          }),
          moldRiskSignal: moldRisk({
            dewPointTemperature: dewPointTemperature({
              relativeHumidity: indoorHumidity,
              temperature: indoorTemperature,
            }, {id: 'haic_office_dew_point_helper'}),
            wallSurfaceTemperature: wallSurfaceTemperature({
              indoorTemperature,
              outdoorTemperature,
              thermalResistance,
              thermalTransmittance,
            }, {id: 'haic_office_wall_helper'}),
          }),
          targetTemperatureSignal: targetTemperature({
            thermostats: [officeThermostat],
            indoorTargetTemperatureConfig: indoorTargetConfig,
          }),
        };
      },
      area,
    );

    entityOf(signals.indoorTemperature).value = 21;
    entityOf(signals.indoorHumidity).value = 50;
    entityOf(signals.outdoorTemperature).value = 5;

    assert.equal(signals.absoluteHumiditySignal.stateClass, 'measurement');
    assert.equal(signals.absoluteHumiditySignal.icon, 'mdi:water');
    assert.equal(entityOf(signals.absoluteHumiditySignal).toHassState().attributes['area_id'], 'office');

    assert.equal(signals.dewPointSignal.stateClass, 'measurement');
    assert.equal(signals.dewPointSignal.icon, 'mdi:thermometer-water');

    assert.equal(signals.wallSurfaceSignal.stateClass, 'measurement');
    assert.equal(signals.wallSurfaceSignal.icon, 'mdi:home-thermometer-outline');

    assert.equal(signals.targetTemperatureSignal.stateClass, 'measurement');
    assert.equal(signals.targetTemperatureSignal.icon, 'mdi:thermometer-auto');

    assert.equal(signals.moldRiskSignal.stateClass, 'measurement');
    assert.equal(typeof signals.moldRiskSignal(), 'number');
    assert.ok(signals.moldRiskSignal.icon?.startsWith('mdi:'));
  });

  it('assigns measurement state_class and descriptive icons on ventilation necessity sub-sensor presets', () => {
    environment = createTestSignalEnvironment();
    const area = {id: 'kitchen', name: 'Kitchen'};

    const presets = runInTestContext(
      environment,
      () => {
        const numberSignal = haEntity<number>('sensor.dummy_num', {friendlyName: 'Dummy Num'});
        const configNumber = configSignal(1, {id: '#config_dummy_num', friendlyName: 'Dummy Config Num'});
        const configBool = configSignal(false, {id: '#config_dummy_bool', friendlyName: 'Dummy Config Bool'});
        const time = timeSensor();

        return [
          {
            signal: scheduledVentilation({
              ventilationSchedule: Object.assign(
                () => false,
                {
                  getLastUpdateTimestamp: () => time(),
                  state: {attributes: {nextEvent: ''}},
                  getNextActiveEvent: () => null,
                },
              ) as unknown as Parameters<typeof scheduledVentilation>[0]['ventilationSchedule'],
              timeSensor: time,
            }),
            expectedIcon: 'mdi:calendar-clock',
          },
          {
            signal: ventilationNecessityDueToCarbonDioxide({
              carbonDioxide: numberSignal,
              problemThreshold: configNumber,
              criticalThreshold: configNumber,
            }),
            expectedIcon: 'mdi:molecule-co2',
          },
          {
            signal: ventilationNecessityDueToRelativeHumidity({
              relativeHumidity: numberSignal,
              problemThreshold: configNumber,
              criticalThreshold: configNumber,
            }),
            expectedIcon: 'mdi:water-percent',
          },
          {
            signal: ventilationNecessityDueToTargetTemperature({
              indoorTemperature: numberSignal,
              targetTemperature: numberSignal,
              outdoorTemperature: numberSignal,
              thermostats: [],
            }),
            expectedIcon: 'mdi:thermometer-lines',
          },
          {
            signal: ventilationNecessityDueToAbsoluteHumidity({
              indoorAbsoluteHumidity: numberSignal,
              outdoorAbsoluteHumidity: numberSignal,
            }),
            expectedIcon: 'mdi:water-sync',
          },
          {
            signal: ventilationNecessityDueToVentilationTime({
              isVentilating: () => false,
              getLastAggregatedVentilationEvent: () => null,
              targetTemperature: numberSignal,
              outdoorTemperature: numberSignal,
              timeSensor: time,
            }),
            expectedIcon: 'mdi:timer-outline',
          },
          {
            signal: ventilationNecessityDueToBadOutdoorAir({
              outdoorAirQuality: numberSignal,
            }),
            expectedIcon: 'mdi:air-filter',
          },
          {
            signal: ventilationNecessityDueToBadWeather({
              weather: null,
              unaffectedByBadWeather: configBool,
            }),
            expectedIcon: 'mdi:weather-lightning-rainy',
          },
        ];
      },
      area,
    );

    for (const presetEntry of presets) {
      assert.equal(presetEntry.signal.stateClass, 'measurement');
      assert.equal(presetEntry.signal.icon, presetEntry.expectedIcon);
    }
  });

  it('configures dynamic icons and attributes on controls and binary_sensor domain on announcement triggers', () => {
    environment = createTestSignalEnvironment();
    const area = {id: 'bedroom', name: 'Bedroom'};

    const {announcementTrigger, lightControl, tempControl, necessitySignal} = runInTestContext(
      environment,
      () => {
        const necessity = haEntity<number>('haic_bedroom_ventilation_necessity', {
          friendlyName: 'Bedroom Ventilation Necessity',
        });
        const time = timeSensor();

        return {
          necessitySignal: necessity,
          announcementTrigger: ventilationNecessityAnnouncement(
            {
              ventilationNecessity: necessity,
              operation: (left, right) => left >= right,
              operatorName: 'equal_or_greater_than',
              threshold: 0.7,
              debounceTimeMilliseconds: 60_000,
              announcement: 'Open the window',
              sendAnnouncement: async () => true,
            },
            {
              id: 'haic_bedroom_open_alert',
              friendlyName: 'Bedroom Open Alert',
            },
          ),
          lightControl: notificationLightControl(
            {
              ventilationNecessity: necessity,
              isVentilating: () => false,
              notificationSchedule: null,
              notificationLight: null,
            },
            {
              id: 'haic_bedroom_notification_light_control',
              friendlyName: 'Bedroom Notification Light Control',
            },
          ),
          tempControl: temperatureControl(
            {
              thermostats: [],
              getHeatingSchedule: () => null,
              timeSensor: time,
              nextAlarmSensor: null,
              getPreheatOffsetSensor: () => null,
            },
            {
              id: 'haic_bedroom_temperature_control',
              friendlyName: 'Bedroom Temperature Control',
            },
          ),
        };
      },
      area,
    );

    entityOf(necessitySignal).value = 0.2;
    entityOf(announcementTrigger).update(true);
    const triggerStateOff = entityOf(announcementTrigger).toHassState();
    assert.equal(announcementTrigger.hassDomain, 'binary_sensor');
    assert.equal(triggerStateOff.state, 'off');
    assert.equal(triggerStateOff.attributes.icon, 'mdi:bullhorn-outline');
    assert.equal(triggerStateOff.attributes['threshold'], 0.7);
    assert.equal(triggerStateOff.attributes['operator'], 'equal_or_greater_than');
    assert.equal(triggerStateOff.attributes['debounce_seconds'], 60);

    entityOf(necessitySignal).value = 0.9;
    entityOf(announcementTrigger).update(true);
    const triggerStateOn = entityOf(announcementTrigger).toHassState();
    assert.equal(triggerStateOn.state, 'on');
    assert.equal(triggerStateOn.attributes.icon, 'mdi:bullhorn');

    entityOf(lightControl).update(true);
    const lightState = entityOf(lightControl).toHassState();
    assert.equal(lightState.attributes.device_class, 'timestamp');
    assert.equal(lightState.attributes.icon, 'mdi:lightbulb-off-outline');
    assert.equal(lightState.attributes['light_on'], false);

    entityOf(tempControl).update(true);
    const tempState = entityOf(tempControl).toHassState();
    assert.equal(tempState.attributes.device_class, 'timestamp');
    assert.equal(tempState.attributes.icon, 'mdi:thermostat-off');
    assert.equal(tempState.attributes['active_reason'], 'inactive');
    assert.equal(tempState.attributes['target_preset'], 'eco');
  });
});

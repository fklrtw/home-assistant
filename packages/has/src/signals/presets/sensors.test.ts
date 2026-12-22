import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {DateTime} from 'luxon';
import {entityOf} from '../facade.js';
import {createTestSignalEnvironment, runInTestContext, type TestSignalEnvironment} from '../../../test/signal-helpers.js';
import {
  airQualityIndexSensor,
  announcementTargetEntity,
  carbonDioxideSensor,
  nextAlarmSensor,
  preheatOffsetSensor,
  relativeHumiditySensor,
  temperatureSensor,
} from './sensors.js';

describe('sensor presets', () => {
  const activeEnvironments: TestSignalEnvironment[] = [];

  afterEach(() => {
    while (activeEnvironments.length > 0) {
      activeEnvironments.pop()!.registry.destroy();
    }
  });

  it('preserves device classes, units, and coercions for numeric root sensor presets', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    const sensors = runInTestContext(environment, () => ({
      temperature: temperatureSensor('sensor.preset_temp', {friendlyName: 'Temperature'}),
      humidity: relativeHumiditySensor('sensor.preset_rh', {friendlyName: 'Humidity'}),
      co2: carbonDioxideSensor('sensor.preset_co2', {friendlyName: 'CO2'}),
      aqi: airQualityIndexSensor('sensor.preset_aqi', {friendlyName: 'AQI'}),
    }));

    assert.equal(sensors.temperature.deviceClass, 'temperature');
    assert.equal(sensors.temperature.unitOfMeasurement, '°C');
    entityOf(sensors.temperature).value = '21.36';
    assert.equal(sensors.temperature(), 21.4);

    assert.equal(sensors.humidity.deviceClass, 'humidity');
    assert.equal(sensors.humidity.unitOfMeasurement, '%');
    entityOf(sensors.humidity).value = '55.24';
    assert.equal(sensors.humidity(), 55.2);

    assert.equal(sensors.co2.deviceClass, 'carbon_dioxide');
    assert.equal(sensors.co2.unitOfMeasurement, 'ppm');
    entityOf(sensors.co2).value = '812.6';
    assert.equal(sensors.co2(), 812);

    assert.equal(sensors.aqi.deviceClass, 'aqi');
    entityOf(sensors.aqi).value = '2.4';
    assert.equal(sensors.aqi(), 2);
  });

  it('configures nextAlarmSensor, preheatOffsetSensor, and announcementTargetEntity with expected coercions', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    const {nextAlarm, preheatOffset, target} = runInTestContext(environment, () => ({
      nextAlarm: nextAlarmSensor('sensor.preset_alarm', {friendlyName: 'Next Alarm'}),
      preheatOffset: preheatOffsetSensor('input_number.preset_preheat', {friendlyName: 'Preheat Offset'}),
      target: announcementTargetEntity('media_player.preset_speaker', {friendlyName: 'Speaker'}),
    }));

    const alarmIso = '2026-12-22T07:30:00.000Z';
    entityOf(nextAlarm).value = alarmIso;
    assert.ok(DateTime.isDateTime(nextAlarm()));
    assert.equal(nextAlarm()!.toMillis(), DateTime.fromISO(alarmIso).toMillis());

    entityOf(preheatOffset).value = '45.7';
    assert.equal(preheatOffset(), 45);
    assert.equal(preheatOffset.isStale(), false);

    entityOf(target).value = 'idle';
    assert.equal(target(), 'idle');
  });
});

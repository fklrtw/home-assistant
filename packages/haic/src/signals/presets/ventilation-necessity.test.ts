import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import type {IndoorClimateArea} from '../../features/indoor-climate.js';
import {
  carbonDioxideSensor,
  configSignal,
  entityOf,
  relativeHumiditySensor,
  temperatureSensor,
  thermostat,
  weatherSensor,
} from '@fklrtw/has';
import {createTestSignalEnvironment, runInTestContext, type TestSignalEnvironment} from '../../../test/signal-helpers.js';
import {
  ventilationNecessityDueToAbsoluteHumidity,
  ventilationNecessityDueToBadOutdoorAir,
  ventilationNecessityDueToBadWeather,
  ventilationNecessityDueToCarbonDioxide,
  ventilationNecessityDueToRelativeHumidity,
  ventilationNecessityDueToTargetTemperature,
} from './ventilation-necessity.js';

describe('ventilation-necessity presets', () => {
  const activeEnvironments: TestSignalEnvironment[] = [];

  afterEach(() => {
    while (activeEnvironments.length > 0) {
      activeEnvironments.pop()!.registry.destroy();
    }
  });

  it('computes CO2 and relative humidity necessity factors from explicit threshold configs', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);
    const fakeArea = {id: 'office', name: 'Office'} as unknown as IndoorClimateArea;

    const {co2, rh, co2Factor, rhFactor} = runInTestContext(environment, () => {
      const co2 = carbonDioxideSensor('sensor.office_co2', {friendlyName: 'Office CO2'});
      const rh = relativeHumiditySensor('sensor.office_rh', {friendlyName: 'Office RH'});
      const co2Problem = configSignal<number>(750, {id: '#config_co2_problem', friendlyName: 'CO2 problem'});
      const co2Critical = configSignal<number>(2000, {id: '#config_co2_critical', friendlyName: 'CO2 critical'});
      const rhProblem = configSignal<number>(60, {id: '#config_rh_problem', friendlyName: 'RH problem'});
      const rhCritical = configSignal<number>(80, {id: '#config_rh_critical', friendlyName: 'RH critical'});

      return {
        co2,
        rh,
        co2Factor: ventilationNecessityDueToCarbonDioxide({
          carbonDioxide: co2,
          problemThreshold: co2Problem,
          criticalThreshold: co2Critical,
        }),
        rhFactor: ventilationNecessityDueToRelativeHumidity({
          relativeHumidity: rh,
          problemThreshold: rhProblem,
          criticalThreshold: rhCritical,
        }),
      };
    }, fakeArea);

    assert.equal(co2Factor.id, 'haic_office_ventilation_necessity_due_to_carbon_dioxide');
    assert.equal(rhFactor.id, 'haic_office_ventilation_necessity_due_to_relative_humidity');
    assert.equal(co2Factor(), null);
    assert.equal(rhFactor(), null);

    entityOf(co2).value = 600;
    entityOf(rh).value = 70;
    entityOf(co2Factor).update(true);
    entityOf(rhFactor).update(true);

    assert.equal(co2Factor(), 0);
    assert.equal(rhFactor(), 0.5);

    entityOf(co2).value = 1375;
    entityOf(co2Factor).update(true);
    assert.equal(co2Factor(), 0.5);
  });

  it('computes bad weather, bad outdoor air, absolute humidity, and target temperature factors', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);
    const fakeArea = {id: 'living_room', name: 'Living Room'} as unknown as IndoorClimateArea;

    const signals = runInTestContext(environment, () => {
      const weather = weatherSensor('weather.home', {friendlyName: 'Weather'});
      const unaffected = configSignal<boolean>(false, {id: '#config_room_unaffected', friendlyName: 'Unaffected'});
      const aqi = carbonDioxideSensor('sensor.aqi', {friendlyName: 'AQI'});
      const indoorAh = temperatureSensor('sensor.indoor_ah', {friendlyName: 'Indoor AH'});
      const outdoorAh = temperatureSensor('sensor.outdoor_ah', {friendlyName: 'Outdoor AH'});
      const indoorTemp = temperatureSensor('sensor.indoor_temp', {friendlyName: 'Indoor Temp'});
      const targetTemp = temperatureSensor('sensor.target_temp', {friendlyName: 'Target Temp'});
      const outdoorTemp = temperatureSensor('sensor.outdoor_temp', {friendlyName: 'Outdoor Temp'});
      const roomThermostat = thermostat('climate.lr', {friendlyName: 'LR Thermostat', platform: null});

      return {
        weather,
        unaffected,
        aqi,
        indoorAh,
        outdoorAh,
        indoorTemp,
        targetTemp,
        outdoorTemp,
        roomThermostat,
        badWeather: ventilationNecessityDueToBadWeather({weather, unaffectedByBadWeather: unaffected}),
        badAqi: ventilationNecessityDueToBadOutdoorAir({outdoorAirQuality: aqi}),
        absHumidity: ventilationNecessityDueToAbsoluteHumidity({
          indoorAbsoluteHumidity: indoorAh,
          outdoorAbsoluteHumidity: outdoorAh,
        }),
        targetTemperature: ventilationNecessityDueToTargetTemperature({
          indoorTemperature: indoorTemp,
          targetTemperature: targetTemp,
          outdoorTemperature: outdoorTemp,
          thermostats: [roomThermostat],
        }),
      };
    }, fakeArea);

    entityOf(signals.weather).value = 'pouring';
    entityOf(signals.badWeather).update(true);
    assert.equal(signals.badWeather(), -1);

    signals.unaffected.set(true);
    assert.equal(signals.badWeather(), 0);

    entityOf(signals.aqi).value = 5;
    entityOf(signals.badAqi).update(true);
    assert.equal(signals.badAqi(), -1);

    entityOf(signals.indoorAh).value = 5;
    entityOf(signals.outdoorAh).value = 10;
    entityOf(signals.absHumidity).update(true);
    assert.equal(signals.absHumidity(), -0.5);

    entityOf(signals.indoorTemp).value = 25;
    entityOf(signals.targetTemp).value = 20;
    entityOf(signals.outdoorTemp).value = 15;
    entityOf(signals.roomThermostat).value = 'off';
    entityOf(signals.targetTemperature).update(true);
    assert.equal(signals.targetTemperature(), 0.25);

    // Heating thermostat blocks cool-down benefit.
    entityOf(signals.roomThermostat).value = 'heat';
    entityOf(signals.targetTemperature).update(true);
    assert.equal(signals.targetTemperature(), 0);
  });
});

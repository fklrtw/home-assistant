import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import type {IndoorClimateArea} from '../../features/indoor-climate.js';
import {
  configSignal,
  entityOf,
  presetIdentity,
  relativeHumiditySensor,
  temperatureSensor,
  thermostat,
} from '@fklrtw/has';
import {createTestSignalEnvironment, runInTestContext, type TestSignalEnvironment} from '../../../test/signal-helpers.js';
import {
  absoluteHumidity,
  dewPointTemperature,
  moldRisk,
  targetTemperature,
  wallSurfaceTemperature,
} from './building-physics.js';

describe('building-physics presets', () => {
  const activeEnvironments: TestSignalEnvironment[] = [];

  afterEach(() => {
    while (activeEnvironments.length > 0) {
      activeEnvironments.pop()!.registry.destroy();
    }
  });

  it('derives default presetIdentity with and without area and respects explicit overrides', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    const fakeArea = {id: 'living_room', name: 'Living Room'} as unknown as IndoorClimateArea;

    const globalIdentity = runInTestContext(environment, () => presetIdentity('dew_point_temperature'));
    assert.deepEqual(globalIdentity, {
      id: 'haic_dew_point_temperature',
      friendlyName: 'dew point temperature',
    });

    const areaIdentity = runInTestContext(environment, () => presetIdentity('dew_point_temperature'), fakeArea);
    assert.deepEqual(areaIdentity, {
      id: 'haic_living_room_dew_point_temperature',
      friendlyName: 'Living Room dew point temperature',
    });

    const overrideIdentity = runInTestContext(
      environment,
      () => presetIdentity('dew_point_temperature', {id: 'haic_outdoor_dew_point_temperature', friendlyName: 'Outdoor dew point temperature'}),
      fakeArea,
    );
    assert.deepEqual(overrideIdentity, {
      id: 'haic_outdoor_dew_point_temperature',
      friendlyName: 'Outdoor dew point temperature',
    });
  });

  it('computes absoluteHumidity, dewPointTemperature, wallSurfaceTemperature, and moldRisk with null handling and dependency tracking', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);
    const fakeArea = {id: 'office', name: 'Office'} as unknown as IndoorClimateArea;

    const signals = runInTestContext(environment, () => {
      const indoorTemp = temperatureSensor('sensor.office_temp', {friendlyName: 'Office Temperature'});
      const indoorHumidity = relativeHumiditySensor('sensor.office_rh', {friendlyName: 'Office RH'});
      const outdoorTemp = temperatureSensor('sensor.outdoor_temp', {friendlyName: 'Outdoor Temperature'});
      const thermalResistance = configSignal<number>(0.13, {
        id: '#config_thermal_resistance',
        friendlyName: 'Thermal resistance',
      });
      const thermalTransmittance = configSignal<number>(1.8, {
        id: '#config_room_office_thermal_transmittance',
        friendlyName: 'Thermal transmittance',
      });
      const absHumidity = absoluteHumidity({temperature: indoorTemp, relativeHumidity: indoorHumidity});
      const dewPoint = dewPointTemperature({temperature: indoorTemp, relativeHumidity: indoorHumidity});
      const wallTemp = wallSurfaceTemperature({
        indoorTemperature: indoorTemp,
        outdoorTemperature: outdoorTemp,
        thermalResistance,
        thermalTransmittance,
      });
      const mold = moldRisk({dewPointTemperature: dewPoint, wallSurfaceTemperature: wallTemp});

      return {indoorTemp, indoorHumidity, outdoorTemp, absHumidity, dewPoint, wallTemp, mold};
    }, fakeArea);

    assert.equal(signals.absHumidity.id, 'haic_office_absolute_humidity');
    assert.equal(signals.absHumidity.deviceClass, 'absolute_humidity');
    assert.equal(signals.absHumidity.unitOfMeasurement, 'g/m³');
    assert.equal(signals.dewPoint.id, 'haic_office_dew_point_temperature');
    assert.equal(signals.dewPoint.deviceClass, 'temperature');
    assert.equal(signals.dewPoint.unitOfMeasurement, '°C');
    assert.equal(signals.wallTemp.id, 'haic_office_outer_walls_inner_surface_temperature');
    assert.equal(signals.mold.id, 'haic_office_mold_risk');

    // Uninitialized upstream values produce null.
    assert.equal(signals.absHumidity(), null);
    assert.equal(signals.dewPoint(), null);
    assert.equal(signals.wallTemp(), null);
    assert.equal(signals.mold(), null);

    entityOf(signals.indoorTemp).value = 21;
    entityOf(signals.indoorHumidity).value = 55;
    entityOf(signals.outdoorTemp).value = 0;

    entityOf(signals.absHumidity).update(true);
    entityOf(signals.dewPoint).update(true);
    entityOf(signals.wallTemp).update(true);
    entityOf(signals.mold).update(true);

    assert.equal(typeof signals.absHumidity(), 'number');
    assert.equal(typeof signals.dewPoint(), 'number');
    assert.equal(signals.wallTemp(), 16.1);
    assert.ok(signals.mold() !== null && signals.mold()! >= 0 && signals.mold()! <= 1);

    // Extreme condensation (cold wall below dew point) clamps moldRisk to 1.
    entityOf(signals.outdoorTemp).value = -40;
    entityOf(signals.wallTemp).update(true);
    entityOf(signals.mold).update(true);
    assert.equal(signals.mold(), 1);

    assert.deepEqual(
      Array.from(environment.registry.getDependencyMap().get('haic_office_mold_risk') ?? []).sort(),
      ['haic_office_dew_point_temperature', 'haic_office_outer_walls_inner_surface_temperature'],
    );
  });

  it('computes targetTemperature from heating thermostats or falls back to indoorTargetTemperatureConfig', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);
    const fakeArea = {id: 'bedroom', name: 'Bedroom'} as unknown as IndoorClimateArea;

    const {targetConfig, heatingThermostat, target} = runInTestContext(environment, () => {
      const targetConfig = configSignal<number>(19, {
        id: '#config_room_bedroom_target',
        friendlyName: 'Bedroom target',
      });
      const heatingThermostat = thermostat('climate.bedroom_thermostat', {
        friendlyName: 'Bedroom thermostat',
        platform: 'versatile_thermostat',
      });
      const target = targetTemperature({
        thermostats: [heatingThermostat],
        indoorTargetTemperatureConfig: targetConfig,
      });

      return {targetConfig, heatingThermostat, target};
    }, fakeArea);

    assert.equal(target.id, 'haic_bedroom_target_temperature');
    assert.equal(target.deviceClass, 'temperature');
    assert.equal(target.unitOfMeasurement, '°C');

    // No heating thermostat -> fallback to config.
    entityOf(heatingThermostat).value = 'off';
    entityOf(target).update(true);
    assert.equal(target(), 19);

    // Heating thermostat with explicit setpoint -> uses thermostat attribute temperature.
    heatingThermostat.state.attributes = {
      ...heatingThermostat.state.attributes,
      temperature: 22.5,
    };
    entityOf(heatingThermostat).value = 'heat';
    entityOf(target).update(true);
    assert.equal(target(), 22.5);

    // Updating fallback config propagates when no thermostat is heating.
    entityOf(heatingThermostat).value = 'off';
    targetConfig.set(17.5);
    assert.equal(target(), 17.5);
  });
});

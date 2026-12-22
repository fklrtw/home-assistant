import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {entityOf} from '../facade.js';
import {createTestSignalEnvironment, runInTestContext, type TestSignalEnvironment} from '../../../test/signal-helpers.js';
import {light, schedule, thermostat, timeSensor, weatherSensor, windowSensor} from './specialized.js';

describe('specialized presets', () => {
  const activeEnvironments: TestSignalEnvironment[] = [];

  afterEach(() => {
    while (activeEnvironments.length > 0) {
      activeEnvironments.pop()!.registry.destroy();
    }
  });

  it('exposes WeatherSignal predicates', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    const weather = runInTestContext(environment, () =>
      weatherSensor('weather.test_home', {friendlyName: 'Test Weather'}));

    entityOf(weather).value = 'sunny';
    assert.equal(weather.isGood(), true);
    assert.equal(weather.isBad(), false);
    assert.equal(weather.isVeryBad(), false);

    entityOf(weather).value = 'rainy';
    assert.equal(weather.isBad(), true);

    entityOf(weather).value = 'pouring';
    assert.equal(weather.isVeryBad(), true);
  });

  it('exposes WindowSignal, LightSignal, ScheduleSignal, and TimeSignal domain methods', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    // Stub schedule definition fetch used by Registry.addEntity for Schedule entities.
    (environment.registry.api as unknown as {getScheduleDefinition: () => Promise<Record<string, unknown>>})
      .getScheduleDefinition = async () => ({});

    const {windowFacade, lightFacade, scheduleFacade, timeFacade} = runInTestContext(environment, () => ({
      windowFacade: windowSensor('binary_sensor.test_window', {friendlyName: 'Test Window'}),
      lightFacade: light('light.test_light', {friendlyName: 'Test Light'}),
      scheduleFacade: schedule('schedule.test_schedule', {friendlyName: 'Test Schedule'}),
      timeFacade: timeSensor(),
    }));

    try {
      assert.equal(windowFacade.deviceClass, 'window');

      lightFacade.setBrightness(128);
      lightFacade.setRGBColor([255, 100, 0]);
      assert.equal(lightFacade.state.attributes.brightness, 128);
      assert.deepEqual(lightFacade.state.attributes.rgbColor, [255, 100, 0]);

      assert.equal(typeof scheduleFacade.getActiveIntervalsBetween, 'function');
      assert.equal(typeof scheduleFacade.getNextActiveEvent, 'function');
      assert.equal(typeof scheduleFacade.getLastUpdateTimestamp, 'function');

      assert.equal(timeFacade.id, '#time');
      assert.equal(typeof timeFacade.valueOf(), 'number');
    } finally {
      timeFacade.destroy();
    }
  });

  it('requires an area in context for thermostat()', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    assert.throws(() => {
      runInTestContext(environment, () => {
        thermostat('climate.no_area', {friendlyName: 'Thermostat', platform: 'versatile_thermostat'});
      });
    }, /requires an area/);
  });
});

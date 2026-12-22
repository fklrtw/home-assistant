import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import pino from 'pino';
import {API} from '../../api.js';
import {Registry} from '../../registry.js';
import {WeatherCondition, WeatherSensor} from './weather.js';

describe('WeatherSensor', () => {
  it('classifies good, bad, very bad, neutral, and null weather conditions', () => {
    const silentLogger = pino({level: 'silent'});
    const api = new API('http://localhost:8123', 'test-token', {minimumQueueDelayMs: 0}, silentLogger);
    const registry = new Registry(api, silentLogger);

    try {
      const weatherSensor = new WeatherSensor('weather.home', 'Home Weather', registry, silentLogger);

      assert.equal(weatherSensor.isGood(), false);
      assert.equal(weatherSensor.isBad(), false);
      assert.equal(weatherSensor.isVeryBad(), false);

      weatherSensor.value = 'sunny';
      assert.equal(weatherSensor.isGood(), true);
      assert.equal(weatherSensor.isBad(), false);
      assert.equal(weatherSensor.isVeryBad(), false);

      weatherSensor.value = 'rainy';
      assert.equal(weatherSensor.isGood(), false);
      assert.equal(weatherSensor.isBad(), true);
      assert.equal(weatherSensor.isVeryBad(), false);

      weatherSensor.value = 'pouring';
      assert.equal(weatherSensor.isGood(), false);
      assert.equal(weatherSensor.isBad(), false);
      assert.equal(weatherSensor.isVeryBad(), true);

      weatherSensor.value = 'cloudy';
      assert.equal(weatherSensor.isGood(), false);
      assert.equal(weatherSensor.isBad(), false);
      assert.equal(weatherSensor.isVeryBad(), false);

      assert.equal(WeatherCondition.sunny, 'Sunshine');
    } finally {
      registry.destroy();
    }
  });
});

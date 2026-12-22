import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import pino from 'pino';
import {API} from '../../api.js';
import {Registry} from '../../registry.js';
import {WindowSensor} from './window.js';

describe('WindowSensor', () => {
  it('coerces Home Assistant on/off states to booleans and preserves window metadata', () => {
    const silentLogger = pino({level: 'silent'});
    const api = new API('http://localhost:8123', 'test-token', {minimumQueueDelayMs: 0}, silentLogger);
    const registry = new Registry(api, silentLogger);

    try {
      const windowSensor = new WindowSensor(
        'binary_sensor.bedroom_window',
        'Bedroom Window',
        registry,
        silentLogger,
        {id: 'bedroom', name: 'Bedroom'},
      );

      assert.equal(windowSensor.deviceClass, 'window');
      assert.deepEqual(windowSensor.area, {id: 'bedroom', name: 'Bedroom'});

      windowSensor.state = {
        entity_id: 'binary_sensor.bedroom_window',
        state: 'on',
        attributes: {},
      };
      assert.equal(windowSensor.value, true);

      windowSensor.state = {
        entity_id: 'binary_sensor.bedroom_window',
        state: 'off',
        attributes: {},
      };
      assert.equal(windowSensor.value, false);

      windowSensor.state = {
        entity_id: 'binary_sensor.bedroom_window',
        state: 'unavailable',
        attributes: {},
      };
      assert.equal(windowSensor.value, null);
    } finally {
      registry.destroy();
    }
  });
});

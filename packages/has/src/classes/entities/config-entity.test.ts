import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import pino from 'pino';
import {API} from '../api.js';
import {Registry} from '../registry.js';
import {ComputedEntity} from './computed.js';
import {ConfigEntity} from './config-entity.js';

describe('ConfigEntity', () => {
  it('stores initial value, is never stale, and propagates forced updates only when value changes', () => {
    const silentLogger = pino({level: 'silent'});
    const api = new API('http://localhost:8123', 'test-token', {minimumQueueDelayMs: 0}, silentLogger);
    api.sendEntityState = async () => {};
    const registry = new Registry(api, silentLogger);

    try {
      const targetTemperatureConfig = new ConfigEntity<number>(
        '#config_target_temperature',
        'Target Temperature',
        20,
        registry,
        silentLogger,
      );

      let computeCount = 0;
      const doubledTarget = new ComputedEntity<number>(
        'test_doubled_target',
        'Doubled Target',
        registry,
        () => {
          computeCount += 1;
          return (targetTemperatureConfig.value ?? 0) * 2;
        },
        {minimumLatency: {seconds: 60}},
        silentLogger,
      );

      assert.equal(targetTemperatureConfig.isStale(), false);
      assert.equal(doubledTarget.value, 40);
      assert.equal(computeCount, 1);

      // Setting the same value must be a no-op.
      assert.equal(targetTemperatureConfig.setConfigValue(20), false);
      assert.equal(computeCount, 1);

      // Setting a different value forces downstream recomputation even inside minimumLatency.
      assert.equal(targetTemperatureConfig.setConfigValue(22), true);
      assert.equal(targetTemperatureConfig.untrackedValue, 22);
      assert.equal(doubledTarget.untrackedValue, 44);
      assert.equal(computeCount, 2);
    } finally {
      registry.destroy();
    }
  });
});

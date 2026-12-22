import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {DateTime} from 'luxon';
import pino from 'pino';
import {API} from '../api.js';
import {Registry} from '../registry.js';
import {TimeSensor} from './time.js';

describe('TimeSensor', () => {
  it('initializes #time with a valid DateTime, exposes epoch valueOf(), and clears its interval on destroy()', () => {
    const silentLogger = pino({level: 'silent'});
    const api = new API('http://localhost:8123', 'test-token', {minimumQueueDelayMs: 0}, silentLogger);
    const registry = new Registry(api, silentLogger);
    const timeSensor = new TimeSensor(registry, silentLogger);

    try {
      assert.equal(timeSensor.id, '#time');
      assert.ok(timeSensor.value instanceof DateTime);
      assert.equal(timeSensor.valueOf(), timeSensor.value.valueOf());

      // destroy() must be idempotent and leave no dangling timer.
      timeSensor.destroy();
      timeSensor.destroy();

      // When value is cleared to null, valueOf() still returns a current epoch number.
      timeSensor.value = null;
      const fallbackTimestamp = timeSensor.valueOf();
      assert.equal(typeof fallbackTimestamp, 'number');
      assert.ok(Number.isFinite(fallbackTimestamp));
    } finally {
      timeSensor.destroy();
      registry.destroy();
    }
  });
});

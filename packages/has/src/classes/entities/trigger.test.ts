import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import pino from 'pino';
import {API} from '../api.js';
import {Registry} from '../registry.js';
import {ComputedEntity} from './computed.js';
import {Trigger} from './trigger.js';

describe('Trigger', () => {
  it('extends ComputedEntity and evaluates its computation callback', () => {
    const silentLogger = pino({level: 'silent'});
    const api = new API('http://localhost:8123', 'test-token', {minimumQueueDelayMs: 0}, silentLogger);
    api.sendEntityState = async () => {};
    const registry = new Registry(api, silentLogger);

    try {
      const triggerEntity = new Trigger(
        'test_base_trigger',
        'Base Trigger',
        registry,
        () => true,
        {minimumLatency: {seconds: 0}},
        silentLogger,
      );

      assert.ok(triggerEntity instanceof ComputedEntity);
      assert.ok(triggerEntity instanceof Trigger);
      assert.equal(triggerEntity.value, true);
    } finally {
      registry.destroy();
    }
  });
});

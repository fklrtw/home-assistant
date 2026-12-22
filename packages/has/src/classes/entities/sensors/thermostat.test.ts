import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import pino from 'pino';
import {API} from '../../api.js';
import {Registry} from '../../registry.js';
import {Thermostat} from './thermostat.js';

describe('Thermostat', () => {
  it('configures thermostat metadata, area, and platform', () => {
    const silentLogger = pino({level: 'silent'});
    const api = new API('http://localhost:8123', 'test-token', {minimumQueueDelayMs: 0}, silentLogger);
    const registry = new Registry(api, silentLogger);

    try {
      const thermostat = new Thermostat(
        'climate.living_room',
        'Living Room Thermostat',
        registry,
        silentLogger,
        {id: 'living_room', name: 'Living Room'},
        'homematicip_local',
      );

      assert.equal(thermostat.id, 'climate.living_room');
      assert.equal(thermostat.deviceClass, 'thermostat');
      assert.equal(thermostat.platform, 'homematicip_local');
      assert.deepEqual(thermostat.area, {id: 'living_room', name: 'Living Room'});

      thermostat.state = {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: {
          preset_mode: 'comfort',
          preset_modes: ['comfort', 'eco'],
          temperature: 21,
        },
      };

      assert.equal(thermostat.value, 'heat');
      assert.equal(thermostat.state.attributes.presetMode, 'comfort');
      assert.equal(thermostat.state.attributes.temperature, 21);
    } finally {
      registry.destroy();
    }
  });
});

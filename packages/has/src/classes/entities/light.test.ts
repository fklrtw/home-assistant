import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import pino from 'pino';
import {API} from '../api.js';
import {Registry} from '../registry.js';
import {Light} from './light.js';

describe('Light', () => {
  it('updates local attributes and forwards turn_on/turn_off/apply service calls', async () => {
    const silentLogger = pino({level: 'silent'});
    const api = new API('http://localhost:8123', 'test-token', {minimumQueueDelayMs: 0}, silentLogger);
    const registry = new Registry(api, silentLogger);

    const recordedCalls: Array<{
      domain: string;
      service: string;
      serviceData: unknown;
      target: unknown;
    }> = [];

    api.callService = async (domain, service, serviceData, target) => {
      recordedCalls.push({domain, service, serviceData, target});
    };

    try {
      const notificationLight = new Light(
        'light.living_room_notification',
        'Living Room Notification Light',
        registry,
        silentLogger,
      );

      notificationLight.setBrightness(180);
      notificationLight.setRGBColor([255, 128, 0]);
      assert.equal(notificationLight.state.attributes.brightness, 180);
      assert.deepEqual(notificationLight.state.attributes.rgbColor, [255, 128, 0]);

      await notificationLight.turnOn(2);
      await notificationLight.turnOff();

      // apply() with falsy value calls turn_off.
      notificationLight.value = false;
      await notificationLight.apply(3);

      // apply() with truthy value and positive brightness calls turn_on.
      notificationLight.value = true;
      await notificationLight.apply(1);

      // apply() with brightness 0 calls turn_off even when value is true.
      notificationLight.setBrightness(0);
      await notificationLight.apply(1);

      assert.deepEqual(recordedCalls, [
        {
          domain: 'light',
          service: 'turn_on',
          serviceData: {brightness: 180, rgb_color: [255, 128, 0], transition: 2},
          target: {entity_id: 'light.living_room_notification'},
        },
        {
          domain: 'light',
          service: 'turn_off',
          serviceData: undefined,
          target: {entity_id: 'light.living_room_notification'},
        },
        {
          domain: 'light',
          service: 'turn_off',
          serviceData: undefined,
          target: {entity_id: 'light.living_room_notification'},
        },
        {
          domain: 'light',
          service: 'turn_on',
          serviceData: {brightness: 180, rgb_color: [255, 128, 0], transition: 1},
          target: {entity_id: 'light.living_room_notification'},
        },
        {
          domain: 'light',
          service: 'turn_off',
          serviceData: undefined,
          target: {entity_id: 'light.living_room_notification'},
        },
      ]);
    } finally {
      registry.destroy();
    }
  });
});

import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {equalOrGreaterThan} from '../../util.js';
import {entityOf, haEntity, light} from '@fklrtw/has';
import {createTestSignalEnvironment, runInTestContext, type TestSignalEnvironment} from '../../../test/signal-helpers.js';
import {
  computeVentilationNotificationLightState,
  notificationLightControl,
  ventilationNecessityAnnouncement,
} from './controls.js';

describe('control presets', () => {
  const activeEnvironments: TestSignalEnvironment[] = [];

  afterEach(() => {
    while (activeEnvironments.length > 0) {
      activeEnvironments.pop()!.registry.destroy();
    }
  });

  it('re-exports computeVentilationNotificationLightState', () => {
    assert.deepEqual(computeVentilationNotificationLightState(0.5, false, 1, false), {on: false});
  });

  it('ventilationNecessityAnnouncement triggers only on rising edges and respects debounce', (testContext) => {
    testContext.mock.timers.enable({apis: ['setTimeout']});

    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    const announcements: string[] = [];

    const {necessity, announcementTrigger} = runInTestContext(environment, () => {
      const necessity = haEntity<number>('haic_room_necessity', {friendlyName: 'Necessity'});
      const announcementTrigger = ventilationNecessityAnnouncement({
        ventilationNecessity: necessity,
        operation: equalOrGreaterThan,
        threshold: 0.75,
        debounceTimeMilliseconds: 1000,
        announcement: 'Ventilate now',
        sendAnnouncement: async (message) => {
          announcements.push(message);
          return true;
        },
      }, {id: 'haic_room_alert', friendlyName: 'Room alert'});

      return {necessity, announcementTrigger};
    });

    entityOf(necessity).value = 0.2;
    entityOf(announcementTrigger).update(true);
    assert.equal(announcementTrigger(), false);

    entityOf(necessity).value = 0.8;
    entityOf(announcementTrigger).update(true);
    assert.equal(announcementTrigger(), true);
    testContext.mock.timers.tick(500);
    assert.equal(announcements.length, 0);

    // Stay above threshold -> fires once when debounce completes.
    testContext.mock.timers.tick(500);
    assert.deepEqual(announcements, ['Ventilate now']);

    // Re-evaluation while still true does not re-fire.
    entityOf(announcementTrigger).update(true);
    testContext.mock.timers.tick(2000);
    assert.deepEqual(announcements, ['Ventilate now']);
  });

  it('notificationLightControl deduplicates unchanged target states', async () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    const serviceCalls: string[] = [];
    (environment.registry.api as unknown as {callService: (domain: string, service: string) => Promise<void>})
      .callService = async (_domain, service) => {
        serviceCalls.push(service);
      };

    const {necessity, control} = runInTestContext(environment, () => {
      const necessity = haEntity<number>('haic_light_test_necessity', {friendlyName: 'Necessity'});
      const targetLight = light('light.control_test', {friendlyName: 'Test Light'});
      const control = notificationLightControl({
        ventilationNecessity: necessity,
        isVentilating: () => false,
        notificationSchedule: null,
        notificationLight: targetLight,
      }, {
        id: 'haic_light_control_test',
        friendlyName: 'Light control test',
        minimumLatency: 0,
      });

      return {necessity, control};
    });

    entityOf(necessity).value = 0.8;
    entityOf(control).update(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(serviceCalls, ['turn_on']);

    // Same value re-evaluated -> no duplicate call.
    entityOf(control).update(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(serviceCalls, ['turn_on']);
  });
});

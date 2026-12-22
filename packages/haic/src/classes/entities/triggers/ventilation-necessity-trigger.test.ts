import assert from 'node:assert/strict';
import {DateTime} from 'luxon';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import type {ActionTarget, API, HassArea} from '@fklrtw/has';
import type {AppConfig} from '../../../config.js';
import {equalOrGreaterThan} from '../../../util.js';
import {announcementTargetEntity, entityOf, haEntity, runInEntityContext, ventilationNecessityAnnouncement} from '../../../signals/index.js';
import type {IndoorClimateHome} from '../../../features/indoor-climate.js';
import {createTestIndoorClimateArea, createTestIndoorClimateHome} from '../../../../test/feature-helpers.js';

/**
 * Create a baseline {@link AppConfig} fixture for announcement cooldown tests.
 *
 * @param notificationCooldownMinutes - Minimum minutes between announcements in the same room.
 * @returns Valid {@link AppConfig} object.
 */
function createCooldownTestConfig(
  notificationCooldownMinutes: number,
  announcementTriggers: AppConfig['announcement_triggers'] = [],
): AppConfig {
  return {
    outdoor_temperature_sensor: 'sensor.outdoor_temperature',
    outdoor_relative_humidity_sensor: 'sensor.outdoor_humidity',
    weather_sensor: null,
    outdoor_air_quality_index_sensor: null,
    next_alarm_sensor: null,
    indoor_target_temperature: 20,
    thermal_resistance: 0.13,
    thermal_transmittance: 1.8,
    carbon_dioxide_problem_threshold: 750,
    carbon_dioxide_critical_threshold: 2000,
    relative_humidity_problem_threshold: 60,
    relative_humidity_critical_threshold: 75,
    minimum_ventilation_duration: 5,
    ventilation_recency_inhibition_hours: 6,
    ventilation_enforcement_hours: 24,
    exclude_rooms: [],
    rooms_unaffected_by_bad_weather: [],
    room_overrides: [],
    notification_script: 'script.notification_send',
    notification_schedule: null,
    notification_cooldown: notificationCooldownMinutes,
    announcement_triggers: announcementTriggers,
    api_minimum_queue_delay: 0,
  };
}

/**
 * Recorded `sendAnnouncement` invocation captured by the mock API.
 */
interface RecordedAnnouncement {
  message: string;
  target: ActionTarget | undefined;
}

/**
 * Create a real {@link Home} and {@link Area} backed by a mock {@link API} for testing
 * per-room announcement cooldowns and {@link VentilationNecessityTrigger}.
 *
 * @param notificationCooldownMinutes - Initial `notification_cooldown` setting in minutes.
 * @returns Test context with `home`, `area`, `mockApi`, and `recordedAnnouncements`.
 */
function createAreaTestContext(
  notificationCooldownMinutes: number,
  announcementTriggers: AppConfig['announcement_triggers'] = [],
) {
  const logger = pino({level: 'silent'});
  const appConfig = createCooldownTestConfig(notificationCooldownMinutes, announcementTriggers);
  const recordedAnnouncements: RecordedAnnouncement[] = [];

  const mockApi = {
    async callService(
      _domain: string,
      _service: string,
      data?: {voice_announcement_message?: string; voice_announcement_target?: ActionTarget},
    ) {
      if (typeof data?.voice_announcement_message === 'string') {
        recordedAnnouncements.push({
          message: data.voice_announcement_message,
          target: data.voice_announcement_target,
        });
      }
    },
    async sendEntityState() {
      return undefined;
    },
  } as unknown as API;

  const home = createTestIndoorClimateHome(appConfig, mockApi, logger);

  const hassArea: HassArea = {
    area_id: 'living_room',
    name: 'Living Room',
    aliases: [],
    floor_id: 'ground_floor',
    humidity_entity_id: null,
    icon: 'mdi:sofa',
    labels: [],
    picture: null,
    temperature_entity_id: null,
    created_at: 0,
    modified_at: 0,
  };

  const area = createTestIndoorClimateArea(hassArea, home, logger);
  area.announcementTarget = runInEntityContext({registry: home.registry, logger, area}, () =>
    announcementTargetEntity('media_player.living_room_speaker', {friendlyName: 'Living Room Speaker'}));

  return {
    area,
    home,
    logger,
    mockApi,
    recordedAnnouncements,
  };
}

describe('Area.sendAnnouncement and notification_cooldown', () => {
  const activeHomes: IndoorClimateHome[] = [];

  afterEach(() => {
    while (activeHomes.length > 0) {
      activeHomes.pop()!.home.destroy();
    }
  });

  it('sends the first announcement and suppresses a second announcement within the cooldown window', async () => {
    const {area, home, recordedAnnouncements} = createAreaTestContext(15);
    activeHomes.push(home);

    const startTime = DateTime.fromISO('2026-12-08T10:00:00.000Z');

    const firstDispatched = await area.sendAnnouncement('Bitte lüften.', startTime);
    assert.equal(firstDispatched, true);
    assert.equal(recordedAnnouncements.length, 1);
    assert.deepEqual(recordedAnnouncements[0], {
      message: 'Bitte lüften.',
      target: {entity_id: 'media_player.living_room_speaker'},
    });

    // Different trigger/message 10 minutes later in the same room must still be suppressed.
    const secondDispatched = await area.sendAnnouncement(
      'Bitte unbedingt lüften',
      startTime.plus({minutes: 10}),
    );
    assert.equal(secondDispatched, false);
    assert.equal(recordedAnnouncements.length, 1);

    // Once 15 minutes have elapsed, the next announcement is allowed again.
    const thirdDispatched = await area.sendAnnouncement(
      'Bitte unbedingt lüften',
      startTime.plus({minutes: 15}),
    );
    assert.equal(thirdDispatched, true);
    assert.equal(recordedAnnouncements.length, 2);
  });

  it('allows back-to-back announcements when notification_cooldown is 0', async () => {
    const {area, home, recordedAnnouncements} = createAreaTestContext(0);
    activeHomes.push(home);

    const startTime = DateTime.fromISO('2026-12-08T10:00:00.000Z');

    assert.equal(await area.sendAnnouncement('First', startTime), true);
    assert.equal(await area.sendAnnouncement('Second', startTime.plus({seconds: 1})), true);
    assert.equal(recordedAnnouncements.length, 2);
  });

  it('applies the cooldown independently per announcement type', async () => {
    const {area, home, recordedAnnouncements} = createAreaTestContext(30);
    activeHomes.push(home);

    const startTime = DateTime.fromISO('2026-12-08T10:00:00.000Z');

    assert.equal(await area.sendAnnouncement('Ventilate', startTime, 'ventilation'), true);
    // A different type is not blocked by the ventilation announcement.
    assert.equal(await area.sendAnnouncement('Other', startTime.plus({minutes: 1}), 'other'), true);
    // The same type is still suppressed by its own cooldown.
    assert.equal(await area.sendAnnouncement('Ventilate again', startTime.plus({minutes: 2}), 'ventilation'), false);
    assert.equal(recordedAnnouncements.length, 2);
  });

  it('picks up live changes to home.appConfig.notification_cooldown immediately', async () => {
    const {area, home, recordedAnnouncements} = createAreaTestContext(30);
    activeHomes.push(home);

    const startTime = DateTime.fromISO('2026-12-08T10:00:00.000Z');

    assert.equal(await area.sendAnnouncement('First', startTime), true);
    assert.equal(await area.sendAnnouncement('Blocked', startTime.plus({minutes: 10})), false);

    // Lower cooldown to 5 minutes live without re-initializing Home.
    home.appConfig = createCooldownTestConfig(5);
    assert.equal(await area.sendAnnouncement('Allowed now', startTime.plus({minutes: 10})), true);
    assert.equal(recordedAnnouncements.length, 2);
  });

  it('returns false and skips API call when announcementTarget is null', async () => {
    const {area, home, recordedAnnouncements} = createAreaTestContext(15);
    activeHomes.push(home);
    area.announcementTarget = null;

    const dispatched = await area.sendAnnouncement('Bitte lüften.');
    assert.equal(dispatched, false);
    assert.equal(recordedAnnouncements.length, 0);
  });
});

describe('VentilationNecessityTrigger', () => {
  const activeHomes: IndoorClimateHome[] = [];

  afterEach(() => {
    while (activeHomes.length > 0) {
      activeHomes.pop()!.home.destroy();
    }
  });

  it('delegates to area.sendAnnouncement after debounceTime elapses', async () => {
    const {area, home, logger, recordedAnnouncements} = createAreaTestContext(15);
    activeHomes.push(home);

    const mockNecessitySensor = runInEntityContext({registry: home.registry, logger, area}, () =>
      haEntity<number>('#test_necessity', {friendlyName: 'Test necessity'}));
    entityOf(mockNecessitySensor).value = 0.8;

    runInEntityContext({registry: home.registry, logger, area}, () =>
      ventilationNecessityAnnouncement({
        ventilationNecessity: mockNecessitySensor,
        operation: equalOrGreaterThan,
        threshold: 0.5,
        debounceTimeMilliseconds: 30,
        announcement: 'Bitte lüften.',
        sendAnnouncement: (message) => area.sendAnnouncement(message, undefined, 'ventilation-necessity'),
      }, {
        id: '#test_living_room_trigger',
        friendlyName: 'Test living room trigger',
      }));

    home.registry.initializeComputedEntities();

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 60);
    });

    assert.equal(recordedAnnouncements.length, 1);
    assert.deepEqual(recordedAnnouncements[0], {
      message: 'Bitte lüften.',
      target: {entity_id: 'media_player.living_room_speaker'},
    });
  });

  it('creates Area triggers dynamically from appConfig.announcement_triggers', () => {
    const {area, home} = createAreaTestContext(15, [
      {
        id: 'custom_high_alert',
        operator: 'equal_or_greater_than',
        threshold: 0.6,
        debounce_seconds: 45,
        message: 'Open window now',
      },
      {
        id: 'custom_low_warning',
        operator: 'equal_or_lower_than',
        threshold: -0.4,
        debounce_seconds: 20,
        message: 'Close window now',
      },
    ]);
    activeHomes.push(home);

    assert.equal(area.triggers.length, 2);
    assert.equal(area.triggers[0]!.id, 'haic_living_room_custom_high_alert');
    assert.equal(area.triggers[0]!.friendlyName, 'Living Room custom high alert');
    assert.equal(area.triggers[1]!.id, 'haic_living_room_custom_low_warning');
    assert.equal(area.triggers[1]!.friendlyName, 'Living Room custom low warning');
  });

  it('creates zero announcement triggers when appConfig.announcement_triggers is empty', () => {
    const {area, home} = createAreaTestContext(15, []);
    activeHomes.push(home);

    assert.equal(area.triggers.length, 0);
  });
});

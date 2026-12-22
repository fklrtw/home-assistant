import assert from 'node:assert/strict';
import {DateTime} from 'luxon';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import type {AppConfig} from '../config.js';
import type {API, Entity, HassArea, HassDevice, HassEntity, HassState, Home} from '@fklrtw/has';
import {createIndoorClimateRuntime} from '../features/indoor-climate.js';
import {createTestIndoorClimateArea, createTestIndoorClimateHome} from '../../test/feature-helpers.js';
import {VentilationEvent} from './ventilation/ventilation-event.js';

/**
 * Create a baseline {@link AppConfig} fixture for {@link Area} unit tests.
 */
function createAreaTestConfig(): AppConfig {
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
    notification_script: null,
    notification_schedule: null,
    notification_cooldown: 15,
    announcement_triggers: [],
    api_minimum_queue_delay: 0,
  };
}

describe('Area.addVentilationEvent', () => {
  const activeHomes: Home[] = [];

  afterEach(() => {
    while (activeHomes.length > 0) {
      activeHomes.pop()!.destroy();
    }
  });

  it('retains the 100 most recent ventilation events when history exceeds 100 entries', () => {
    const logger = pino({level: 'silent'});
    const mockApi = {
      appConfig: createAreaTestConfig(),
      sendEntityState: async () => undefined,
      callService: async () => undefined,
      sendAnnouncement: async () => undefined,
    } as unknown as API;

    const home = createTestIndoorClimateHome(createAreaTestConfig(), mockApi, logger);
    activeHomes.push(home.home);

    const hassArea: HassArea = {
      area_id: 'living_room',
      name: 'Living Room',
      aliases: [],
      floor_id: 'ground',
      humidity_entity_id: null,
      icon: 'mdi:sofa',
      labels: [],
      picture: null,
      temperature_entity_id: null,
      created_at: 0,
      modified_at: 0,
    };

    const area = createTestIndoorClimateArea(hassArea, home, logger);
    const windowSensorStub = {id: 'binary_sensor.living_room_window'} as unknown as Entity<boolean>;

    // Add 60 open/close pairs (120 events) spanning 6 days: oldest 6 days ago, newest 2 hours ago.
    const baseTime = DateTime.fromISO('2026-12-09T12:00:00.000+01:00');
    for (let pairIndex = 0; pairIndex < 60; pairIndex++) {
      const openTime = baseTime.minus({days: 6}).plus({hours: pairIndex * 2});
      const closeTime = openTime.plus({minutes: 10});

      area.addVentilationEvent(
        new VentilationEvent(windowSensorStub, {
          entity_id: 'binary_sensor.living_room_window',
          state: 'on',
          attributes: {},
          last_changed: openTime.toISO()!,
        }),
      );
      area.addVentilationEvent(
        new VentilationEvent(windowSensorStub, {
          entity_id: 'binary_sensor.living_room_window',
          state: 'off',
          attributes: {},
          last_changed: closeTime.toISO()!,
        }),
      );
    }

    const lastQualifyingInterval = area.getLastVentilationIntervalMatching(
      (interval) => interval.length('minutes') >= 5,
    );
    assert.ok(lastQualifyingInterval !== null);
    assert.ok(lastQualifyingInterval.end !== null);
    // Pair 59 opened at baseTime - 6d + 118h = baseTime - 26h, closed 10 min later.
    const expectedLatestClose = baseTime.minus({days: 6}).plus({hours: 59 * 2, minutes: 10});
    assert.equal(lastQualifyingInterval.end.valueOf(), expectedLatestClose.valueOf());

    const lastAggregatedEvent = area.getLastAggregatedVentilationEvent();
    assert.ok(lastAggregatedEvent !== null);
    assert.equal(lastAggregatedEvent.timestamp.valueOf(), expectedLatestClose.valueOf());
  });

  it('creates a child logger whose name interpolates the area name', () => {
    const baseLogger = pino({level: 'silent'});
    const capturedChildBindings: unknown[] = [];
    const spyingLogger = new Proxy(baseLogger, {
      get(target, property, receiver) {
        if (property === 'child') {
          return (bindings: unknown) => {
            capturedChildBindings.push(bindings);
            return target.child(bindings as Record<string, unknown>);
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const mockApi = {
      sendEntityState: async () => undefined,
      callService: async () => undefined,
    } as unknown as API;

    const home = createTestIndoorClimateHome(createAreaTestConfig(), mockApi, baseLogger);
    activeHomes.push(home.home);

    const hassArea: HassArea = {
      area_id: 'kitchen',
      name: 'Kitchen',
      aliases: [],
      floor_id: 'ground',
      humidity_entity_id: null,
      icon: 'mdi:stove',
      labels: [],
      picture: null,
      temperature_entity_id: null,
      created_at: 0,
      modified_at: 0,
    };

    createTestIndoorClimateArea(hassArea, home, spyingLogger);

    assert.deepEqual(capturedChildBindings[0], {name: 'area: Kitchen'});
  });
});

describe('Area voice announcement target and notification light discovery', () => {
  const activeHomes: Home[] = [];

  afterEach(() => {
    while (activeHomes.length > 0) {
      activeHomes.pop()!.destroy();
    }
  });

  it('discovers the Kiosk Satellite media player (but not its backlight) as announcement target, via its area-less Music Assistant media player', async () => {
    const previousSupervisorToken = process.env.SUPERVISOR_TOKEN;
    process.env.SUPERVISOR_TOKEN = 'area-test';

    try {
      const logger = pino({level: 'silent'});
      // ESPHome device: assigned to the area, odd manufacturer/model spelling.
      const espHomeDevice = {
        id: 'esp', area_id: 'bathroom', name: 'Bathroom radio', manufacturer: 'kiosk_satellite', model: 'bluetooth_proxy', disabled_by: null, labels: [],
      } as unknown as HassDevice;
      // Music Assistant device: no area assigned.
      const musicAssistantDevice = {
        id: 'ma', area_id: null, name: 'Bathroom radio', manufacturer: 'Kiosk Satellite', model: 'Kiosk Satellite', disabled_by: null, labels: [],
      } as unknown as HassDevice;
      const lightEntity = {
        entity_id: 'light.bathroom_radio_screen', device_id: 'esp', area_id: null, disabled_by: null, hidden_by: null, labels: [], name: null, original_name: null, platform: 'esphome',
      } as unknown as HassEntity;
      const satelliteEntity = {
        entity_id: 'assist_satellite.bathroom_radio_assist_satellite', device_id: 'esp', area_id: null, disabled_by: null, hidden_by: null, labels: [], name: null, original_name: null, platform: 'esphome',
      } as unknown as HassEntity;
      const mediaPlayerEntity = {
        entity_id: 'media_player.bathroom_radio', device_id: 'ma', area_id: null, disabled_by: null, hidden_by: null, labels: [], name: null, original_name: null, platform: 'music_assistant',
      } as unknown as HassEntity;
      const hassArea = {
        area_id: 'bathroom', name: 'Bathroom', aliases: [], temperature_entity_id: null, humidity_entity_id: null,
      } as unknown as HassArea;
      const states: HassState[] = [];

      const mockApi = {
        subscribe: async () => () => undefined,
        sendEntityState: async () => undefined,
        callService: async () => undefined,
        sendMessage: async (message: {type?: string}) => {
          if (message.type === 'config/area_registry/list') return [hassArea];
          if (message.type === 'config/device_registry/list') return [espHomeDevice, musicAssistantDevice];
          if (message.type === 'config/entity_registry/list') return [lightEntity, satelliteEntity, mediaPlayerEntity];
          return [];
        },
        sendRequest: async (endpoint: string) => (endpoint === 'states' ? states : []),
      } as unknown as API;

      const runtime = createIndoorClimateRuntime(createAreaTestConfig(), mockApi, logger);
      activeHomes.push(runtime.home);

      await runtime.home.init();

      const area = runtime.climate.area('bathroom');
      assert.ok(area);
      assert.equal(area.notificationLight, null);
      assert.equal(area.announcementTarget?.id, 'media_player.bathroom_radio');
    } finally {
      if (typeof previousSupervisorToken === 'undefined') {
        delete process.env.SUPERVISOR_TOKEN;
      } else {
        process.env.SUPERVISOR_TOKEN = previousSupervisorToken;
      }
    }
  });
});

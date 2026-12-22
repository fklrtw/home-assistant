import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import type {AppConfig} from '../config.js';
import {type API, type HassArea, type HassDevice, type HassEntity, type HassState, type Home} from '@fklrtw/has';
import {createIndoorClimateRuntime} from '../features/indoor-climate.js';

/**
 * Create a representative fixture {@link Home} covering outdoor sensors, weather, AQI,
 * notification schedule, next alarm, and a Living Room area with temperature, humidity,
 * CO2, window, thermostat, heating schedule, preheat offset, Voice PE notification light,
 * and announcement target.
 */
function createSnapshotHome(): Home {
  const appConfig: AppConfig = {
    outdoor_temperature_sensor: 'sensor.outdoor_temperature',
    outdoor_relative_humidity_sensor: 'sensor.outdoor_humidity',
    weather_sensor: 'weather.home',
    outdoor_air_quality_index_sensor: 'sensor.outdoor_aqi',
    next_alarm_sensor: 'sensor.next_alarm',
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
    notification_script: 'script.notify',
    notification_schedule: 'schedule.notifications',
    notification_cooldown: 15,
    announcement_triggers: [
      {
        id: 'ventilation_alert',
        operator: 'equal_or_greater_than',
        threshold: 0.75,
        debounce_seconds: 300,
        message: 'Ventilate now',
      },
    ],
    api_minimum_queue_delay: 0,
  };

  const areas: HassArea[] = [
    {
      area_id: 'living_room',
      name: 'Living Room',
      aliases: [],
      floor_id: '',
      humidity_entity_id: 'sensor.living_room_humidity',
      icon: '',
      labels: [],
      picture: null,
      temperature_entity_id: 'sensor.living_room_temperature',
      created_at: 0,
      modified_at: 0,
    },
  ];

  const devices: HassDevice[] = [
    {
      id: 'device_living_room_env',
      area_id: 'living_room',
      manufacturer: 'Aqara',
      model: 'TH',
      name: 'Living Room Env',
      name_by_user: null,
      disabled_by: null,
    },
    {
      id: 'device_voice_pe',
      area_id: 'living_room',
      manufacturer: 'Nabu Casa',
      model: 'Home Assistant Voice PE',
      name: 'Living Room Voice PE',
      name_by_user: null,
      disabled_by: null,
    },
  ] as unknown as HassDevice[];

  const entities: HassEntity[] = [
    {entity_id: 'sensor.outdoor_temperature', area_id: null, device_id: null, name: 'Outdoor Temp', platform: 'test', disabled_by: null},
    {entity_id: 'sensor.outdoor_humidity', area_id: null, device_id: null, name: 'Outdoor Humidity', platform: 'test', disabled_by: null},
    {entity_id: 'sensor.outdoor_aqi', area_id: null, device_id: null, name: 'Outdoor AQI', platform: 'test', disabled_by: null},
    {entity_id: 'weather.home', area_id: null, device_id: null, name: 'Weather', platform: 'test', disabled_by: null},
    {entity_id: 'schedule.notifications', area_id: null, device_id: null, name: 'Notifications', platform: 'schedule', disabled_by: null},
    {entity_id: 'sensor.next_alarm', area_id: null, device_id: null, name: 'Next Alarm', platform: 'mobile_app', disabled_by: null},
    {entity_id: 'sensor.living_room_temperature', area_id: 'living_room', device_id: 'device_living_room_env', name: 'LR Temp', platform: 'test', disabled_by: null},
    {entity_id: 'sensor.living_room_humidity', area_id: 'living_room', device_id: 'device_living_room_env', name: 'LR Humidity', platform: 'test', disabled_by: null},
    {entity_id: 'sensor.living_room_co2', area_id: 'living_room', device_id: 'device_living_room_env', name: 'LR CO2', platform: 'test', disabled_by: null},
    {entity_id: 'binary_sensor.living_room_window', area_id: 'living_room', device_id: 'device_living_room_env', name: 'LR Window', platform: 'test', disabled_by: null},
    {entity_id: 'climate.living_room_thermostat', area_id: 'living_room', device_id: 'device_living_room_env', name: 'LR Thermostat', platform: 'versatile_thermostat', disabled_by: null},
    {entity_id: 'schedule.living_room_heating_schedule', area_id: 'living_room', device_id: null, name: 'LR Heating Schedule', platform: 'schedule', disabled_by: null},
    {entity_id: 'input_number.living_room_preheat_offset', area_id: 'living_room', device_id: null, name: 'LR Preheat Offset', platform: 'input_number', disabled_by: null},
    {entity_id: 'light.living_room_voice_pe', area_id: 'living_room', device_id: 'device_voice_pe', name: 'LR Notification Light', platform: 'esphome', disabled_by: null},
    {entity_id: 'media_player.living_room_voice_pe', area_id: 'living_room', device_id: 'device_voice_pe', name: 'LR Media Player', platform: 'esphome', disabled_by: null},
  ] as unknown as HassEntity[];

  const nowIso = new Date().toISOString();
  const states: HassState[] = [
    {entity_id: 'sensor.outdoor_temperature', state: '10', attributes: {}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'sensor.outdoor_humidity', state: '70', attributes: {}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'sensor.outdoor_aqi', state: '2', attributes: {}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'weather.home', state: 'partlycloudy', attributes: {}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'schedule.notifications', state: 'on', attributes: {}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'sensor.next_alarm', state: 'unavailable', attributes: {}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'sensor.living_room_temperature', state: '21', attributes: {device_class: 'temperature'}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'sensor.living_room_humidity', state: '55', attributes: {device_class: 'humidity'}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'sensor.living_room_co2', state: '800', attributes: {device_class: 'carbon_dioxide'}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'binary_sensor.living_room_window', state: 'off', attributes: {device_class: 'window'}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'climate.living_room_thermostat', state: 'heat', attributes: {preset_mode: 'eco', temperature: 20}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'schedule.living_room_heating_schedule', state: 'off', attributes: {}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'input_number.living_room_preheat_offset', state: '30', attributes: {}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'light.living_room_voice_pe', state: 'off', attributes: {}, last_changed: nowIso, last_updated: nowIso},
    {entity_id: 'media_player.living_room_voice_pe', state: 'idle', attributes: {}, last_changed: nowIso, last_updated: nowIso},
  ] as unknown as HassState[];

  const mockApi = {
    appConfig,
    async subscribe() {
      return () => undefined;
    },
    async sendEntityState() {
      return undefined;
    },
    async callService() {
      return undefined;
    },
    async sendAnnouncement() {
      return undefined;
    },
    async getScheduleDefinition() {
      return {};
    },
    async sendMessage(message: {type: string}) {
      if (message.type === 'config/area_registry/list') {
        return areas;
      }
      if (message.type === 'config/device_registry/list') {
        return devices;
      }
      if (message.type === 'config/entity_registry/list') {
        return entities;
      }
      if (message.type === 'schedule/get_config') {
        return {};
      }
      return [];
    },
    async sendRequest(endpoint: string) {
      if (endpoint === 'states') {
        return states;
      }
      return [];
    },
  } as unknown as API;

  const logger = pino({level: 'silent'});
  return createIndoorClimateRuntime(appConfig, mockApi, logger).home;
}

describe('migration snapshot (entity IDs and dependency graph)', () => {
  const activeHomes: Home[] = [];

  afterEach(() => {
    while (activeHomes.length > 0) {
      activeHomes.pop()!.destroy();
    }
  });

  it('preserves registered entity IDs and dependency map across signal migration phases', async () => {
    const previousToken = process.env.SUPERVISOR_TOKEN;
    process.env.SUPERVISOR_TOKEN = 'snapshot-test';

    try {
      const home = createSnapshotHome();
      activeHomes.push(home);

      await home.init();

      const entityIds = Array.from(home.registry.listEntities()).map((entity) => entity.id).sort();
      const dependencyMapEntries = Array.from(home.registry.getDependencyMap().entries())
        .map(([entityId, dependencySet]) => [entityId, Array.from(dependencySet).sort()] as const)
        .sort(([leftId], [rightId]) => leftId.localeCompare(rightId));

      assert.deepEqual(entityIds, [
        '#config_carbon_dioxide_critical_threshold',
        '#config_carbon_dioxide_problem_threshold',
        '#config_minimum_ventilation_duration',
        '#config_relative_humidity_critical_threshold',
        '#config_relative_humidity_problem_threshold',
        '#config_room_living_room_indoor_target_temperature',
        '#config_room_living_room_thermal_transmittance',
        '#config_room_living_room_unaffected_by_bad_weather',
        '#config_thermal_resistance',
        '#config_ventilation_enforcement_hours',
        '#config_ventilation_recency_inhibition_hours',
        '#time',
        'binary_sensor.living_room_window',
        'climate.living_room_thermostat',
        'haic_living_room_absolute_humidity',
        'haic_living_room_dew_point_temperature',
        'haic_living_room_mold_risk',
        'haic_living_room_notification_light_control',
        'haic_living_room_outer_walls_inner_surface_temperature',
        'haic_living_room_target_temperature',
        'haic_living_room_temperature_control',
        'haic_living_room_ventilation_alert',
        'haic_living_room_ventilation_necessity',
        'haic_living_room_ventilation_necessity_due_to_absolute_humidity',
        'haic_living_room_ventilation_necessity_due_to_bad_outdoor_air',
        'haic_living_room_ventilation_necessity_due_to_bad_weather',
        'haic_living_room_ventilation_necessity_due_to_carbon_dioxide',
        'haic_living_room_ventilation_necessity_due_to_relative_humidity',
        'haic_living_room_ventilation_necessity_due_to_target_temperature',
        'haic_living_room_ventilation_necessity_due_to_time_since_last_ventilation',
        'haic_living_room_ventilation_necessity_due_to_ventilation_time',
        'haic_outdoor_absolute_humidity',
        'haic_outdoor_dew_point_temperature',
        'input_number.living_room_preheat_offset',
        'light.living_room_voice_pe',
        'media_player.living_room_voice_pe',
        'schedule.living_room_heating_schedule',
        'schedule.notifications',
        'sensor.living_room_co2',
        'sensor.living_room_humidity',
        'sensor.living_room_temperature',
        'sensor.next_alarm',
        'sensor.outdoor_aqi',
        'sensor.outdoor_humidity',
        'sensor.outdoor_temperature',
        'weather.home',
      ]);

      assert.deepEqual(dependencyMapEntries, [
        ['haic_living_room_absolute_humidity', ['sensor.living_room_humidity', 'sensor.living_room_temperature']],
        ['haic_living_room_dew_point_temperature', ['sensor.living_room_humidity', 'sensor.living_room_temperature']],
        ['haic_living_room_mold_risk', ['haic_living_room_dew_point_temperature', 'haic_living_room_outer_walls_inner_surface_temperature']],
        ['haic_living_room_notification_light_control', ['binary_sensor.living_room_window', 'haic_living_room_ventilation_necessity', 'schedule.notifications']],
        ['haic_living_room_outer_walls_inner_surface_temperature', ['#config_room_living_room_thermal_transmittance', '#config_thermal_resistance', 'sensor.living_room_temperature', 'sensor.outdoor_temperature']],
        ['haic_living_room_target_temperature', ['#config_room_living_room_indoor_target_temperature', 'climate.living_room_thermostat']],
        ['haic_living_room_temperature_control', ['#time', 'climate.living_room_thermostat', 'input_number.living_room_preheat_offset', 'schedule.living_room_heating_schedule', 'sensor.next_alarm']],
        ['haic_living_room_ventilation_alert', ['haic_living_room_ventilation_necessity']],
        ['haic_living_room_ventilation_necessity', [
          'binary_sensor.living_room_window',
          'haic_living_room_mold_risk',
          'haic_living_room_ventilation_necessity_due_to_absolute_humidity',
          'haic_living_room_ventilation_necessity_due_to_bad_outdoor_air',
          'haic_living_room_ventilation_necessity_due_to_bad_weather',
          'haic_living_room_ventilation_necessity_due_to_carbon_dioxide',
          'haic_living_room_ventilation_necessity_due_to_relative_humidity',
          'haic_living_room_ventilation_necessity_due_to_target_temperature',
          'haic_living_room_ventilation_necessity_due_to_time_since_last_ventilation',
          'haic_living_room_ventilation_necessity_due_to_ventilation_time',
          'weather.home',
        ]],
        ['haic_living_room_ventilation_necessity_due_to_absolute_humidity', ['haic_living_room_absolute_humidity', 'haic_outdoor_absolute_humidity']],
        ['haic_living_room_ventilation_necessity_due_to_bad_outdoor_air', ['sensor.outdoor_aqi']],
        ['haic_living_room_ventilation_necessity_due_to_bad_weather', ['#config_room_living_room_unaffected_by_bad_weather', 'weather.home']],
        ['haic_living_room_ventilation_necessity_due_to_carbon_dioxide', ['#config_carbon_dioxide_critical_threshold', '#config_carbon_dioxide_problem_threshold', 'sensor.living_room_co2']],
        ['haic_living_room_ventilation_necessity_due_to_relative_humidity', ['#config_relative_humidity_critical_threshold', '#config_relative_humidity_problem_threshold', 'sensor.living_room_humidity']],
        ['haic_living_room_ventilation_necessity_due_to_target_temperature', ['climate.living_room_thermostat', 'haic_living_room_target_temperature', 'sensor.living_room_temperature', 'sensor.outdoor_temperature']],
        ['haic_living_room_ventilation_necessity_due_to_time_since_last_ventilation', ['#config_minimum_ventilation_duration', '#config_ventilation_enforcement_hours', '#config_ventilation_recency_inhibition_hours', 'binary_sensor.living_room_window']],
        ['haic_living_room_ventilation_necessity_due_to_ventilation_time', ['binary_sensor.living_room_window']],
        ['haic_outdoor_absolute_humidity', ['sensor.outdoor_humidity', 'sensor.outdoor_temperature']],
        ['haic_outdoor_dew_point_temperature', ['sensor.outdoor_humidity', 'sensor.outdoor_temperature']],
      ]);
    } finally {
      if (typeof previousToken === 'undefined') {
        delete process.env.SUPERVISOR_TOKEN;
      } else {
        process.env.SUPERVISOR_TOKEN = previousToken;
      }
    }
  });
});

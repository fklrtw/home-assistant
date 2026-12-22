import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import type {HassArea, HassDevice, HassEntity, HassState} from '../hass-types.js';
import {entityOf} from '../signals/facade.js';
import {computed} from '../signals/factories.js';
import {temperatureSensor} from '../signals/presets/sensors.js';
import type {API} from './api.js';
import {defineHomeFeature} from './home-feature.js';
import {Home} from './home.js';

function createMockApi(snapshot: {
  areas: HassArea[];
  devices: HassDevice[];
  entities: HassEntity[];
  states: HassState[];
}): API {
  return {
    subscribe: async () => () => undefined,
    sendMessage: async (message: {type?: string}) => {
      if (message.type === 'config/area_registry/list') {
        return snapshot.areas;
      }
      if (message.type === 'config/device_registry/list') {
        return snapshot.devices;
      }
      if (message.type === 'config/entity_registry/list') {
        return snapshot.entities;
      }
      return [];
    },
    sendRequest: async (endpoint: string) => {
      if (endpoint === 'states') {
        return snapshot.states;
      }
      return [];
    },
    sendEntityState: async () => undefined,
  } as unknown as API;
}

describe('Home and defineHomeFeature', () => {
  const activeHomes: Home[] = [];

  afterEach(() => {
    while (activeHomes.length > 0) {
      activeHomes.pop()!.destroy();
    }
  });

  it('runs lifecycle hooks in order, supports multiple isolated features, clears initial maps, and tears down cleanly', async () => {
    const lifecycleEvents: string[] = [];

    const mockApi = createMockApi({
      areas: [
        {
          area_id: 'living_room',
          name: 'Living Room',
          aliases: ['Lounge'],
          floor_id: 'ground',
          humidity_entity_id: null,
          icon: 'mdi:sofa',
          labels: [],
          picture: null,
          temperature_entity_id: 'sensor.living_room_temperature',
          created_at: 0,
          modified_at: 0,
        },
        {
          area_id: 'excluded_room',
          name: 'Excluded',
          aliases: [],
          floor_id: 'ground',
          humidity_entity_id: null,
          icon: 'mdi:close',
          labels: [],
          picture: null,
          temperature_entity_id: null,
          created_at: 0,
          modified_at: 0,
        },
      ],
      devices: [],
      entities: [
        {
          entity_id: 'sensor.outdoor_temperature',
          area_id: null,
          categories: {},
          config_entry_id: 'entry-1',
          config_subentry_id: null,
          created_at: 0,
          device_id: null,
          disabled_by: null,
          entity_category: null,
          has_entity_name: true,
          hidden_by: null,
          icon: null,
          id: 'ent-1',
          labels: [],
          modified_at: 0,
          name: null,
          next_name_part: null,
          options: {
            conversation: {should_expose: false},
            'cloud.google_assistant': {should_expose: false},
          },
          original_name: 'Outdoor Temp',
          platform: 'mqtt',
          translation_key: null,
          unique_id: 'ent-1',
        },
        {
          entity_id: 'sensor.living_room_temperature',
          area_id: 'living_room',
          categories: {},
          config_entry_id: 'entry-1',
          config_subentry_id: null,
          created_at: 0,
          device_id: null,
          disabled_by: null,
          entity_category: null,
          has_entity_name: true,
          hidden_by: null,
          icon: null,
          id: 'ent-2',
          labels: [],
          modified_at: 0,
          name: null,
          next_name_part: null,
          options: {
            conversation: {should_expose: false},
            'cloud.google_assistant': {should_expose: false},
          },
          original_name: 'Living Room Temp',
          platform: 'mqtt',
          translation_key: null,
          unique_id: 'ent-2',
        },
      ],
      states: [
        {entity_id: 'sensor.outdoor_temperature', state: '5.5', attributes: {device_class: 'temperature'}},
        {entity_id: 'sensor.living_room_temperature', state: '21.0', attributes: {device_class: 'temperature'}},
      ],
    });

    const home = new Home(mockApi, pino({level: 'silent'}), {
      registryOptions: {virtualEntityPrefix: 'app_'},
      excludeAreas: ['excluded_room'],
      onSnapshotLoaded: (snapshot) => {
        lifecycleEvents.push(`snapshot:${snapshot.areas.length}`);
      },
    });
    activeHomes.push(home);

    const climateFeature = defineHomeFeature({
      setupHome() {
        lifecycleEvents.push('climate:setupHome');
        const outdoor = temperatureSensor('sensor.outdoor_temperature', {friendlyName: 'Outdoor'});
        return {outdoor};
      },
      setupArea(area, homeSlice, discovery) {
        lifecycleEvents.push(`climate:setupArea:${area.id}:${entityOf(homeSlice.outdoor).untrackedValue}`);
        assert.equal(area.alias, 'Lounge');
        assert.equal(discovery.primaryTemperatureEntity?.entityId, 'sensor.living_room_temperature');

        const indoor = temperatureSensor(discovery.primaryTemperatureEntity!.entityId, {
          friendlyName: 'Indoor',
        });
        const delta = computed(() => {
          const indoorValue = indoor();
          const outdoorValue = homeSlice.outdoor();
          return indoorValue !== null && outdoorValue !== null ? indoorValue - outdoorValue : null;
        }, {id: `app_${area.id}_delta`, friendlyName: 'Delta'});
        return {indoor, delta};
      },
      async afterHydrate(_home, _homeSlice, areaSlices) {
        const livingRoomSlice = areaSlices.get('living_room')!;
        lifecycleEvents.push(`climate:afterHydrate:${entityOf(livingRoomSlice.indoor).untrackedValue}`);
      },
      destroy() {
        lifecycleEvents.push('climate:destroy');
      },
    });

    const secondaryFeature = defineHomeFeature({
      setupHome() {
        lifecycleEvents.push('secondary:setupHome');
        return {marker: 'ok'};
      },
      setupArea() {
        lifecycleEvents.push('secondary:setupArea');
        return {marker: 'area-ok'};
      },
    });

    const climateHandle = home.use(climateFeature);
    const secondaryHandle = home.use(secondaryFeature);

    assert.throws(() => climateHandle.home, /before Home\.init\(\)/);

    await home.init();

    assert.equal(home.areas.size, 1);
    assert.equal(home.areas.has('excluded_room'), false);
    assert.equal(climateHandle.home.outdoor(), 5.5);
    assert.equal(climateHandle.area('living_room')?.indoor(), 21.0);
    assert.equal(climateHandle.area('living_room')?.delta(), 15.5);
    assert.equal(secondaryHandle.home.marker, 'ok');
    assert.equal(secondaryHandle.area('living_room')?.marker, 'area-ok');

    // Startup registry maps are cleared after init() to free memory.
    assert.equal(home.registry.hasInitialEntity('sensor.outdoor_temperature'), false);
    assert.equal(home.registry.hasInitialEntity('sensor.living_room_temperature'), false);

    assert.throws(() => home.use(secondaryFeature), /after Home\.init\(\) has started/);
    await assert.rejects(() => home.init(), /already been called/);

    home.destroy();
    activeHomes.pop();

    assert.deepEqual(lifecycleEvents, [
      'snapshot:2',
      'climate:setupHome',
      'secondary:setupHome',
      'climate:setupArea:living_room:5.5',
      'secondary:setupArea',
      'climate:afterHydrate:21',
      'climate:destroy',
    ]);
  });
});

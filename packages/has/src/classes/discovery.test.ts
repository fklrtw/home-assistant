import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import type {HassArea, HassDevice, HassEntity, HassState} from '../hass-types.js';
import {
  createAreaDiscovery,
  createHomeDiscovery,
  stitchHassSnapshot,
  type HassSnapshot,
} from './discovery.js';

function createDevice(overrides: Partial<HassDevice> & {id: string; name: string}): HassDevice {
  return {
    area_id: null,
    configuration_url: null,
    config_entries: [],
    config_entries_subentries: {},
    config_entry_id: 'entry-1',
    config_subentry_id: null,
    connections: [],
    created_at: 0,
    disabled_by: null,
    entry_type: 'device',
    hw_version: null,
    identifiers: [],
    labels: [],
    manufacturer: 'Acme',
    model: 'Sensor X',
    model_id: null,
    modified_at: 0,
    name_by_user: null,
    next_name_part: null,
    parent_device_id: null,
    primary_config_entry: 'entry-1',
    serial_number: null,
    sw_version: null,
    via_device_id: null,
    ...overrides,
  };
}

function createEntity(overrides: Partial<HassEntity> & {entity_id: string}): HassEntity {
  return {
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
    id: overrides.entity_id,
    labels: [],
    modified_at: 0,
    name: null,
    next_name_part: null,
    options: {
      conversation: {should_expose: false},
      'cloud.google_assistant': {should_expose: false},
    },
    original_name: null,
    platform: 'mqtt',
    translation_key: null,
    unique_id: overrides.entity_id,
    ...overrides,
  };
}

function createState(
  entityId: string,
  state: string,
  attributes: HassState['attributes'] = {},
): HassState {
  return {
    entity_id: entityId,
    state,
    attributes,
  };
}

function createArea(overrides: Partial<HassArea> & {area_id: string; name: string}): HassArea {
  return {
    aliases: [],
    floor_id: 'ground',
    humidity_entity_id: null,
    icon: 'mdi:home',
    labels: [],
    picture: null,
    temperature_entity_id: null,
    created_at: 0,
    modified_at: 0,
    ...overrides,
  };
}

describe('stitchHassSnapshot and EntityIndex', () => {
  it('applies HA-native area/disabled inheritance, merges labels, and keeps hidden entities visible', () => {
    const livingRoomArea = createArea({
      area_id: 'living_room',
      name: 'Living Room',
      temperature_entity_id: 'sensor.living_room_temperature',
      humidity_entity_id: 'sensor.living_room_humidity',
    });
    const kitchenArea = createArea({area_id: 'kitchen', name: 'Kitchen'});

    const voiceDevice = createDevice({
      id: 'device-voice-pe',
      name: 'Voice PE Living Room',
      area_id: 'living_room',
      manufacturer: 'Nabu Casa',
      model: 'Home Assistant Voice PE',
      labels: ['voice', 'shared'],
    });
    const disabledDevice = createDevice({
      id: 'device-disabled',
      name: 'Old Sensor',
      area_id: 'living_room',
      disabled_by: 'user',
    });

    const snapshot: HassSnapshot = {
      areas: [livingRoomArea, kitchenArea],
      devices: [voiceDevice, disabledDevice],
      entities: [
        createEntity({
          entity_id: 'light.living_room_ring',
          device_id: 'device-voice-pe',
          labels: ['lighting', 'shared'],
          hidden_by: 'user',
          original_name: 'LED Ring',
        }),
        createEntity({
          entity_id: 'sensor.override_to_kitchen',
          device_id: 'device-voice-pe',
          area_id: 'kitchen',
          platform: 'esphome',
        }),
        createEntity({
          entity_id: 'sensor.from_disabled_device',
          device_id: 'device-disabled',
        }),
        createEntity({
          entity_id: 'sensor.living_room_temperature',
          area_id: 'living_room',
        }),
        createEntity({
          entity_id: 'sensor.living_room_humidity',
          area_id: 'living_room',
        }),
        createEntity({
          entity_id: 'sensor.ignored_virtual',
          area_id: 'living_room',
        }),
      ],
      states: [
        createState('light.living_room_ring', 'off', {friendly_name: 'Living Room Ring'}),
        createState('sensor.override_to_kitchen', '1', {device_class: 'carbon_dioxide'}),
        createState('sensor.from_disabled_device', '42', {device_class: 'temperature'}),
        createState('sensor.living_room_temperature', '21.5', {device_class: 'temperature'}),
        createState('sensor.living_room_humidity', '48', {device_class: 'humidity'}),
        createState('sensor.ignored_virtual', '0.5'),
        createState('sun.sun', 'above_horizon', {friendly_name: 'Sun'}),
      ],
    };

    const stitched = stitchHassSnapshot(snapshot, {ignoredEntityPrefixes: ['sensor.ignored_']});
    const homeDiscovery = createHomeDiscovery(stitched.homeIndex);

    // Ignored entity excluded from home index.
    assert.equal(homeDiscovery.getById('sensor.ignored_virtual'), undefined);

    // Entity inherits area_id from device, merges & deduplicates labels, and stays visible when hidden.
    const ring = homeDiscovery.getById('light.living_room_ring');
    assert.ok(ring);
    assert.equal(ring.areaId, 'living_room');
    assert.equal(ring.isHidden, true);
    assert.equal(ring.isDisabled, false);
    assert.deepEqual(ring.labels, ['lighting', 'shared', 'voice']);
    assert.equal(ring.friendlyName, 'Living Room Ring');

    // Entity area_id overrides device.area_id.
    const overridden = homeDiscovery.getById('sensor.override_to_kitchen');
    assert.ok(overridden);
    assert.equal(overridden.areaId, 'kitchen');
    assert.equal(stitched.areaIndices.get('kitchen')?.getById('sensor.override_to_kitchen')?.entityId, 'sensor.override_to_kitchen');
    assert.equal(stitched.areaIndices.get('living_room')?.getById('sensor.override_to_kitchen'), undefined);

    // Disabled device marks child entity disabled; excluded by default, returned with includeDisabled: true.
    assert.equal(homeDiscovery.queryOne({entityId: 'sensor.from_disabled_device'}), undefined);
    assert.equal(
      homeDiscovery.queryOne({entityId: 'sensor.from_disabled_device', includeDisabled: true})?.isDisabled,
      true,
    );

    // State-only entity fallback (sun.sun) has entity: null, device: null, areaId: null.
    const sun = homeDiscovery.getById('sun.sun');
    assert.ok(sun);
    assert.equal(sun.entity, null);
    assert.equal(sun.device, null);
    assert.equal(sun.areaId, null);
    assert.equal(sun.domain, 'sun');

    // AreaDiscovery resolves primary temperature and humidity entities.
    const livingRoomDiscovery = createAreaDiscovery(
      livingRoomArea,
      stitched.areaIndices.get('living_room')!,
      stitched.homeIndex,
    );
    assert.equal(livingRoomDiscovery.primaryTemperatureEntity?.entityId, 'sensor.living_room_temperature');
    assert.equal(livingRoomDiscovery.primaryHumidityEntity?.entityId, 'sensor.living_room_humidity');

    // Multi-field inverted-index query & label query.
    assert.equal(
      livingRoomDiscovery.queryOne({
        domain: 'light',
        device: {manufacturer: 'Nabu Casa', model: 'Home Assistant Voice PE'},
      })?.entityId,
      'light.living_room_ring',
    );
    assert.equal(homeDiscovery.query({label: 'voice'}).length, 2);
    assert.equal(homeDiscovery.query({entityId: /^sensor\.living_room_/}).length, 2);
    assert.equal(
      homeDiscovery.queryOne({where: (entry) => entry.entityId === 'sun.sun'})?.entityId,
      'sun.sun',
    );

    // Device grouping on AreaDiscovery.
    const voiceGroup = livingRoomDiscovery.devices.find((group) => group.device.id === 'device-voice-pe');
    assert.ok(voiceGroup);
    assert.equal(voiceGroup.entities.length, 1);
    assert.equal(voiceGroup.entities[0]?.entityId, 'light.living_room_ring');
  });
});

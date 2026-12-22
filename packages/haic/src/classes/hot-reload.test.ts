import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import type {AppConfig} from '../config.js';
import {createIndoorClimateHomeManager} from './home-manager.js';
import {
  type API,
  ComputedEntity,
  ConfigEntity,
  type ConfigStore,
  EdgeTrigger,
  Entity,
  Registry,
  SupervisorPersistenceError,
} from '@fklrtw/has';

/**
 * Create a baseline valid {@link AppConfig} fixture for hot-reload tests.
 *
 * @returns Valid configuration object.
 */
function createConfigFixture(): AppConfig {
  return {
    outdoor_temperature_sensor: 'sensor.outdoor_temperature',
    outdoor_relative_humidity_sensor: 'sensor.outdoor_humidity',
    weather_sensor: 'weather.home',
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
    exclude_rooms: ['hallway'],
    rooms_unaffected_by_bad_weather: ['bathroom'],
    room_overrides: [
      {
        id: 'bedroom',
        indoor_target_temperature: 17,
      },
    ],
    notification_script: null,
    notification_schedule: null,
    notification_cooldown: 15,
    announcement_triggers: [
      {
        id: 'ventilation_necessity_alert',
        operator: 'equal_or_greater_than',
        threshold: 0.75,
        debounce_seconds: 300,
        message: 'Bitte unbedingt lüften',
      },
    ],
    api_minimum_queue_delay: 500,
  };
}

/**
 * Create a minimal mock {@link API} that records event subscriptions and allows
 * tests to dispatch synthetic Home Assistant events.
 *
 * @param appConfig - Active configuration.
 * @returns Mock API with subscription tracking and event emitter helper.
 */
function createMockApiWithEvents(appConfig: AppConfig) {
  const listenersByEventType = new Map<string, Set<(event: unknown) => void>>();
  let unsubscribeCallCount = 0;

  const mockApi = {
    appConfig,
    async subscribe(callback: (event: unknown) => void, eventType = 'all') {
      if (!listenersByEventType.has(eventType)) {
        listenersByEventType.set(eventType, new Set());
      }
      listenersByEventType.get(eventType)!.add(callback);

      return () => {
        unsubscribeCallCount += 1;
        listenersByEventType.get(eventType)?.delete(callback);
      };
    },
    async sendEntityState() {
      return undefined;
    },
    async sendMessage() {
      return [];
    },
    async sendRequest() {
      return [];
    },
  } as unknown as API;

  function emitEvent(eventType: string, eventPayload: unknown) {
    const callbacks = listenersByEventType.get(eventType);
    if (!callbacks) {
      return;
    }
    for (const callback of callbacks) {
      callback(eventPayload);
    }
  }

  return {
    mockApi,
    emitEvent,
    getListenerCount: (eventType: string) => listenersByEventType.get(eventType)?.size ?? 0,
    getUnsubscribeCallCount: () => unsubscribeCallCount,
  };
}

describe('ConfigEntity and reactive hot-reload propagation', () => {
  const activeRegistries: Registry[] = [];

  afterEach(() => {
    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('never becomes stale and forces immediate downstream recomputation bypassing minimumLatency', () => {
    const silentLogger = pino({level: 'silent'});
    const {mockApi} = createMockApiWithEvents(createConfigFixture());
    const registry = new Registry(mockApi, silentLogger, {
      virtualEntityPrefix: 'haic_',
      ignoredEntityPrefixes: ['haic_', 'sensor.haic_', 'sensor.ventilation_recommendation'],
    });
    activeRegistries.push(registry);

    const targetTemperatureConfig = new ConfigEntity<number>(
      '#config_room_living_room_indoor_target_temperature',
      'Config: Living room target temperature',
      20,
      registry,
      silentLogger,
    );

    // Config entities must never expire after the default 12-hour Entity staleness window.
    assert.equal(targetTemperatureConfig.isStale(), false);

    let computationCount = 0;
    const targetTemperatureComputed = new ComputedEntity<number>(
      'haic_living_room_target_temperature',
      'Living Room Target Temperature',
      registry,
      () => {
        computationCount += 1;
        return (targetTemperatureConfig.value ?? 0) + 1;
      },
      {
        // Large minimumLatency verifies config changes bypass the normal 30s cooldown.
        minimumLatency: 60_000,
      },
      silentLogger,
    );

    targetTemperatureComputed.update();
    assert.equal(computationCount, 1);
    assert.equal(targetTemperatureComputed.value, 21);

    // Setting the same value is a no-op and must not trigger recomputation.
    const unchangedResult = targetTemperatureConfig.setConfigValue(20);
    assert.equal(unchangedResult, false);
    assert.equal(computationCount, 1);

    // Changing the value must immediately force recomputation even within minimumLatency.
    const changedResult = targetTemperatureConfig.setConfigValue(22);
    assert.equal(changedResult, true);
    assert.equal(computationCount, 2);
    assert.equal(targetTemperatureComputed.value, 23);
  });

  it('only recomputes rooms without an explicit override when global defaults change', () => {
    const silentLogger = pino({level: 'silent'});
    const initialConfig = createConfigFixture();
    const {mockApi, getUnsubscribeCallCount} = createMockApiWithEvents(initialConfig);
    const registry = new Registry(mockApi, silentLogger, {
      virtualEntityPrefix: 'haic_',
      ignoredEntityPrefixes: ['haic_', 'sensor.haic_', 'sensor.ventilation_recommendation'],
    });
    activeRegistries.push(registry);

    const livingRoomConfig = new ConfigEntity<number>(
      '#config_room_living_room_indoor_target_temperature',
      'Living Room Target Temp Config',
      initialConfig.indoor_target_temperature,
      registry,
      silentLogger,
    );
    const bedroomConfig = new ConfigEntity<number>(
      '#config_room_bedroom_indoor_target_temperature',
      'Bedroom Target Temp Config',
      17,
      registry,
      silentLogger,
    );

    let livingRoomComputations = 0;
    let bedroomComputations = 0;

    const livingRoomSensor = new ComputedEntity<number>(
      'haic_living_room_target_temperature',
      'Living Room Target',
      registry,
      () => {
        livingRoomComputations += 1;
        return livingRoomConfig.value;
      },
      {minimumLatency: 60_000},
      silentLogger,
    );
    const bedroomSensor = new ComputedEntity<number>(
      'haic_bedroom_target_temperature',
      'Bedroom Target',
      registry,
      () => {
        bedroomComputations += 1;
        return bedroomConfig.value;
      },
      {minimumLatency: 60_000},
      silentLogger,
    );

    livingRoomSensor.update();
    bedroomSensor.update();
    assert.equal(livingRoomComputations, 1);
    assert.equal(bedroomComputations, 1);

    // Global default changes from 20 -> 21; bedroom still has override 17.
    livingRoomConfig.setConfigValue(21);
    bedroomConfig.setConfigValue(17);

    assert.equal(livingRoomComputations, 2);
    assert.equal(livingRoomSensor.value, 21);
    assert.equal(bedroomComputations, 1);
    assert.equal(bedroomSensor.value, 17);
  });
});

describe('Registry lifecycle and HA registry event handling', () => {
  const activeRegistries: Registry[] = [];

  afterEach(() => {
    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('unsubscribes all listeners and cancels DebouncedTrigger timeouts on destroy()', async () => {
    const silentLogger = pino({level: 'silent'});
    const {mockApi, getListenerCount, getUnsubscribeCallCount} = createMockApiWithEvents(createConfigFixture());
    const registry = new Registry(mockApi, silentLogger, {
      virtualEntityPrefix: 'haic_',
      ignoredEntityPrefixes: ['haic_', 'sensor.haic_', 'sensor.ventilation_recommendation'],
    });
    activeRegistries.push(registry);

    await registry.subscribe();

    assert.equal(getListenerCount('state_changed'), 1);
    assert.equal(getListenerCount('entity_registry_updated'), 1);
    assert.equal(getListenerCount('area_registry_updated'), 1);

    const sourceEntity = new Entity<boolean>('binary_sensor.window', 'Window', registry, silentLogger);
    sourceEntity.value = true;

    let triggerFired = false;
    const trigger = new EdgeTrigger(
      'haic_window_trigger',
      'Window Trigger',
      registry,
      {
        when: () => sourceEntity.value ?? false,
        then: () => {
          triggerFired = true;
        },
        debounceTime: 40,
      },
      {minimumLatency: 0},
      silentLogger,
    );

    trigger.update();
    registry.destroy();

    assert.equal(getUnsubscribeCallCount(), 3);
    assert.equal(getListenerCount('state_changed'), 0);
    assert.equal(getListenerCount('entity_registry_updated'), 0);
    assert.equal(getListenerCount('area_registry_updated'), 0);

    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(triggerFired, false);
  });

  it('ignores virtual haic_* entity_registry_updated events and debounces real registry updates', async () => {
    const silentLogger = pino({level: 'silent'});
    const {mockApi, emitEvent} = createMockApiWithEvents(createConfigFixture());
    const registry = new Registry(mockApi, silentLogger, {
      virtualEntityPrefix: 'haic_',
      ignoredEntityPrefixes: ['haic_', 'sensor.haic_', 'sensor.ventilation_recommendation'],
    });
    activeRegistries.push(registry);

    const reloadReasons: string[] = [];
    registry.setOnStructuralReloadNeeded((reason) => {
      reloadReasons.push(reason);
    }, 25);

    await registry.subscribe();

    // Virtual HAIC entities should never trigger a structural reload.
    emitEvent('entity_registry_updated', {data: {entity_id: 'sensor.haic_living_room_mold_risk'}});
    emitEvent('entity_registry_updated', {data: {entity_id: 'haic_living_room_target_temperature'}});
    await new Promise((resolve) => setTimeout(resolve, 45));
    assert.deepEqual(reloadReasons, []);

    // Rapid burst of real registry events coalesces into a single reload callback.
    emitEvent('entity_registry_updated', {data: {entity_id: 'sensor.new_temp'}});
    emitEvent('area_registry_updated', {data: {area_id: 'office'}});
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(reloadReasons, ['area_registry_updated']);
  });

  it('ignores non-structural metadata updates and untracked non-discoverable domains', async () => {
    const silentLogger = pino({level: 'silent'});
    const {mockApi, emitEvent} = createMockApiWithEvents(createConfigFixture());
    const registry = new Registry(mockApi, silentLogger, {
      virtualEntityPrefix: 'haic_',
      ignoredEntityPrefixes: ['haic_', 'sensor.haic_', 'sensor.ventilation_recommendation'],
    });
    activeRegistries.push(registry);

    // Register a tracked entity in a discoverable domain and one in a non-discoverable domain.
    new Entity<string>('sensor.phone_next_alarm', 'Phone Next Alarm', registry, silentLogger);
    new Entity<string>('weather.home', 'Home Weather', registry, silentLogger);

    const reloadReasons: string[] = [];
    registry.setOnStructuralReloadNeeded((reason) => {
      reloadReasons.push(reason);
    }, 25);

    await registry.subscribe();

    // 1. Metadata-only update on an untracked discoverable entity (e.g., mobile_app battery sensor).
    emitEvent('entity_registry_updated', {
      data: {
        action: 'update',
        entity_id: 'sensor.phone_battery_level',
        changes: {original_icon: 'mdi:battery', capabilities: {}},
      },
    });

    // 2. Metadata-only update on a tracked entity (e.g., mobile_app next_alarm sensor).
    emitEvent('entity_registry_updated', {
      data: {
        action: 'update',
        entity_id: 'sensor.phone_next_alarm',
        changes: {original_icon: 'mdi:alarm', options: {}},
      },
    });

    // 3. Untracked non-discoverable domain events (create and structural update).
    emitEvent('entity_registry_updated', {
      data: {
        action: 'create',
        entity_id: 'device_tracker.phone',
      },
    });
    emitEvent('entity_registry_updated', {
      data: {
        action: 'update',
        entity_id: 'device_tracker.phone',
        changes: {area_id: null},
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(reloadReasons, []);
  });

  it('reloads on structural updates for discoverable domains and tracked entity removals/renames', async () => {
    const silentLogger = pino({level: 'silent'});
    const {mockApi, emitEvent} = createMockApiWithEvents(createConfigFixture());
    const registry = new Registry(mockApi, silentLogger, {
      virtualEntityPrefix: 'haic_',
      ignoredEntityPrefixes: ['haic_', 'sensor.haic_', 'sensor.ventilation_recommendation'],
    });
    activeRegistries.push(registry);

    // Track an entity in a non-discoverable domain to verify removal/rename still reloads.
    new Entity<string>('weather.home', 'Home Weather', registry, silentLogger);

    const reloadReasons: string[] = [];
    registry.setOnStructuralReloadNeeded((reason) => {
      reloadReasons.push(reason);
    }, 25);

    await registry.subscribe();

    // Structural area_id update on a discoverable domain triggers a reload.
    emitEvent('entity_registry_updated', {
      data: {
        action: 'update',
        entity_id: 'sensor.living_room_co2',
        changes: {area_id: null},
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 45));
    assert.deepEqual(reloadReasons, ['entity_registry_updated']);

    // Removal of a tracked non-discoverable entity triggers a reload.
    emitEvent('entity_registry_updated', {
      data: {
        action: 'remove',
        entity_id: 'weather.home',
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 45));
    assert.deepEqual(reloadReasons, ['entity_registry_updated', 'entity_registry_updated']);

    // Rename (old_entity_id + changes.entity_id) of a tracked non-discoverable entity triggers a reload.
    emitEvent('entity_registry_updated', {
      data: {
        action: 'update',
        entity_id: 'weather.home_renamed',
        old_entity_id: 'weather.home',
        changes: {entity_id: 'weather.home'},
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 45));
    assert.deepEqual(reloadReasons, [
      'entity_registry_updated',
      'entity_registry_updated',
      'entity_registry_updated',
    ]);
  });
});

describe('HomeManager updateConfig routing and safety', () => {
  it('routes reactive vs structural changes and leaves active state untouched if persistence fails', async () => {
    const silentLogger = pino({level: 'silent'});
    const initialConfig = createConfigFixture();
    const {mockApi, getUnsubscribeCallCount} = createMockApiWithEvents(initialConfig);

    let shouldFailPersistence = false;
    let persistedConfigs: AppConfig[] = [];

    const mockConfigStore = {
      isContainerMode: true,
      async saveConfig(nextConfig: AppConfig) {
        if (shouldFailPersistence) {
          throw new SupervisorPersistenceError('Supervisor rejected update', 400);
        }
        persistedConfigs.push(nextConfig);
        return nextConfig;
      },
    } as unknown as ConfigStore<AppConfig>;

    const homeManager = createIndoorClimateHomeManager(
      initialConfig,
      mockApi,
      mockConfigStore,
      silentLogger,
    );

    try {
      await homeManager.initialize();
      const initialHome = homeManager.getRuntime()?.climate.home;
      assert.ok(initialHome);
      const initialUnsubscribeCount = getUnsubscribeCallCount();

      // 1. Reactive update applies in-place without rebuilding Home.
      const reactiveResult = await homeManager.updateConfig({
        ...initialConfig,
        indoor_target_temperature: 22,
        carbon_dioxide_problem_threshold: 800,
      });
      assert.equal(reactiveResult.reloadMode, 'reactive');
      assert.equal(homeManager.getRuntime()?.climate.home, initialHome);
      assert.equal(getUnsubscribeCallCount(), initialUnsubscribeCount);
      assert.equal(homeManager.getConfig().indoor_target_temperature, 22);
      assert.equal(initialHome.appConfig.indoor_target_temperature, 22);
      assert.ok(reactiveResult.updatedConfigEntities.includes('#config_carbon_dioxide_problem_threshold'));

      // 2. Failed persistence leaves live config and Home completely unchanged.
      shouldFailPersistence = true;
      await assert.rejects(
        () => homeManager.updateConfig({
          ...homeManager.getConfig(),
          exclude_rooms: ['hallway', 'kitchen'],
        }),
        SupervisorPersistenceError,
      );
      assert.equal(homeManager.getConfig().indoor_target_temperature, 22);
      assert.deepEqual(homeManager.getConfig().exclude_rooms, ['hallway']);
      assert.equal(homeManager.getRuntime()?.climate.home, initialHome);
      assert.equal(getUnsubscribeCallCount(), initialUnsubscribeCount);

      // 3. Structural update tears down old Home and initializes a fresh Home.
      shouldFailPersistence = false;
      const structuralResult = await homeManager.updateConfig({
        ...homeManager.getConfig(),
        exclude_rooms: ['hallway', 'kitchen'],
      });
      assert.equal(structuralResult.reloadMode, 'structural');
      const reloadedHome = homeManager.getRuntime()?.climate.home;
      assert.ok(reloadedHome);
      assert.notEqual(reloadedHome, initialHome);
      assert.ok(getUnsubscribeCallCount() > initialUnsubscribeCount);
      assert.deepEqual(homeManager.getConfig().exclude_rooms, ['hallway', 'kitchen']);
      assert.equal(persistedConfigs.length, 2);

      const unsubscribeCountBeforeDestroy = getUnsubscribeCallCount();
      homeManager.destroy();
      assert.equal(homeManager.getRuntime()?.climate.home, undefined);
      assert.ok(getUnsubscribeCallCount() > unsubscribeCountBeforeDestroy);
    } finally {
      homeManager.destroy();
    }
  });
});

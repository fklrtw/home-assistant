import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import pino from 'pino';
import type {API} from './api.js';
import {
  type ConfigStore,
  type ConfigValidationResult,
  SupervisorPersistenceError,
} from './config-store.js';
import {Home} from './home.js';
import {HomeManager, type HomeManagerConfigDiff} from './home-manager.js';

interface TestConfig {
  threshold: number;
  excludedArea: string;
  queueDelayMs: number;
}

function validateTestConfig(candidate: unknown): ConfigValidationResult<TestConfig> {
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return {valid: false, errors: {_root: 'Must be an object'}};
  }
  const record = candidate as Record<string, unknown>;
  return {
    valid: true,
    config: {
      threshold: record.threshold as number,
      excludedArea: record.excludedArea as string,
      queueDelayMs: record.queueDelayMs as number,
    },
  };
}

function diffTestConfig(previousConfig: TestConfig, nextConfig: TestConfig): HomeManagerConfigDiff<TestConfig> {
  const changedKeys: (keyof TestConfig)[] = [];
  if (previousConfig.threshold !== nextConfig.threshold) {
    changedKeys.push('threshold');
  }
  if (previousConfig.excludedArea !== nextConfig.excludedArea) {
    changedKeys.push('excludedArea');
  }
  if (previousConfig.queueDelayMs !== nextConfig.queueDelayMs) {
    changedKeys.push('queueDelayMs');
  }

  return {
    changedKeys,
    requiresStructuralReload: changedKeys.includes('excludedArea'),
    requiresReactiveUpdate: changedKeys.includes('threshold'),
    requiresApiUpdate: changedKeys.includes('queueDelayMs'),
  };
}

function createMockApi() {
  let unsubscribeCallCount = 0;
  const api = {
    minimumQueueDelayMs: 0,
    async subscribe() {
      return () => {
        unsubscribeCallCount += 1;
      };
    },
    async sendEntityState() {
      return undefined;
    },
    async sendMessage(message: {type?: string}) {
      if (message.type === 'config/area_registry/list') {
        return [
          {area_id: 'kitchen', name: 'Kitchen', aliases: []},
          {area_id: 'attic', name: 'Attic', aliases: []},
        ];
      }
      return [];
    },
    async sendRequest(path: string) {
      if (path === 'states') {
        return [
          {entity_id: 'sensor.temp', state: '20', attributes: {friendly_name: 'Temp', device_class: 'temperature'}},
          {entity_id: 'sensor.ignored_internal', state: '1', attributes: {friendly_name: 'Internal'}},
          {entity_id: 'light.lamp', state: 'on', attributes: {friendly_name: 'Lamp'}},
        ];
      }
      return [];
    },
  } as unknown as API;

  return {
    api,
    getUnsubscribeCallCount: () => unsubscribeCallCount,
  };
}

describe('HomeManager', () => {
  it('routes api, reactive, and structural config updates and preserves live state when persistence fails', async () => {
    const logger = pino({level: 'silent'});
    const {api, getUnsubscribeCallCount} = createMockApi();
    let shouldFailPersistence = false;
    const savedConfigs: TestConfig[] = [];
    let statusLogCount = 0;
    let reactiveUpdateCount = 0;

    const configStore = {
      isContainerMode: true,
      async saveConfig(nextConfig: TestConfig) {
        if (shouldFailPersistence) {
          throw new SupervisorPersistenceError('Rejected', 400);
        }
        savedConfigs.push(nextConfig);
        return nextConfig;
      },
    } as unknown as ConfigStore<TestConfig>;

    const initialConfig: TestConfig = {
      threshold: 10,
      excludedArea: 'hallway',
      queueDelayMs: 100,
    };

    const homeManager = new HomeManager({
      initialConfig,
      api,
      configStore,
      logger,
      validateConfig: validateTestConfig,
      diffConfig: diffTestConfig,
      createRuntime: (config, activeApi, runtimeLogger) => ({
        home: new Home(activeApi, runtimeLogger, {excludeAreas: [config.excludedArea]}),
        config,
      }),
      onConfigUpdated: (_runtime, nextConfig, activeApi) => {
        activeApi.minimumQueueDelayMs = nextConfig.queueDelayMs;
      },
      applyReactiveConfig: (_runtime, nextConfig) => {
        reactiveUpdateCount += 1;
        return [`#config_threshold_${nextConfig.threshold}`];
      },
      onStatusLog: () => {
        statusLogCount += 1;
      },
      ignoredSelectableEntityPrefixes: ['sensor.ignored_'],
    });

    try {
      await homeManager.initialize();
      const initialRuntime = homeManager.getRuntime();
      assert.ok(initialRuntime);
      assert.equal(statusLogCount, 1);

      const apiResult = await homeManager.updateConfig({...initialConfig, queueDelayMs: 250});
      assert.equal(apiResult.reloadMode, 'api');
      assert.equal(api.minimumQueueDelayMs, 250);
      assert.equal(homeManager.getRuntime(), initialRuntime);

      const reactiveResult = await homeManager.updateConfig({...homeManager.getConfig(), threshold: 20});
      assert.equal(reactiveResult.reloadMode, 'reactive');
      assert.equal(reactiveUpdateCount, 1);
      assert.deepEqual(reactiveResult.updatedConfigEntities, ['#config_threshold_20']);
      assert.equal(homeManager.getRuntime(), initialRuntime);

      shouldFailPersistence = true;
      await assert.rejects(
        () => homeManager.updateConfig({...homeManager.getConfig(), excludedArea: 'garage'}),
        SupervisorPersistenceError,
      );
      assert.equal(homeManager.getConfig().excludedArea, 'hallway');
      assert.equal(homeManager.getRuntime(), initialRuntime);

      shouldFailPersistence = false;
      const structuralResult = await homeManager.updateConfig({
        ...homeManager.getConfig(),
        excludedArea: 'garage',
      });
      assert.equal(structuralResult.reloadMode, 'structural');
      assert.notEqual(homeManager.getRuntime(), initialRuntime);
      assert.ok(getUnsubscribeCallCount() > 0);
      assert.equal(statusLogCount, 2);
      assert.equal(savedConfigs.length, 3);

      const options = await homeManager.getAvailableHomeAssistantOptions();
      assert.deepEqual(options.areas.map((area) => area.id), ['attic', 'kitchen']);
      assert.deepEqual(options.sensors.map((sensor) => sensor.id), ['sensor.temp']);
    } finally {
      homeManager.destroy();
    }

    assert.equal(homeManager.getRuntime(), undefined);
  });

  it('destroys a half-initialized runtime if home.init() throws', async () => {
    const logger = pino({level: 'silent'});
    const {api} = createMockApi();
    const configStore = {
      isContainerMode: false,
      async saveConfig(nextConfig: TestConfig) {
        return nextConfig;
      },
    } as unknown as ConfigStore<TestConfig>;

    let destroyedCount = 0;
    const homeManager = new HomeManager({
      initialConfig: {threshold: 10, excludedArea: 'hallway', queueDelayMs: 100},
      api,
      configStore,
      logger,
      validateConfig: validateTestConfig,
      diffConfig: diffTestConfig,
      createRuntime: (_config, activeApi, runtimeLogger) => {
        const home = new Home(activeApi, runtimeLogger);
        const originalDestroy = home.destroy.bind(home);
        home.destroy = () => {
          destroyedCount += 1;
          originalDestroy();
        };
        home.init = async () => {
          throw new Error('Init failed');
        };
        return {home};
      },
    });

    await assert.rejects(() => homeManager.initialize(), /Init failed/);
    assert.equal(destroyedCount, 1);
    assert.equal(homeManager.getRuntime(), undefined);
  });
});

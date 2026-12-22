import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, it, mock} from 'node:test';
import pino from 'pino';
import {
  ConfigStore,
  ConfigValidationError,
  type ConfigValidationResult,
  SupervisorPersistenceError,
} from './config-store.js';

interface TestConfig {
  targetTemperature: number;
  label: string;
}

/**
 * Simple validator fixture for testing generic {@link ConfigStore} behavior.
 */
function validateTestConfig(candidate: unknown): ConfigValidationResult<TestConfig> {
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return {
      valid: false,
      errors: {_root: 'Configuration must be an object.'},
    };
  }

  const record = candidate as Record<string, unknown>;
  const errors: Record<string, string> = {};

  if (typeof record.targetTemperature !== 'number' || record.targetTemperature < 0 || record.targetTemperature > 50) {
    errors.targetTemperature = 'Must be between 0 and 50.';
  }

  if (typeof record.label !== 'string' || record.label.trim().length === 0) {
    errors.label = 'Must be a non-empty string.';
  }

  if (Object.keys(errors).length > 0) {
    return {valid: false, errors};
  }

  return {
    valid: true,
    config: {
      targetTemperature: record.targetTemperature as number,
      label: (record.label as string).trim(),
    },
  };
}

describe('ConfigStore', () => {
  const temporaryDirectories: string[] = [];

  afterEach(async () => {
    mock.restoreAll();
    while (temporaryDirectories.length > 0) {
      const directoryPath = temporaryDirectories.pop()!;
      await rm(directoryPath, {recursive: true, force: true});
    }
  });

  it('writes formatted JSON to disk and reads it back with validation in development mode', async () => {
    const temporaryDirectory = await mkdtemp(join(tmpdir(), 'has-config-store-'));
    temporaryDirectories.push(temporaryDirectory);
    const configFilePath = join(temporaryDirectory, 'config.json');

    const store = new ConfigStore<TestConfig>({
      inAppContainer: false,
      optionsFilePath: configFilePath,
      logger: pino({level: 'silent'}),
      validate: validateTestConfig,
    });

    const savedConfig = await store.saveConfig({targetTemperature: 21, label: '  Living Room  '});
    const reloadedConfig = await store.loadConfig();
    const rawFileText = await readFile(configFilePath, 'utf8');

    assert.deepEqual(savedConfig, {targetTemperature: 21, label: 'Living Room'});
    assert.deepEqual(reloadedConfig, savedConfig);
    assert.ok(rawFileText.endsWith('\n'));
    assert.ok(rawFileText.includes('"targetTemperature": 21'));
  });

  it('throws ConfigValidationError when loading an invalid config from disk', async () => {
    const temporaryDirectory = await mkdtemp(join(tmpdir(), 'has-config-store-'));
    temporaryDirectories.push(temporaryDirectory);
    const configFilePath = join(temporaryDirectory, 'config.json');
    await writeFile(configFilePath, JSON.stringify({targetTemperature: 999, label: ''}), 'utf8');

    const store = new ConfigStore<TestConfig>({
      inAppContainer: false,
      optionsFilePath: configFilePath,
      logger: pino({level: 'silent'}),
      validate: validateTestConfig,
    });

    await assert.rejects(
      () => store.loadConfig(),
      (error: unknown) => {
        assert.ok(error instanceof ConfigValidationError);
        assert.ok(error.fieldErrors.targetTemperature);
        assert.ok(error.fieldErrors.label);
        return true;
      },
    );
  });

  it('validates payloads fetched from Supervisor in loadFromSupervisor()', async () => {
    mock.method(globalThis, 'fetch', async () => {
      return new Response(JSON.stringify({result: 'ok', data: {options: {targetTemperature: 99, label: 'Bad'}}}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    });

    const store = new ConfigStore<TestConfig>({
      inAppContainer: true,
      supervisorToken: 'test-supervisor-token',
      optionsFilePath: '/data/options.json',
      logger: pino({level: 'silent'}),
      validate: validateTestConfig,
    });

    await assert.rejects(
      () => store.loadFromSupervisor(),
      (error: unknown) => {
        assert.ok(error instanceof ConfigValidationError);
        assert.ok(error.fieldErrors.targetTemperature);
        return true;
      },
    );
  });

  it('posts { options } with Bearer token and timeout signal to Supervisor API in container mode', async () => {
    const capturedRequests: Array<{url: string; init: RequestInit | undefined}> = [];

    mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
      capturedRequests.push({url: String(input), init});
      return new Response(JSON.stringify({result: 'ok', data: {}}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    });

    const store = new ConfigStore<TestConfig>({
      inAppContainer: true,
      supervisorToken: 'test-supervisor-token',
      optionsFilePath: '/data/options.json',
      logger: pino({level: 'silent'}),
      validate: validateTestConfig,
    });

    const fixture: TestConfig = {targetTemperature: 20, label: 'Office'};
    await store.saveConfig(fixture);

    assert.equal(capturedRequests.length, 1);
    assert.equal(capturedRequests[0]!.url, 'http://supervisor/addons/self/options');
    assert.equal(capturedRequests[0]!.init?.method, 'POST');
    assert.deepEqual(capturedRequests[0]!.init?.headers, {
      'Authorization': 'Bearer test-supervisor-token',
      'Content-Type': 'application/json',
    });
    assert.deepEqual(JSON.parse(String(capturedRequests[0]!.init?.body)), {options: fixture});
    assert.ok(capturedRequests[0]!.init?.signal instanceof AbortSignal);
  });

  it('surfaces Supervisor 400 error messages as SupervisorPersistenceError', async () => {
    mock.method(globalThis, 'fetch', async () => {
      return new Response(JSON.stringify({result: 'error', message: 'Invalid schema for targetTemperature'}), {
        status: 400,
        headers: {'Content-Type': 'application/json'},
      });
    });

    const store = new ConfigStore<TestConfig>({
      inAppContainer: true,
      supervisorToken: 'test-supervisor-token',
      optionsFilePath: '/data/options.json',
      logger: pino({level: 'silent'}),
      validate: validateTestConfig,
    });

    await assert.rejects(
      () => store.saveConfig({targetTemperature: 20, label: 'Office'}),
      (error: unknown) => {
        assert.ok(error instanceof SupervisorPersistenceError);
        assert.equal(error.statusCode, 400);
        assert.equal(error.message, 'Invalid schema for targetTemperature');
        return true;
      },
    );
  });

  it('rejects invalid payloads before performing any file write or HTTP call', async () => {
    let fetchCalled = false;

    mock.method(globalThis, 'fetch', async () => {
      fetchCalled = true;
      return new Response('{}', {status: 200});
    });

    const store = new ConfigStore<TestConfig>({
      inAppContainer: true,
      supervisorToken: 'test-supervisor-token',
      optionsFilePath: '/data/options.json',
      logger: pino({level: 'silent'}),
      validate: validateTestConfig,
    });

    await assert.rejects(
      () => store.saveConfig({targetTemperature: 999, label: 'Office'}),
      (error: unknown) => {
        assert.ok(error instanceof ConfigValidationError);
        assert.ok(error.fieldErrors.targetTemperature);
        return true;
      },
    );

    assert.equal(fetchCalled, false);
  });
});

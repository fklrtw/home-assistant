import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {createTestSignalEnvironment, runInTestContext, type TestSignalEnvironment} from '../test/signal-helpers.js';
import {createSafeReplacer} from './serialization.js';
import {entityOf} from './signals/facade.js';
import {haEntity} from './signals/factories.js';

describe('createSafeReplacer', () => {
  const activeEnvironments: TestSignalEnvironment[] = [];

  afterEach(() => {
    while (activeEnvironments.length > 0) {
      activeEnvironments.pop()!.registry.destroy();
    }
  });

  it('serializes Signal facades with state and untrackedValue without recording dependencies and deduplicates cycles', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    const temperature = runInTestContext(environment, () => {
      return haEntity<number>('sensor.replacer_temp', {
        friendlyName: 'Replacer Temperature',
        deviceClass: 'temperature',
        unitOfMeasurement: '°C',
      });
    });

    entityOf(temperature).value = 22.4;

    const payload: Record<string, unknown> = {
      primary: temperature,
      duplicate: temperature,
    };
    payload.self = payload;

    environment.registry.startRecordingDependencies('inspector_check');
    const serialized = JSON.stringify(payload, createSafeReplacer());
    environment.registry.stopRecordingDependencies('inspector_check');

    const parsed = JSON.parse(serialized) as {
      primary?: {id: string; friendlyName: string; value: number; state: {attributes: {deviceClass: string}}};
      duplicate?: unknown;
      self?: unknown;
    };

    assert.equal(parsed.primary?.id, 'sensor.replacer_temp');
    assert.equal(parsed.primary?.friendlyName, 'Replacer Temperature');
    assert.equal(parsed.primary?.value, 22.4);
    assert.equal(parsed.primary?.state.attributes.deviceClass, 'temperature');
    // Duplicate reference to the same underlying entity is omitted to prevent cycles.
    assert.equal('duplicate' in parsed, false);
    assert.equal('self' in parsed, false);
    // Inspection serialization must never record dependencies.
    assert.deepEqual(Array.from(environment.registry.getDependencyMap().get('inspector_check') ?? []), []);
  });
});

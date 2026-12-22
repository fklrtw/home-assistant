import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {currentEntityContext, runInEntityContext} from './context.js';
import {createTestSignalEnvironment, type TestSignalEnvironment} from '../../test/signal-helpers.js';

describe('signal context', () => {
  const activeEnvironments: TestSignalEnvironment[] = [];

  afterEach(() => {
    while (activeEnvironments.length > 0) {
      activeEnvironments.pop()!.registry.destroy();
    }
  });

  it('throws a clear error when accessed outside runInEntityContext()', () => {
    assert.throws(() => {
      currentEntityContext();
    }, /runInEntityContext/);
  });

  it('supports nested contexts and restores the outer context on exit', () => {
    const outerEnvironment = createTestSignalEnvironment();
    const innerEnvironment = createTestSignalEnvironment();
    activeEnvironments.push(outerEnvironment, innerEnvironment);

    const returnedValue = runInEntityContext(outerEnvironment, () => {
      assert.equal(currentEntityContext().registry, outerEnvironment.registry);

      runInEntityContext(innerEnvironment, () => {
        assert.equal(currentEntityContext().registry, innerEnvironment.registry);
      });

      assert.equal(currentEntityContext().registry, outerEnvironment.registry);
      return 42;
    });

    assert.equal(returnedValue, 42);
    assert.throws(() => currentEntityContext(), /runInEntityContext/);
  });

  it('pops the context stack when the callback throws', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    assert.throws(() => {
      runInEntityContext(environment, () => {
        throw new Error('context failure');
      });
    }, /context failure/);

    assert.throws(() => currentEntityContext(), /runInEntityContext/);
  });

  it('rejects async / Promise-returning callbacks', () => {
    const environment = createTestSignalEnvironment();
    activeEnvironments.push(environment);

    assert.throws(() => {
      runInEntityContext(environment, async () => {
        return 'nope';
      });
    }, /does not support async/);

    // Stack must still be clean after rejecting the Promise-returning callback.
    assert.throws(() => currentEntityContext(), /runInEntityContext/);
  });
});

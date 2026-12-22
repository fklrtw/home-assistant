import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {booleanCoercion} from './boolean.js';

describe('booleanCoercion', () => {
  it('returns boolean inputs unchanged', () => {
    assert.equal(booleanCoercion(true), true);
    assert.equal(booleanCoercion(false), false);
  });

  it('coerces truthy Home Assistant string tokens to true', () => {
    for (const token of ['1', 'true', 'yes', 'on']) {
      assert.equal(booleanCoercion(token), true, `Expected "${token}" to coerce to true.`);
    }
  });

  it('coerces falsy Home Assistant string tokens to false', () => {
    for (const token of ['0', 'false', 'no', 'off']) {
      assert.equal(booleanCoercion(token), false, `Expected "${token}" to coerce to false.`);
    }
  });

  it('coerces zero to false and non-zero numbers to true', () => {
    assert.equal(booleanCoercion(0), false);
    assert.equal(booleanCoercion(1), true);
  });

  it('returns null for unavailable, unknown, empty, or unsupported inputs', () => {
    for (const invalidValue of ['unavailable', 'unknown', '', 'maybe', null, undefined, {}]) {
      assert.equal(booleanCoercion(invalidValue), null);
    }
  });
});

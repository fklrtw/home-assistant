import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {numberCoercion} from './number.js';

describe('numberCoercion', () => {
  it('throws when precision is negative', () => {
    assert.throws(() => numberCoercion(-1), /Precision must be positive/);
  });

  it('rounds numeric inputs according to precision', () => {
    assert.equal(numberCoercion(0)(21.7), 22);
    assert.equal(numberCoercion(1)(21.74), 21.7);
    assert.equal(numberCoercion(2)(-3.14159), -3.14);
  });

  it('parses integer strings when precision is 0', () => {
    const coerceInteger = numberCoercion(0);
    assert.equal(coerceInteger('42'), 42);
    assert.equal(coerceInteger('-7.9'), -7);
    assert.ok(Number.isNaN(coerceInteger('unavailable')));
  });

  it('parses and rounds float strings when precision is positive', () => {
    const coerceTwoDecimals = numberCoercion(2);
    assert.equal(coerceTwoDecimals('21.345'), 21.35);
    assert.equal(coerceTwoDecimals('-0.124'), -0.12);
    assert.ok(Number.isNaN(coerceTwoDecimals('unknown')));
  });

  it('returns null for non-number, non-string inputs', () => {
    const coerceNumber = numberCoercion(1);
    for (const invalidValue of [null, undefined, true, {}, []]) {
      assert.equal(coerceNumber(invalidValue), null);
    }
  });
});

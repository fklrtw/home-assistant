import {strictEqual, throws} from 'node:assert';
import {describe, it} from 'node:test';
import {clamp, equalOrGreaterThan, equalOrLowerThan, normalize} from './util.js';

describe('clamp', () => {
  it('returns the value when it is within bounds', () => {
    strictEqual(clamp(0, 5, 10), 5);
    strictEqual(clamp(-10, -5, 0), -5);
  });

  it('clamps to lower and upper bounds including negative values', () => {
    strictEqual(clamp(-1, -1, 0), -1);
    strictEqual(clamp(-1, -5, 0), -1);
    strictEqual(clamp(-1, 2, 0), 0);
  });

  it('supports null bounds', () => {
    strictEqual(clamp(null, -100, 0), -100);
    strictEqual(clamp(null, 50, 0), 0);
    strictEqual(clamp(0, -50, null), 0);
    strictEqual(clamp(0, 50, null), 50);
    strictEqual(clamp(null, 42, null), 42);
  });

  it('throws when lowerLimit is not less than upperLimit', () => {
    throws(() => clamp(5, 3, 5));
    throws(() => clamp(10, 5, 0));
  });
});

describe('normalize', () => {
  it('maps values within [lowerLimit, upperLimit] to [0, 1]', () => {
    strictEqual(normalize(0, 5, 10), 0.5);
    strictEqual(normalize(-1, -1, 0), 0);
    strictEqual(normalize(-1, 0, 0), 1);
    strictEqual(normalize(-20, -10, -5), 2 / 3);
  });

  it('clamps out-of-range values to 0 and 1', () => {
    strictEqual(normalize(0, -5, 10), 0);
    strictEqual(normalize(0, 20, 10), 1);
    strictEqual(normalize(-20, -30, -5), 0);
    strictEqual(normalize(-20, 5, -5), 1);
  });

  it('throws when lowerLimit is not less than upperLimit', () => {
    throws(() => normalize(5, 5, 5));
    throws(() => normalize(0, -1, -5));
  });
});

describe('comparison helpers', () => {
  it('compares numbers with equalOrGreaterThan and equalOrLowerThan', () => {
    strictEqual(equalOrGreaterThan(5, 5), true);
    strictEqual(equalOrGreaterThan(6, 5), true);
    strictEqual(equalOrGreaterThan(4, 5), false);
    strictEqual(equalOrLowerThan(5, 5), true);
    strictEqual(equalOrLowerThan(4, 5), true);
    strictEqual(equalOrLowerThan(6, 5), false);
  });
});

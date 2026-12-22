import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {DateTime} from 'luxon';
import {dateTimeCoercion} from './date-time.js';

describe('dateTimeCoercion', () => {
  it('accepts valid ISO-8601 strings, epoch milliseconds, and valid DateTime instances', () => {
    const isoResult = dateTimeCoercion('2026-12-10T07:00:00+01:00');
    assert.ok(isoResult instanceof DateTime);
    assert.equal(isoResult.isValid, true);
    assert.equal(isoResult.toMillis(), DateTime.fromISO('2026-12-10T07:00:00+01:00').toMillis());
    assert.equal(isoResult.toUTC().hour, 6);

    const epochMillis = DateTime.fromISO('2026-12-10T08:30:00+01:00').toMillis();
    const millisResult = dateTimeCoercion(epochMillis);
    assert.ok(millisResult instanceof DateTime);
    assert.equal(millisResult.isValid, true);
    assert.equal(millisResult.toMillis(), epochMillis);

    const existingDateTime = DateTime.fromISO('2026-12-10T09:15:00+01:00');
    assert.equal(dateTimeCoercion(existingDateTime), existingDateTime);
  });

  it('returns null for unavailable, unknown, empty, or invalid inputs', () => {
    assert.equal(dateTimeCoercion('unavailable'), null);
    assert.equal(dateTimeCoercion('unknown'), null);
    assert.equal(dateTimeCoercion(''), null);
    assert.equal(dateTimeCoercion('   '), null);
    assert.equal(dateTimeCoercion(null), null);
    assert.equal(dateTimeCoercion(undefined), null);
    assert.equal(dateTimeCoercion(Number.NaN), null);
    assert.equal(dateTimeCoercion(DateTime.invalid('bad timestamp')), null);
  });
});

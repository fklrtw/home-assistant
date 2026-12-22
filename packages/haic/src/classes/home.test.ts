import assert from 'node:assert/strict';
import {DateTime} from 'luxon';
import {describe, it} from 'node:test';
import {buildWindowHistoryEndpoint} from '../features/indoor-climate.js';

describe('buildWindowHistoryEndpoint', () => {
  it('includes URL-encoded start timestamp, end_time, and filter_entity_id', () => {
    const startDateTime = DateTime.fromISO('2026-12-02T14:00:00.000+01:00');
    const endDateTime = DateTime.fromISO('2026-12-09T14:00:00.000+01:00');

    const endpoint = buildWindowHistoryEndpoint(
      ['binary_sensor.office_window', 'binary_sensor.bedroom_window'],
      startDateTime,
      endDateTime,
    );

    const [pathPart, queryPart] = endpoint.split('?');
    assert.ok(pathPart !== undefined);
    assert.ok(queryPart !== undefined);
    assert.equal(pathPart, `history/period/${encodeURIComponent(startDateTime.toISO()!)}`);

    const searchParams = new URLSearchParams(queryPart);
    assert.equal(searchParams.get('end_time'), endDateTime.toISO());
    assert.equal(
      searchParams.get('filter_entity_id'),
      'binary_sensor.office_window,binary_sensor.bedroom_window',
    );
  });
});

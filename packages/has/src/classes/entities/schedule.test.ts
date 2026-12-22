import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {DateTime} from 'luxon';
import pino from 'pino';
import type {HassSchedulePeriod} from '../../hass-types.js';
import type {API} from '../api.js';
import {Registry} from '../registry.js';
import {Schedule} from './schedule.js';

/**
 * Create a minimal silent {@link Registry} for {@link Schedule} unit tests.
 */
function createTestRegistry(): Registry {
  const mockApi = {
    async getScheduleDefinition() {
      return undefined;
    },
    async sendEntityState() {
      return undefined;
    },
  } as unknown as API;

  return new Registry(mockApi, pino({level: 'silent'}));
}

describe('Schedule.getActiveIntervalsBetween', () => {
  it('projects active intervals across multi-day spans, handles 24:00:00, and merges adjacent periods', () => {
    const registry = createTestRegistry();

    try {
      const schedule = new Schedule(
        'schedule.bedroom_heating_schedule',
        'Bedroom Heating Schedule',
        registry,
        pino({level: 'silent'}),
      );

      // 2026-12-10 is a Thursday; 2026-12-11 is a Friday.
      schedule.setDefinition({
        monday: [],
        tuesday: [],
        wednesday: [],
        thursday: [
          {from: '06:00:00', to: '08:00:00'},
          {from: '22:00:00', to: '24:00:00' as unknown as HassSchedulePeriod['to']},
        ],
        friday: [
          {from: '00:00:00', to: '01:30:00'},
          {from: '06:30:00', to: '09:00:00'},
        ],
        saturday: [],
        sunday: [],
      });

      const windowStart = DateTime.fromISO('2026-12-10T07:00:00+01:00', {setZone: true});
      const windowEnd = DateTime.fromISO('2026-12-11T08:00:00+01:00', {setZone: true});

      const intervals = schedule.getActiveIntervalsBetween(windowStart, windowEnd);

      assert.equal(intervals.length, 3);
      assert.deepEqual(intervals[0], [
        DateTime.fromISO('2026-12-10T07:00:00+01:00', {setZone: true}).valueOf(),
        DateTime.fromISO('2026-12-10T08:00:00+01:00', {setZone: true}).valueOf(),
      ]);
      // 22:00-24:00 Thursday + 00:00-01:30 Friday merge into one continuous interval.
      assert.deepEqual(intervals[1], [
        DateTime.fromISO('2026-12-10T22:00:00+01:00', {setZone: true}).valueOf(),
        DateTime.fromISO('2026-12-11T01:30:00+01:00', {setZone: true}).valueOf(),
      ]);
      assert.deepEqual(intervals[2], [
        DateTime.fromISO('2026-12-11T06:30:00+01:00', {setZone: true}).valueOf(),
        DateTime.fromISO('2026-12-11T08:00:00+01:00', {setZone: true}).valueOf(),
      ]);
    } finally {
      registry.destroy();
    }
  });

  it('returns an empty array when no definition is set or end <= start', () => {
    const registry = createTestRegistry();

    try {
      const schedule = new Schedule(
        'schedule.empty',
        'Empty Schedule',
        registry,
        pino({level: 'silent'}),
      );

      const now = DateTime.fromISO('2026-12-10T12:00:00+01:00');
      assert.deepEqual(schedule.getActiveIntervalsBetween(now, now.plus({hours: 6})), []);
      assert.deepEqual(schedule.getActiveIntervalsBetween(now, now), []);
    } finally {
      registry.destroy();
    }
  });
});

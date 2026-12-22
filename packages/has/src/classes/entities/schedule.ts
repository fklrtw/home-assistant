import {DateTime} from 'luxon';
import type {Logger} from 'pino';
import type {HassScheduleDefinition, HassSchedulePeriod} from '../../hass-types.js';
import type {Registry} from '../registry.js';
import {booleanCoercion} from './coercions/boolean.js';
import {type BaseAttributeType, Entity, type EntityArea} from '../entity.js';

/**
 * ISO-8601 weekday number (`1` = Monday through `7` = Sunday).
 */
export type ISOWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/**
 * Resolved occurrence of a Home Assistant schedule period on a concrete weekday.
 */
export interface SchedulePeriod {
  /** Start time string (`HH:mm:ss`). */
  from: string;
  /** Next calculated {@link DateTime} matching this period boundary. */
  nextTimestamp: DateTime;
  /** End time string (`HH:mm:ss`). */
  to: string;
  /** ISO weekday of the period. */
  weekday: ISOWeekday;
}

/**
 * Attributes exposed by a {@link Schedule} entity.
 */
export interface ScheduleAttributes extends BaseAttributeType {
  /** ISO-8601 timestamp string of the next upcoming schedule transition. */
  nextEvent: string;
}

/**
 * Home Assistant `schedule.*` binary entity with parsed weekly period definitions
 * and helper methods to compute upcoming active/inactive transitions.
 */
export class Schedule extends Entity<boolean, ScheduleAttributes> {
  #definition = new Map<ISOWeekday, HassSchedulePeriod[]>;

  /**
   * Create a {@link Schedule} entity.
   *
   * @param id - Home Assistant schedule entity ID (e.g. `schedule.quiet_hours`).
   * @param name - Human-readable friendly name.
   * @param registry - Registry managing dependency tracking.
   * @param parentLogger - Parent Pino logger instance.
   * @param area - Optional owning area metadata.
   */
  constructor(
    id: string,
    name: string,
    registry: Registry,
    parentLogger: Logger,
    area?: EntityArea,
  ) {
    super(
      id,
      name,
      registry,
      parentLogger,
      {
        area,
        coercion: booleanCoercion,
        stalenessThreshold: {days: 7},
      },
    );
  }

  /**
   * Return the next upcoming {@link DateTime} when the schedule transitions to active,
   * or `null` if no schedule definition has been loaded.
   */
  getNextActiveEvent(): DateTime | null {
    const start = performance.now();

    if (this.#definition.size === 0) {
      return null;
    }

    const now = DateTime.now();

    let idx = 0;

    for (idx = 0; idx < 7; idx++) {
      const shiftedWeekday = ((now.weekday + idx - 1) % 7) + 1 as ISOWeekday;

      const periods = this.#definition.get(shiftedWeekday);

      if (!Array.isArray(periods)) {
        continue;
      }

      for (const period of periods) {
        const [hour, minute, second] = period.from.split(':') as [string, string, string];

        const timestamp = now.plus({days: idx}).set({
          hour: parseInt(hour),
          minute: parseInt(minute),
          second: parseInt(second),
          millisecond: 0,
        });

        if (timestamp > now) {
          this.logger.trace(`Found next active event ${timestamp} in ${performance.now() - start}ms.`);

          return timestamp;
        }
      }
    }

    return null;
  }

  /**
   * Project all active schedule intervals intersecting `[startDateTime, endDateTime]`
   * from the Home Assistant schedule definition.
   *
   * Handles multi-day spans, `24:00:00` end-of-day boundaries, clamping to the requested
   * window, and merging adjacent or overlapping periods.
   *
   * @param startDateTime - Inclusive start of the projection window.
   * @param endDateTime - Exclusive/inclusive end of the projection window.
   * @returns Sorted, merged `[startMs, endMs]` intervals in epoch milliseconds.
   */
  getActiveIntervalsBetween(startDateTime: DateTime, endDateTime: DateTime): [number, number][] {
    if (this.#definition.size === 0 || !startDateTime.isValid || !endDateTime.isValid || endDateTime <= startDateTime) {
      return [];
    }

    const windowStartMs = startDateTime.valueOf();
    const windowEndMs = endDateTime.valueOf();
    const rawIntervals: [number, number][] = [];

    let cursorDay = startDateTime.startOf('day');
    const lastDay = endDateTime.startOf('day');

    while (cursorDay <= lastDay) {
      const weekdayPeriods = this.#definition.get(cursorDay.weekday as ISOWeekday);

      if (Array.isArray(weekdayPeriods)) {
        for (const period of weekdayPeriods) {
          const fromParts = period.from.split(':').map((part) => Number.parseInt(part, 10));
          const toParts = period.to.split(':').map((part) => Number.parseInt(part, 10));

          const fromHour = fromParts[0] ?? 0;
          const fromMinute = fromParts[1] ?? 0;
          const fromSecond = fromParts[2] ?? 0;

          const toHour = toParts[0] ?? 0;
          const toMinute = toParts[1] ?? 0;
          const toSecond = toParts[2] ?? 0;

          const periodStart = cursorDay.set({
            hour: fromHour,
            minute: fromMinute,
            second: fromSecond,
            millisecond: 0,
          });

          const isEndOfDay = toHour >= 24 || period.to <= period.from;
          const periodEnd = isEndOfDay
            ? cursorDay.plus({days: 1}).startOf('day')
            : cursorDay.set({
                hour: toHour,
                minute: toMinute,
                second: toSecond,
                millisecond: 0,
              });

          const clampedStartMs = Math.max(windowStartMs, periodStart.valueOf());
          const clampedEndMs = Math.min(windowEndMs, periodEnd.valueOf());

          if (clampedEndMs > clampedStartMs) {
            rawIntervals.push([clampedStartMs, clampedEndMs]);
          }
        }
      }

      cursorDay = cursorDay.plus({days: 1});
    }

    if (rawIntervals.length === 0) {
      return [];
    }

    rawIntervals.sort((firstInterval, secondInterval) => firstInterval[0] - secondInterval[0]);

    const mergedIntervals: [number, number][] = [];
    for (const currentInterval of rawIntervals) {
      const previousInterval = mergedIntervals[mergedIntervals.length - 1];
      if (previousInterval !== undefined && currentInterval[0] <= previousInterval[1]) {
        previousInterval[1] = Math.max(previousInterval[1], currentInterval[1]);
      } else {
        mergedIntervals.push([currentInterval[0], currentInterval[1]]);
      }
    }

    return mergedIntervals;
  }

  setDefinition(definition: HassScheduleDefinition): void {
    for (const weekdayName in definition) {
      this.#definition.set(DateTime.fromFormat(weekdayName, 'EEEE').weekday as ISOWeekday, definition[weekdayName as keyof HassScheduleDefinition].sort((a, b) => {
        return a.from.localeCompare(b.from);
      }));
    }
  }
}
import {DateTime} from 'luxon';
import type {Logger} from 'pino';
import {Entity} from '../entity.js';
import type {Registry} from '../registry.js';

/**
 * Internal reactive `#time` entity that emits the current Luxon {@link DateTime}
 * every 30 seconds so time-dependent computed entities re-evaluate automatically.
 */
export class TimeSensor extends Entity<DateTime> {
  /**
   * Periodic 30-second interval handle updating the current timestamp.
   */
  #tickInterval: ReturnType<typeof setInterval> | null = null;

  /**
   * Create a {@link TimeSensor} and start its 30-second tick interval.
   *
   * @param registry - Registry managing dependency tracking.
   * @param parentLogger - Parent Pino logger instance.
   */
  constructor(
    registry: Registry,
    parentLogger: Logger,
  ) {
    super(
      '#time',
      'Time',
      registry,
      parentLogger,
    );

    this.value = DateTime.now();

    this.#tickInterval = setInterval(() => {
      this.logger.debug(`Ticking time-dependent entities.`);

      this.value = DateTime.now();
    }, 30 * 1000);
  }

  /**
   * Stop the periodic time-tick interval when tearing down {@link Home}.
   */
  destroy(): void {
    if (this.#tickInterval !== null) {
      clearInterval(this.#tickInterval);
      this.#tickInterval = null;
    }
  }

  /**
   * Return the epoch millisecond timestamp of the current value, falling back to `DateTime.now()`.
   */
  override valueOf() {
    if (this.value === null) {
      return DateTime.now().valueOf();
    }

    return this.value.valueOf();
  }
}
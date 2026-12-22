import {ComputedEntity, type Registry} from '@fklrtw/has';
import type {Logger} from 'pino';
import {round} from '../../../../util.js';
import type {IndoorClimateArea} from '../../../../features/indoor-climate.js';

/**
 * Default minimum open-window duration in minutes (`> duration`) required for a ventilation
 * interval to count as proper ventilation.
 */
export const DEFAULT_MINIMUM_VENTILATION_DURATION_MINUTES = 5;

/**
 * Default duration in hours after proper ventilation during which recency inhibition rises
 * from `-1` to `0`.
 */
export const DEFAULT_VENTILATION_RECENCY_INHIBITION_HOURS = 6;

/**
 * Default duration in hours after proper ventilation at which staleness urgency reaches `+1`.
 */
export const DEFAULT_VENTILATION_ENFORCEMENT_HOURS = 24;

/**
 * Compute ventilation necessity due to elapsed time since the last proper ventilation using a
 * $C^1$-smooth piecewise-quadratic curve around `recencyInhibitionHours`.
 *
 * - For `0 <= t <= recencyInhibitionHours` (when `recencyInhibitionHours > 0`):
 *   $-(1 - t / recencyInhibitionHours)^2$, rising smoothly from `-1` at `t = 0` to `0` at `t = recencyInhibitionHours`.
 * - For `recencyInhibitionHours < t < enforcementHours`:
 *   $((t - recencyInhibitionHours) / (enforcementHours - recencyInhibitionHours))^2$, rising smoothly from `0` to `1`.
 * - For `t >= enforcementHours`: `1`.
 *
 * Negative `elapsedHours` values (e.g. from clock skew) are clamped to `0`, and `-0` is normalized to `0`.
 *
 * @param elapsedHours - Hours elapsed since the end of the last qualifying ventilation interval.
 * @param recencyInhibitionHours - Hours after proper ventilation during which recency inhibition applies.
 * @param enforcementHours - Hours after proper ventilation at which urgency reaches `+1`.
 * @returns Ventilation necessity contribution in `[-1, 1]`, rounded to 3 decimal places.
 */
export function calculateVentilationNecessityDueToTimeSinceLastVentilation(
  elapsedHours: number,
  recencyInhibitionHours: number,
  enforcementHours: number,
): number {
  const clampedElapsedHours = Math.max(0, elapsedHours);

  if (recencyInhibitionHours > 0 && clampedElapsedHours <= recencyInhibitionHours) {
    const remainingInhibitionFraction = 1 - clampedElapsedHours / recencyInhibitionHours;
    const roundedInhibition = round(-(remainingInhibitionFraction ** 2), 3);

    return roundedInhibition === 0 ? 0 : roundedInhibition;
  }

  if (clampedElapsedHours >= enforcementHours) {
    return 1;
  }

  const promotionWindowHours = enforcementHours - recencyInhibitionHours;

  if (promotionWindowHours <= 0) {
    return 1;
  }

  const promotionFraction = (clampedElapsedHours - recencyInhibitionHours) / promotionWindowHours;

  return round(promotionFraction ** 2, 3);
}

/**
 * Computed entity tracking how urgently an {@link Area} needs ventilation based on the elapsed
 * time since its last proper open-window interval (`> minimum_ventilation_duration` minutes).
 */
export class VentilationNecessityDueToTimeSinceLastVentilation extends ComputedEntity<number> {
  /**
   * Create a {@link VentilationNecessityDueToTimeSinceLastVentilation} entity for an area.
   *
   * @param registry - Registry used for automatic dependency tracking.
   * @param parentLogger - Parent Pino logger instance.
   * @param area - Monitored area owning the window sensors and ventilation history.
   */
  constructor(
    registry: Registry,
    parentLogger: Logger,
    area: IndoorClimateArea,
  ) {
    super(
      `haic_${area.id}_ventilation_necessity_due_to_time_since_last_ventilation`,
      `${area.name} ventilation necessity due to time since last ventilation`,
      registry,
      () => {
        // Read reactive configuration entities up front so Registry always records them as dependencies,
        // even when an early return path is taken.
        const minimumVentilationDurationMinutes = area.home.minimumVentilationDurationConfig();
        const recencyInhibitionHours = area.home.ventilationRecencyInhibitionHoursConfig();
        const enforcementHours = area.home.ventilationEnforcementHoursConfig();

        if (area.isVentilating) {
          return 0;
        }

        if (area.windowSensors.length === 0) {
          return 0;
        }

        const lastVentilationInterval = area.getLastVentilationIntervalMatching(
          (interval) => interval.length('minutes') > minimumVentilationDurationMinutes,
        );

        if (lastVentilationInterval === null) {
          // Area has window sensors, but no qualifying ventilation interval was found in the loaded history.
          return 1;
        }

        const currentTime = area.home.timeSensor();

        if (currentTime === null || lastVentilationInterval.end === null) {
          return 0;
        }

        this.logger.debug(`Last considered ventilation interval ended ${lastVentilationInterval.end}.`);

        const elapsedHours = (currentTime.valueOf() - lastVentilationInterval.end.valueOf()) / (3600 * 1000);

        return calculateVentilationNecessityDueToTimeSinceLastVentilation(
          elapsedHours,
          recencyInhibitionHours,
          enforcementHours,
        );
      },
      {
        area,
        stateClass: 'measurement',
        icon: 'mdi:clock-alert-outline',
      },
      parentLogger,
    );
  }
}

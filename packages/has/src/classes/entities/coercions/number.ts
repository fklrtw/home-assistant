import {round} from '../../../util.js';
import type {ValueCoercion} from './types.js';

/**
 * Create a {@link ValueCoercion} that converts numeric values or numeric strings into
 * numbers rounded to `precision` decimal places.
 *
 * @param precision - Non-negative number of decimal places (defaults to `0`, using `parseInt` for strings).
 * @returns Coercion function returning a number or `null` for unsupported input types.
 * @throws Error if `precision` is negative.
 */
export function numberCoercion(precision: number = 0): ValueCoercion<number> {
  if (precision < 0) {
    throw new Error(`[Sensor] Precision must be positive.`);
  }

  return (val: unknown) => {
    if (typeof val === 'number') {
      return round(val, precision);
    }

    if (typeof val === 'string' && precision === 0) {
      return parseInt(val);
    }

    if (typeof val === 'string' && precision > 0) {
      return round(parseFloat(val), precision);
    }

    return null;
  }
}
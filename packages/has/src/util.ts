import {ok} from 'node:assert';

/**
 * Generic utility functions shared by `@fklrtw/has` and downstream consumers.
 */

/**
 * Round a numeric value to a fixed number of decimal places.
 *
 * @param value - Number to round.
 * @param precision - Non-negative decimal precision.
 * @returns Rounded number.
 */
export function round(value: number, precision: number): number {
  if (precision < 0) {
    throw new Error('Precision must be non-negative.');
  }

  const power = Math.pow(10, precision);

  return Math.round(value * power) / power;
}

/**
 * Wait asynchronously for the specified number of milliseconds.
 *
 * @param milliseconds - Delay duration in milliseconds.
 */
export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Convert a `snake_case` string to `camelCase`.
 *
 * @param snakeCase - Input string in `snake_case`.
 * @returns Converted string in `camelCase`.
 */
export function snakeCaseToCamelCase(snakeCase: string): string {
  return snakeCase.replaceAll(/_[a-z]/g, (match) => {
    return match.slice(1).toUpperCase();
  });
}

/**
 * Convert a `camelCase` string to `snake_case`.
 *
 * @param camelCase - Input string in `camelCase`.
 * @returns Converted string in `snake_case`.
 */
export function camelCaseToSnakeCase(camelCase: string): string {
  return camelCase.replaceAll(/[A-Z]/g, (match) => {
    return `_${match.toLowerCase()}`;
  });
}

/**
 * Convert all own enumerable keys of an object from `camelCase` to `snake_case`.
 *
 * @param object - Input record with `camelCase` keys.
 * @returns New record with `snake_case` keys.
 */
export function snakify(object: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const key in object) {
    result[camelCaseToSnakeCase(key)] = object[key];
  }

  return result;
}

/**
 * Clamp a numeric value between optional lower and upper bounds.
 *
 * @param lowerLimit - Inclusive minimum bound, or `null` for no lower bound.
 * @param value - Value to clamp.
 * @param upperLimit - Inclusive maximum bound, or `null` for no upper bound.
 * @returns Clamped value.
 */
export function clamp(lowerLimit: null | number, value: number, upperLimit: null | number): number {
  if (lowerLimit !== null && upperLimit !== null) {
    ok(lowerLimit < upperLimit);
  }

  let clampedValue = value;

  if (upperLimit !== null) {
    clampedValue = Math.min(clampedValue, upperLimit);
  }

  if (lowerLimit !== null) {
    clampedValue = Math.max(clampedValue, lowerLimit);
  }

  return clampedValue;
}

/**
 * Normalize a numeric value within `[lowerLimit, upperLimit]` to `[0, 1]`.
 *
 * Out-of-range inputs are clamped to `0` or `1`.
 *
 * @param lowerLimit - Lower bound of the input range.
 * @param value - Value to normalize.
 * @param upperLimit - Upper bound of the input range (must be greater than `lowerLimit`).
 * @returns Normalized value in `[0, 1]`.
 */
export function normalize(lowerLimit: number, value: number, upperLimit: number): number {
  ok(lowerLimit < upperLimit);

  const clampedValue = clamp(lowerLimit, value, upperLimit);

  return (clampedValue - lowerLimit) / (upperLimit - lowerLimit);
}

/**
 * Check whether the first number is equal to or greater than the second number.
 *
 * @param firstValue - Left-hand operand.
 * @param secondValue - Right-hand operand.
 * @returns `true` if `firstValue >= secondValue`.
 */
export const equalOrGreaterThan = (firstValue: number, secondValue: number): boolean => {
  return firstValue >= secondValue;
};

/**
 * Check whether the first number is equal to or lower than the second number.
 *
 * @param firstValue - Left-hand operand.
 * @param secondValue - Right-hand operand.
 * @returns `true` if `firstValue <= secondValue`.
 */
export const equalOrLowerThan = (firstValue: number, secondValue: number): boolean => {
  return firstValue <= secondValue;
};

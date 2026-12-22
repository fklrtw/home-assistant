import {DateTime} from 'luxon';

/**
 * Coerce a raw Home Assistant state value into a valid Luxon {@link DateTime},
 * returning `null` for `'unavailable'`, `'unknown'`, empty strings, or invalid timestamps.
 *
 * @param value - Raw value to coerce to {@link DateTime}.
 * @returns Valid {@link DateTime} instance or `null`.
 */
export function dateTimeCoercion(value: unknown): DateTime | null {
  if (value instanceof DateTime) {
    return value.isValid ? value : null;
  }

  if (typeof value === 'number') {
    const parsedTimestamp = DateTime.fromMillis(value);
    return parsedTimestamp.isValid ? parsedTimestamp : null;
  }

  if (typeof value === 'string') {
    const trimmedValue = value.trim();
    if (trimmedValue.length === 0) {
      return null;
    }

    const parsedTimestamp = DateTime.fromISO(trimmedValue);
    return parsedTimestamp.isValid ? parsedTimestamp : null;
  }

  return null;
}
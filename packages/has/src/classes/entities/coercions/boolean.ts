/**
 * String to boolean coercion
 * @param val Value to coerce to boolean
 */
export function booleanCoercion(val: unknown): boolean | null {
  if (typeof val === 'boolean') {
    return val;
  }

  if (typeof val === 'number') {
    return val !== 0;
  }

  if (typeof val === 'string') {
    if (['1', 'true', 'yes', 'on'].includes(val)) {
      return true;
    }

    if (['0', 'false', 'no', 'off'].includes(val)) {
      return false;
    }
  }

  return null;
}
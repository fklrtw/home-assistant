/**
 * A value coercion
 */
export type ValueCoercion<T> = (value: unknown) => null | T;
/**
 * Generic teardown contract implemented by reactive entities that own timers,
 * cleanup callbacks, or other resources that must be released on registry teardown.
 */
export interface Destroyable {
  /**
   * Release any resources owned by this object (timers, subscriptions, cleanups).
   * Implementations should be idempotent.
   */
  destroy(): void;
}

/**
 * Type guard checking whether an unknown candidate implements {@link Destroyable}.
 *
 * @param candidate - Value to inspect.
 * @returns `true` when `candidate` is a non-null object with a `destroy` method.
 */
export function isDestroyable(candidate: unknown): candidate is Destroyable {
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    'destroy' in candidate &&
    typeof (candidate as {destroy: unknown}).destroy === 'function'
  );
}

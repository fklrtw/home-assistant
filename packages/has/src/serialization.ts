import {Entity} from './classes/entity.js';
import {entityOf, isSignal} from './signals/facade.js';

/**
 * Create a `JSON.stringify` replacer function that converts `Map` and `Set`
 * instances into arrays, serializes {@link Entity} and callable `Signal` facades
 * with their current `state` and `untrackedValue` (without recording dependencies),
 * and omits circular object references.
 *
 * @returns Replacer function compatible with `JSON.stringify`.
 */
export function createSafeReplacer(): (key: string, value: unknown) => unknown {
  // Track visited objects to detect circular references without preventing GC.
  const seenObjects = new WeakSet<object>();

  return (_key: string, candidateValue: unknown): unknown => {
    const resolvedValue = isSignal(candidateValue) ? entityOf(candidateValue) : candidateValue;

    if (typeof resolvedValue === 'object' && resolvedValue !== null) {
      if (seenObjects.has(resolvedValue)) {
        return void 0;
      }

      seenObjects.add(resolvedValue);

      // Convert Map and Set instances so JSON serialization preserves their entries.
      if (resolvedValue instanceof Map || resolvedValue instanceof Set) {
        return Array.from(resolvedValue);
      }

      if (resolvedValue instanceof Entity) {
        return {
          ...resolvedValue,
          state: resolvedValue.state,
          value: resolvedValue.untrackedValue,
        };
      }
    }

    return resolvedValue;
  };
}

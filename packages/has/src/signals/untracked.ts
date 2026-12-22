import {runUntracked} from '../classes/tracking-scope.js';

/**
 * Execute `callback` synchronously without recording upstream signal reads as
 * dependencies on any active computation recording frame.
 *
 * Unlike entity creation factories, `untracked()` is context-free and may be
 * called inside `computed()` or `effect()` callbacks long after
 * `runInEntityContext()` has returned. A dirty `ComputedEntity` read inside
 * `untracked()` still refreshes and records **its own** upstream dependencies.
 *
 * @param callback - Synchronous callback whose reads should not be tracked.
 * @returns The return value of `callback`.
 */
export function untracked<RESULT>(callback: () => RESULT): RESULT {
  return runUntracked(callback);
}

/**
 * Engine-level untracked scope counter used by {@link Registry.recordDependency}
 * and the signal layer's `untracked()` helper.
 *
 * Keeping this state inside the engine layer guarantees that engine-internal reads
 * (such as `area.isVentilating` reading window sensors) also honour `untracked()`
 * without introducing any circular dependency from `src/classes/` to `src/signals/`.
 */

/**
 * Current nesting depth of active {@link runUntracked} calls.
 * When greater than `0`, dependency recording is suppressed.
 */
let untrackedDepth = 0;

/**
 * Execute `callback` synchronously with dependency recording suppressed.
 *
 * Supports arbitrary nesting and always restores the previous depth in a `finally`
 * block even if `callback` throws.
 *
 * @param callback - Synchronous callback to run without recording dependencies.
 * @returns The return value of `callback`.
 */
export function runUntracked<RESULT>(callback: () => RESULT): RESULT {
  untrackedDepth += 1;

  try {
    return callback();
  } finally {
    untrackedDepth -= 1;
  }
}

/**
 * Determine whether dependency recording is currently suppressed by an active
 * {@link runUntracked} scope.
 *
 * @returns `true` when reads should skip dependency recording; `false` otherwise.
 */
export function isUntracked(): boolean {
  return untrackedDepth > 0;
}

/**
 * Save the current untracked depth and reset it to `0` so a newly started
 * dependency recording frame (for example when a dirty `ComputedEntity` is
 * refreshed during an `untracked()` read) records its own upstream dependencies.
 *
 * @returns The saved untracked depth to pass back to {@link restoreUntrackedScope}.
 */
export function suspendUntrackedScope(): number {
  const savedDepth = untrackedDepth;
  untrackedDepth = 0;

  return savedDepth;
}

/**
 * Restore an untracked depth previously saved by {@link suspendUntrackedScope}.
 *
 * @param savedDepth - Previously saved untracked nesting depth.
 */
export function restoreUntrackedScope(savedDepth: number): void {
  untrackedDepth = savedDepth;
}

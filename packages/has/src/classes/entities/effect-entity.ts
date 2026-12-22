import {DateTime} from 'luxon';
import type {Logger} from 'pino';
import type {Registry} from '../registry.js';
import {runUntracked} from '../tracking-scope.js';
import type {ComputedEntityOptions} from './computed.js';
import {Trigger} from './trigger.js';

/**
 * Cleanup callback registered inside an {@link EffectFunction} via `onCleanup()`.
 */
export type EffectCleanup = () => void;

/**
 * Angular-style reactive effect callback.
 *
 * All upstream signal reads performed during execution are tracked automatically.
 * Call `onCleanup(fn)` to register teardown logic invoked before the next re-run
 * and when the effect is destroyed.
 */
export type EffectFunction = (onCleanup: (cleanup: EffectCleanup) => void) => void;

/**
 * Construction options for {@link EffectEntity}.
 */
export interface EffectEntityOptions extends Omit<ComputedEntityOptions<DateTime>, 'stalenessMode'> {
  /**
   * Optional callback executed once when the effect is destroyed (after pending cleanups).
   */
  onDestroy?: () => void;
}

/**
 * Reactive side-effect entity backing `effect()`.
 *
 * Runs `effectFunction` with full dependency tracking, executes any registered
 * `onCleanup` callbacks untracked before re-running or on {@link destroy}, and
 * stores the {@link DateTime} of its most recent execution as the entity value.
 */
export class EffectEntity extends Trigger<DateTime> {
  /**
   * Cleanup callbacks registered by the most recent execution of `effectFunction`.
   */
  #pendingCleanups: EffectCleanup[] = [];

  /**
   * Whether {@link destroy} has been called.
   */
  #isDestroyed = false;

  /**
   * Optional teardown callback executed once on {@link destroy}.
   */
  #onDestroy: (() => void) | undefined;

  /**
   * Create an {@link EffectEntity}.
   *
   * @param id - Unique entity identifier in {@link Registry}.
   * @param friendlyName - Human-readable friendly name.
   * @param registry - Registry managing dependency tracking and teardown.
   * @param effectFunction - Tracked side-effect callback accepting `onCleanup`.
   * @param options - Entity and latency options (`stalenessMode` is always `'never'`).
   * @param parentLogger - Parent Pino logger instance.
   */
  constructor(
    id: string,
    friendlyName: string,
    registry: Registry,
    effectFunction: EffectFunction,
    options: EffectEntityOptions,
    parentLogger: Logger,
  ) {
    const {onDestroy, ...computedOptions} = options;

    super(
      id,
      friendlyName,
      registry,
      () => {
        if (this.#isDestroyed) {
          return this.rawValue;
        }

        this.#runPendingCleanups();

        effectFunction((cleanup) => {
          if (this.#isDestroyed) {
            runUntracked(cleanup);
            return;
          }

          this.#pendingCleanups.push(cleanup);
        });

        return DateTime.now();
      },
      {
        ...computedOptions,
        deviceClass: computedOptions.deviceClass ?? 'timestamp',
        stalenessMode: 'never',
      },
      parentLogger,
    );

    this.#onDestroy = onDestroy;
    this.logger = parentLogger.child({name: 'effect'});
  }

  /**
   * Drain and invoke all pending cleanup callbacks inside an untracked scope.
   */
  #runPendingCleanups(): void {
    const cleanupsToRun = this.#pendingCleanups.splice(0, this.#pendingCleanups.length);

    runUntracked(() => {
      for (const cleanup of cleanupsToRun) {
        cleanup();
      }
    });
  }

  /**
   * Tear down the effect, running pending cleanups and the optional `onDestroy` callback.
   * Idempotent: subsequent calls are no-ops.
   */
  override destroy(): void {
    if (this.#isDestroyed) {
      return;
    }

    this.#isDestroyed = true;
    super.destroy();
    this.#runPendingCleanups();

    if (typeof this.#onDestroy === 'function') {
      const destroyCallback = this.#onDestroy;
      this.#onDestroy = undefined;
      runUntracked(destroyCallback);
    }
  }
}

import {Duration, type DurationLike} from 'luxon';
import type {Logger} from 'pino';
import type {Registry} from '../registry.js';
import {runUntracked} from '../tracking-scope.js';
import type {ComputedEntityOptions} from './computed.js';
import {Trigger} from './trigger.js';

/**
 * Definition passed to {@link EdgeTrigger} / `trigger()`.
 */
export interface EdgeTriggerDefinition {
  /**
   * Tracked predicate evaluated whenever upstream dependencies change.
   */
  when: () => boolean;

  /**
   * Side-effect callback executed **untracked** on a `false`/`null` → `true`
   * rising edge (after `debounceTime`, if configured).
   */
  then: () => void;

  /**
   * Optional debounce duration that `when()` must remain `true` before `then()` fires.
   */
  debounceTime?: DurationLike;
}

/**
 * Edge-triggered reactive entity backing `trigger()`.
 *
 * Evaluates `definition.when()` with dependency tracking, stores the resulting
 * `boolean` condition as its entity value (published to Home Assistant), and
 * invokes `definition.then()` inside `runUntracked()` only on rising edges
 * (`false`/`null` → `true`).
 */
export class EdgeTrigger extends Trigger<boolean> {
  /**
   * Pending debounce timer handle, or `null` when idle.
   */
  #timeout: ReturnType<typeof setTimeout> | null = null;

  /**
   * Whether {@link destroy} has been called.
   */
  #isDestroyed = false;

  /**
   * Normalized debounce duration in milliseconds (`0` for immediate execution).
   */
  #debounceMilliseconds: number;

  /**
   * Create an {@link EdgeTrigger}.
   *
   * @param id - Unique entity identifier in {@link Registry}.
   * @param friendlyName - Human-readable friendly name.
   * @param registry - Registry managing dependency tracking and teardown.
   * @param definition - Tracked condition, untracked action, and optional debounce duration.
   * @param options - Computed entity options (such as `area` and `minimumLatency`).
   * @param parentLogger - Parent Pino logger instance.
   */
  constructor(
    id: string,
    friendlyName: string,
    registry: Registry,
    definition: EdgeTriggerDefinition,
    options: ComputedEntityOptions<boolean>,
    parentLogger: Logger,
  ) {
    super(
      id,
      friendlyName,
      registry,
      () => {
        if (this.#isDestroyed) {
          return this.rawValue;
        }

        const previousValue = this.rawValue;
        const condition = definition.when();

        if (condition && !previousValue) {
          if (this.#debounceMilliseconds <= 0) {
            runUntracked(definition.then);
          } else if (this.#timeout === null) {
            this.#timeout = setTimeout(() => {
              this.#timeout = null;

              if (!this.#isDestroyed) {
                runUntracked(definition.then);
              }
            }, this.#debounceMilliseconds);

            this.logger.debug(`Value of ${this.id} turned on. Starting debounce timer (${this.#debounceMilliseconds}ms)...`);
          }
        } else if (!condition && previousValue && this.#timeout !== null) {
          clearTimeout(this.#timeout);
          this.#timeout = null;
          this.logger.debug(`Value of ${this.id} turned off. Cleared debounce timer...`);
        }

        return condition;
      },
      {
        ...options,
        hassDomain: options.hassDomain ?? 'binary_sensor',
      },
      parentLogger,
    );

    this.#debounceMilliseconds = typeof definition.debounceTime !== 'undefined'
      ? Math.max(0, Duration.fromDurationLike(definition.debounceTime).toMillis())
      : 0;
    this.logger = parentLogger.child({name: 'edge-trigger'});
  }

  /**
   * Cancel any pending debounce timer and prevent future firings.
   * Idempotent: subsequent calls are no-ops.
   */
  override destroy(): void {
    this.#isDestroyed = true;
    super.destroy();

    if (this.#timeout !== null) {
      clearTimeout(this.#timeout);
      this.#timeout = null;
    }
  }
}

import {DateTime, Duration, type DurationLike} from 'luxon';
import type {Logger} from 'pino';
import type {Destroyable} from '../destroyable.js';
import {Entity, type EntityOptions, type ValueType} from '../entity.js';
import type {Registry} from '../registry.js';

/**
 * Pure computation callback evaluated by a {@link ComputedEntity} when recomputing its value.
 */
export type ValueComputation<VALUE_TYPE extends ValueType> = () => null | VALUE_TYPE;

/**
 * Configuration options for {@link ComputedEntity}.
 */
export interface ComputedEntityOptions<VALUE_TYPE extends ValueType> extends EntityOptions<VALUE_TYPE> {
  /**
   * Minimum interval between consecutive non-forced recomputations (defaults to 30 seconds).
   */
  minimumLatency?: DurationLike;

  /**
   * Controls how staleness is derived from upstream dependencies:
   * - `'any-dependency'` (default): stale if never computed or any upstream dependency is stale.
   * - `'never'`: only stale before first computation (used by aggregating entities such as
   *   `VentilationNecessitySensor` that gracefully ignore individual stale/null sub-sensors).
   */
  stalenessMode?: 'any-dependency' | 'never';
}

/**
 * Derived reactive entity whose value is computed from upstream {@link Registry}
 * dependencies recorded automatically during evaluation of {@link compute}.
 */
export class ComputedEntity<VALUE_TYPE extends ValueType> extends Entity<VALUE_TYPE> implements Destroyable {
  /**
   * Single pending trailing-edge timer scheduled when a non-forced update arrives
   * before `#minimumLatency` has elapsed. Never stacked or reset by subsequent updates.
   */
  #deferredUpdateTimeout: ReturnType<typeof setTimeout> | null = null;

  /**
   * Whether {@link destroy} has been called on this entity.
   */
  #isDestroyed = false;

  /**
   * Whether this sensor needs an update
   */
  #isDirty = true;

  /**
   * Timestamp of last computation
   */
  #lastComputationTimestamp = DateTime.fromSeconds(0);

  /**
   * Serialized signature of the most recently observed outbound dynamic metadata
   * (`icon` and `customAttributes`), used to push metadata-only updates.
   */
  #lastOutboundMetadataSignature: string | null = null;

  /**
   * Minimum latency between two computations
   */
  #minimumLatency = Duration.fromObject({seconds: 30});

  /**
   * Strategy used to derive staleness from upstream dependencies.
   */
  #stalenessMode: 'any-dependency' | 'never' = 'any-dependency';

  /**
   * Create a {@link ComputedEntity}.
   *
   * @param id - Unique entity identifier in {@link Registry}.
   * @param name - Human-readable friendly name.
   * @param registry - Registry managing dependency tracking and update propagation.
   * @param compute - Pure callback returning the derived value (or `null`).
   * @param options - Entity metadata, latency throttling, and staleness options.
   * @param parentLogger - Parent Pino logger instance.
   */
  constructor(
    id: string,
    name: string,
    registry: Registry,
    public compute: ValueComputation<VALUE_TYPE>,
    options: ComputedEntityOptions<VALUE_TYPE>,
    parentLogger: Logger,
  ) {
    super(id, name, registry, parentLogger, options);

    this.logger = parentLogger.child({name: 'computed'});

    if (typeof options.minimumLatency !== 'undefined') {
      this.#minimumLatency = Duration.fromDurationLike(options.minimumLatency);
    }

    if (typeof options.stalenessMode !== 'undefined') {
      this.#stalenessMode = options.stalenessMode;
    }
  }

  /**
   * Determine whether this computed entity is stale.
   *
   * Computed entities derive staleness from their upstream dependencies rather than
   * expiring on an independent wall-clock timeout:
   * - Before the first computation (`!this.hasLastUpdate`), the entity is stale.
   * - When `stalenessMode` is `'never'`, the entity is never stale once computed.
   * - Otherwise (`'any-dependency'`), it is stale if any recorded upstream dependency is stale.
   *
   * @param visitedEntityIds - Visited entity identifiers used as a defensive cycle guard.
   */
  override isStale(visitedEntityIds?: Set<string>): boolean {
    if (!this.hasLastUpdate) {
      return true;
    }

    if (this.#stalenessMode === 'never') {
      return false;
    }

    const visited = visitedEntityIds ?? new Set<string>();
    visited.add(this.id);

    return this.registry.hasStaleDependency(this.id, visited);
  }

  /**
   * Return whether this entity has been invalidated and needs recomputation.
   *
   * @returns `true` if dirty, otherwise `false`.
   */
  isDirty() {
    return this.#isDirty;
  }

  /**
   * Mark this computed entity as dirty and immediately attempt recomputation.
   *
   * @param force - When `true`, bypasses `#minimumLatency` (used for config hot-reloads).
   */
  markDirty(force = false) {
    this.#isDirty = true;

    this.update(force);
  }

  /**
   * Cancel any pending trailing-edge deferred update timer and stop future evaluations.
   * Idempotent: subsequent calls are no-ops.
   */
  destroy(): void {
    this.#isDestroyed = true;

    if (this.#deferredUpdateTimeout !== null) {
      clearTimeout(this.#deferredUpdateTimeout);
      this.#deferredUpdateTimeout = null;
    }
  }

  /**
   * Update/re-compute the value of the sensor.
   *
   * When a non-forced update arrives before `#minimumLatency` has elapsed, a single
   * non-stacking trailing-edge timer is scheduled for the remaining duration so
   * side-effect entities (and leaf sensors) still converge to the latest state
   * once the latency window closes.
   *
   * @param force - When `true`, bypasses `#minimumLatency` and cancels any pending deferred timer.
   */
  update(force = false) {
    if (this.#isDestroyed) {
      return;
    }

    const now = DateTime.now();
    const nextAllowedTimestamp = this.#lastComputationTimestamp.plus(this.#minimumLatency);

    if (!force && now < nextAllowedTimestamp) {
      // Schedule at most one trailing-edge timer for the end of the minimumLatency window.
      if (this.#deferredUpdateTimeout === null) {
        const remainingMilliseconds = Math.max(1, nextAllowedTimestamp.toMillis() - now.toMillis());

        this.#deferredUpdateTimeout = setTimeout(() => {
          this.#deferredUpdateTimeout = null;

          if (!this.#isDestroyed && this.#isDirty) {
            this.update(false);
          }
        }, remainingMilliseconds);

        this.logger.debug(
          `Deferring push update for ${this.id} by ${remainingMilliseconds}ms until minimumLatency elapses.`,
        );
      } else {
        this.logger.trace(
          `Skipping duplicate timer scheduling for ${this.id}; trailing-edge update is already pending.`,
        );
      }

      return;
    }

    if (this.#deferredUpdateTimeout !== null) {
      clearTimeout(this.#deferredUpdateTimeout);
      this.#deferredUpdateTimeout = null;
    }

    const needsRefreshForStaleDependency = this.isStale() || this.registry.hasStaleDependency(this.id);

    if (!force && !this.#isDirty && !needsRefreshForStaleDependency) {
      // check whether the value is not dirty/does not need an update
      // => skip computation

      this.logger.debug(`Skipping update for ${this.id}, value is not dirty.`)

      return;
    }

    this.#lastComputationTimestamp = now;

    this.logger.debug(`Computing value for ${this.id}...`);

    this.registry.startRecordingDependencies(this.id);

    const start = performance.now();

    // actually compute the value
    const computedValue = this.compute();

    this.logger.trace(`Computation of value for ${this.id} took ${performance.now() - start}ms.`);

    this.registry.stopRecordingDependencies(this.id);

    this.#isDirty = false;

    this.logger.debug(`Computed value for ${this.id}...`);

    const currentMetadataSignature = this.getOutboundMetadataSignature();
    const metadataChanged =
      this.#lastOutboundMetadataSignature !== null &&
      currentMetadataSignature !== this.#lastOutboundMetadataSignature;
    this.#lastOutboundMetadataSignature = currentMetadataSignature;

    // Compare against `rawValue` so staleness transitions (value -> null -> value)
    // are always stored and propagated without recording spurious dependencies.
    if (computedValue !== this.rawValue) {
      // check whether the computed value is different from the current value

      // update the value of the sensor and notify registry once
      this.setValueInternal(computedValue, {notify: true, force});
    } else if (metadataChanged) {
      this.markLastUpdate(now);
      this.logger.debug(`Computed value of ${this.id} is unchanged, but outbound metadata changed; notifying registry.`);
      this.registry.updatedEntity(this, {force});
    } else {
      this.markLastUpdate(now);
      this.logger.debug(`Computed value of ${this.id} is unchanged.`);
    }
  }

  /**
   * Get the value of a computed sensor
   */
  override get value() {
    this.registry.recordDependency(this.id);

    this.update();

    return super.value;
  }

  /**
   * Set value of sensor
   *
   * Throws an error, because setting the value of a computed sensor makes no sense.
   *
   * @param value Value to set
   */
  override set value(value: null | VALUE_TYPE) {
    throw new Error(`Can not set value ${value} for computed sensor ${this.id}...`);
  }
}
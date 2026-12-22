import type {Logger} from 'pino';
import type {ValueType} from '../entity.js';
import type {Registry} from '../registry.js';
import {ComputedEntity, type ComputedEntityOptions, type ValueComputation} from './computed.js';

/**
 * Common base class for all reactive side-effect entities (`EffectEntity` and
 * `EdgeTrigger`) so `dependency-graph.ts` classifies them under the `'Trigger'`
 * role via `instanceof Trigger`.
 *
 * Inherits `Destroyable` teardown semantics from {@link ComputedEntity}.
 */
export class Trigger<VALUE_TYPE extends ValueType = boolean> extends ComputedEntity<VALUE_TYPE> {
  /**
   * Create a {@link Trigger} base entity passing `compute` directly to {@link ComputedEntity}.
   *
   * @param id - Unique entity identifier in {@link Registry}.
   * @param friendlyName - Human-readable friendly name.
   * @param registry - Registry managing dependency tracking and teardown.
   * @param compute - Computation callback evaluated on updates.
   * @param options - Computed entity options.
   * @param parentLogger - Parent Pino logger instance.
   */
  constructor(
    id: string,
    friendlyName: string,
    registry: Registry,
    compute: ValueComputation<VALUE_TYPE>,
    options: ComputedEntityOptions<VALUE_TYPE>,
    parentLogger: Logger,
  ) {
    super(id, friendlyName, registry, compute, options, parentLogger);
  }
}

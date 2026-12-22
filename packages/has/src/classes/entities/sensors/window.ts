import type {Logger} from 'pino';
import {Entity, type EntityArea} from '../../entity.js';
import type {Registry} from '../../registry.js';
import {booleanCoercion} from '../coercions/boolean.js';

/**
 * Generic Home Assistant window binary sensor (`device_class: window`,
 * boolean coercion, 6-day staleness threshold).
 *
 * Application-specific event tracking can live in subclasses overriding `onStateChange()`.
 */
export class WindowSensor extends Entity<boolean> {
  /**
   * Create a generic {@link WindowSensor}.
   *
   * @param id - Home Assistant binary sensor entity ID.
   * @param friendlyName - Human-readable friendly name.
   * @param registry - Registry managing dependency tracking.
   * @param parentLogger - Parent Pino logger instance.
   * @param area - Optional owning area metadata.
   */
  constructor(
    id: string,
    friendlyName: string,
    registry: Registry,
    parentLogger: Logger,
    area?: EntityArea,
  ) {
    super(
      id,
      friendlyName,
      registry,
      parentLogger,
      {
        area,
        deviceClass: 'window',
        coercion: booleanCoercion,
        stalenessThreshold: {days: 6},
      },
    );
  }
}

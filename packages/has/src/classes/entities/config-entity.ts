import type {Logger} from 'pino';
import {Entity, type EntityArea, type ValueType} from '../entity.js';
import type {Registry} from '../registry.js';

/**
 * Internal reactive entity representing a configuration value in the {@link Registry}.
 *
 * Config entities use `#config_*` identifiers so they are never pushed to Home Assistant,
 * never become stale, and automatically record dependencies whenever a {@link ComputedEntity}
 * reads `.value`. When a setting changes at runtime, {@link setConfigValue} propagates a
 * forced update through the dependency graph so only affected entities recompute immediately.
 */
export class ConfigEntity<VALUE_TYPE extends ValueType> extends Entity<VALUE_TYPE> {
  /**
   * Create a {@link ConfigEntity} initialized without firing downstream notifications.
   *
   * @param id - Internal entity identifier (typically `#config_<name>`).
   * @param name - Human-readable friendly name.
   * @param initialValue - Initial configuration value.
   * @param registry - Registry managing dependency tracking.
   * @param parentLogger - Parent Pino logger instance.
   * @param area - Optional owning area metadata.
   */
  constructor(
    id: string,
    name: string,
    initialValue: VALUE_TYPE,
    registry: Registry,
    parentLogger: Logger,
    area?: EntityArea,
  ) {
    super(
      id,
      name,
      registry,
      parentLogger,
      {
        area,
      },
    );

    // Store initial configuration value without firing downstream notifications before graph initialization.
    this.setValueInternal(initialValue, {notify: false});
  }

  /**
   * Configuration values remain valid indefinitely until explicitly changed.
   *
   * @returns Always `false`.
   */
  override isStale(): boolean {
    return false;
  }

  /**
   * Update the configuration value if it differs from the currently stored value.
   *
   * @param nextValue - New effective configuration value.
   * @returns `true` if the value changed and a forced downstream update was triggered; `false` otherwise.
   */
  setConfigValue(nextValue: VALUE_TYPE): boolean {
    if (nextValue === this.untrackedValue) {
      return false;
    }

    this.setValueInternal(nextValue, {
      notify: true,
      force: true,
    });

    return true;
  }
}

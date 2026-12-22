import type {Logger} from 'pino';
import {type BaseAttributeType, Entity, type EntityArea} from '../../entity.js';
import type {Registry} from '../../registry.js';

/**
 * Attributes exposed by a Home Assistant `climate.*` thermostat entity.
 */
export interface ThermostatAttributeType extends BaseAttributeType {
  /** Currently active preset mode (e.g. `'comfort'`, `'eco'`, `'away'`). */
  presetMode?: string;
  /** List of preset modes supported by the thermostat. */
  presetModes?: string[];
  /** Target setpoint temperature reported by the thermostat. */
  temperature?: number;
}

/**
 * Represents a Home Assistant `climate.*` thermostat entity scoped to an area.
 */
export class Thermostat extends Entity<string, ThermostatAttributeType> {
  /**
   * Create a {@link Thermostat} entity.
   *
   * @param id - Home Assistant climate entity ID (e.g. `climate.living_room`).
   * @param name - Human-readable friendly name.
   * @param registry - Registry managing dependency tracking.
   * @param parentLogger - Parent Pino logger instance.
   * @param area - Owning area metadata.
   * @param platform - Home Assistant integration platform identifier, or `null`.
   */
  constructor(
    id: string,
    name: string,
    registry: Registry,
    parentLogger: Logger,
    area: EntityArea,
    public platform: string | null,
  ) {
    super(
      id,
      name,
      registry,
      parentLogger,
      {
        area,
        deviceClass: 'thermostat',
        stalenessThreshold: {hours: 24},
      },
    );
  }
}
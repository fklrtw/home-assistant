import type {Logger} from 'pino';
import type {IntClosedRange} from 'type-fest';
import {type BaseAttributeType, Entity, type EntityOptions} from '../entity.js';
import type {Registry} from '../registry.js';
import {booleanCoercion} from './coercions/boolean.js';

/**
 * Unsigned 8-bit integer value in the range `0..255`.
 */
export type EightBit = IntClosedRange<0, 255>;

/**
 * RGB color tuple `[red, green, blue]` with each channel in `0..255`.
 */
export type RGBColor = [EightBit, EightBit, EightBit];

/**
 * Attributes exposed by a Home Assistant light entity.
 */
export interface LightAttributes extends BaseAttributeType {
  /**
   * Color modes supported by the light.
   */
  supportedColorModes: string[];

  /**
   * Currently active color mode.
   */
  colorMode: string;

  /**
   * Current brightness level (`0..255`).
   */
  brightness: EightBit;

  /**
   * Current hue/saturation color tuple.
   */
  hsColor: [EightBit, EightBit];

  /**
   * Current RGB color tuple.
   */
  rgbColor: RGBColor;

  // xyColor: [UnitFloat<X>, UnitFloat<Y>],
}

/**
 * Represents a Home Assistant `light.*` entity and provides helpers to control it.
 */
export class Light extends Entity<boolean, LightAttributes> {
  /**
   * Create a Light entity.
   *
   * @param id - Home Assistant entity ID (e.g. `light.living_room_notification`).
   * @param name - Human-readable friendly name.
   * @param registry - Registry used for state and dependency tracking.
   * @param parentLogger - Parent Pino logger instance.
   * @param options - Optional entity configuration; defaults `coercion` to {@link booleanCoercion}.
   */
  constructor(
    id: string,
    name: string,
    registry: Registry,
    parentLogger: Logger,
    options: EntityOptions<boolean, LightAttributes> = {}
  ) {
    super(
      id,
      name,
      registry,
      parentLogger,
      {
        coercion: booleanCoercion,
        ...options,
      },
    );
  }

  /**
   * Apply the current local entity state and attributes to Home Assistant.
   *
   * @param transition - Optional transition duration in seconds.
   */
  async apply(transition: number = 0) {
    if (this.state.attributes.brightness === 0 || !this.value) {
      await this.turnOff();
      return;
    }

    const attributes = this.state.attributes;

    await this.registry.api.callService('light', 'turn_on', {
      brightness: attributes.brightness,
      rgb_color: attributes.rgbColor,
      transition,
    }, {
      entity_id: this.id,
    });
  }

  /**
   * Set the local brightness attribute (`0..255`) without immediately calling Home Assistant.
   *
   * @param brightness - Target brightness level.
   */
  setBrightness(brightness: EightBit) {
    this.state.attributes.brightness = brightness;
  }

  /**
   * Set the local RGB color attribute without immediately calling Home Assistant.
   *
   * @param rgbColor - Target RGB color tuple.
   */
  setRGBColor(rgbColor: RGBColor) {
    this.state.attributes.rgbColor = rgbColor;
  }

  /**
   * Turn the light off in Home Assistant.
   */
  async turnOff() {
    await this.registry.api.callService('light', 'turn_off', void 0, {
      entity_id: this.id,
    });
  }

  /**
   * Turn the light on in Home Assistant using its current local brightness and RGB color attributes.
   *
   * @param transition - Optional transition duration in seconds.
   */
  async turnOn(transition: number = 0) {
    const attributes = this.state.attributes;

    await this.registry.api.callService('light', 'turn_on', {
      brightness: attributes.brightness,
      rgb_color: attributes.rgbColor,
      transition,
    }, {
      entity_id: this.id,
    });
  }
}

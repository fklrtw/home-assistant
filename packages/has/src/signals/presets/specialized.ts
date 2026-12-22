import type {DateTime} from 'luxon';
import {type EightBit, Light, type RGBColor} from '../../classes/entities/light.js';
import {Schedule} from '../../classes/entities/schedule.js';
import {Thermostat} from '../../classes/entities/sensors/thermostat.js';
import {type WeatherCondition, WeatherSensor} from '../../classes/entities/sensors/weather.js';
import {WindowSensor} from '../../classes/entities/sensors/window.js';
import {TimeSensor} from '../../classes/entities/time.js';
import type {HassScheduleDefinition} from '../../hass-types.js';
import {currentEntityContext} from '../context.js';
import {createFacade, type Signal} from '../facade.js';
import type {SensorPresetOptions} from './sensors.js';

/**
 * Create a generic {@link Signal} facade wrapping a {@link WindowSensor} in the active context.
 *
 * @param entityId - Home Assistant window binary sensor entity ID.
 * @param options - Friendly name options.
 * @returns Frozen read-only boolean {@link Signal} facade.
 */
export function windowSensor(entityId: string, options: SensorPresetOptions): Signal<boolean, WindowSensor> {
  const {registry, logger, area} = currentEntityContext();
  const entity = new WindowSensor(entityId, options.friendlyName, registry, logger, area);

  return createFacade(entity);
}

/**
 * Typed signal facade wrapping a {@link WeatherSensor}.
 */
export type WeatherSignal = Signal<keyof typeof WeatherCondition, WeatherSensor> & {
  /** Return `true` when the current weather condition is classified as bad (e.g. rain/snow). */
  isBad(): boolean;
  /** Return `true` when the current weather condition is classified as favorable. */
  isGood(): boolean;
  /** Return `true` when the current weather condition is classified as severe. */
  isVeryBad(): boolean;
};

/**
 * Create a typed {@link WeatherSignal} facade wrapping a {@link WeatherSensor} in the active context.
 *
 * @param entityId - Home Assistant weather entity ID.
 * @param options - Friendly name options.
 * @returns Frozen {@link WeatherSignal} facade.
 */
export function weatherSensor(entityId: string, options: SensorPresetOptions): WeatherSignal {
  const {registry, logger} = currentEntityContext();
  const entity = new WeatherSensor(entityId, options.friendlyName, registry, logger);

  return createFacade(entity, {
    isBad(): boolean {
      return entity.isBad();
    },
    isGood(): boolean {
      return entity.isGood();
    },
    isVeryBad(): boolean {
      return entity.isVeryBad();
    },
  });
}

/**
 * Typed signal facade wrapping a {@link Thermostat}.
 */
export type ThermostatSignal = Signal<string, Thermostat> & {
  /** Home Assistant integration platform owning this thermostat (e.g. `'versatile_thermostat'`). */
  readonly platform: string | null;
};

/**
 * Create a typed {@link ThermostatSignal} facade wrapping a {@link Thermostat} in the active context.
 *
 * Requires `area` to be set on the active {@link EntityContext}.
 *
 * @param entityId - Home Assistant climate entity ID.
 * @param options - Friendly name and integration platform.
 * @returns Frozen {@link ThermostatSignal} facade.
 * @throws Error if called without an `area` in {@link EntityContext}.
 */
export function thermostat(
  entityId: string,
  options: SensorPresetOptions & {platform: string | null},
): ThermostatSignal {
  const {registry, logger, area} = currentEntityContext();

  if (typeof area === 'undefined') {
    throw new Error(`thermostat("${entityId}") requires an area in runInEntityContext().`);
  }

  const entity = new Thermostat(entityId, options.friendlyName, registry, logger, area, options.platform);

  return createFacade(entity, {
    get platform(): string | null {
      return entity.platform;
    },
  });
}

/**
 * Typed signal facade wrapping a {@link Light}.
 */
export type LightSignal = Signal<boolean, Light> & {
  /** Set local brightness (`0..255`) before calling {@link turnOn}. */
  setBrightness(brightness: EightBit): void;
  /** Set local RGB color tuple before calling {@link turnOn}. */
  setRGBColor(rgbColor: RGBColor): void;
  /** Turn the light off in Home Assistant. */
  turnOff(): Promise<void>;
  /** Turn the light on in Home Assistant using its current local attributes. */
  turnOn(transition?: number): Promise<void>;
};

/**
 * Create a typed {@link LightSignal} facade wrapping a {@link Light} in the active context.
 *
 * @param entityId - Home Assistant light entity ID.
 * @param options - Friendly name options.
 * @returns Frozen {@link LightSignal} facade.
 */
export function light(entityId: string, options: SensorPresetOptions): LightSignal {
  const {registry, logger, area} = currentEntityContext();
  const entity = new Light(
    entityId,
    options.friendlyName,
    registry,
    logger,
    typeof area !== 'undefined' ? {area} : {},
  );

  return createFacade(entity, {
    setBrightness(brightness: EightBit): void {
      entity.setBrightness(brightness);
    },
    setRGBColor(rgbColor: RGBColor): void {
      entity.setRGBColor(rgbColor);
    },
    turnOff(): Promise<void> {
      return entity.turnOff();
    },
    turnOn(transition?: number): Promise<void> {
      return entity.turnOn(transition);
    },
  });
}

/**
 * Typed signal facade wrapping a {@link Schedule}.
 */
export type ScheduleSignal = Signal<boolean, Schedule> & {
  /** Return the next scheduled active start event timestamp, or `null` if none exists. */
  getNextActiveEvent(): DateTime | null;
  /** Return active `[startMs, endMs]` intervals overlapping `[startDateTime, endDateTime]`. */
  getActiveIntervalsBetween(startDateTime: DateTime, endDateTime: DateTime): [number, number][];
  /** Replace the schedule's weekly definition fetched from Home Assistant. */
  setDefinition(definition: HassScheduleDefinition): void;
  /** Return the timestamp of the entity's last update. */
  getLastUpdateTimestamp(): DateTime;
};

/**
 * Create a typed {@link ScheduleSignal} facade wrapping a {@link Schedule} in the active context.
 *
 * @param entityId - Home Assistant schedule entity ID.
 * @param options - Friendly name options.
 * @returns Frozen {@link ScheduleSignal} facade.
 */
export function schedule(entityId: string, options: SensorPresetOptions): ScheduleSignal {
  const {registry, logger, area} = currentEntityContext();
  const entity = new Schedule(entityId, options.friendlyName, registry, logger, area);

  return createFacade(entity, {
    getNextActiveEvent(): DateTime | null {
      return entity.getNextActiveEvent();
    },
    getActiveIntervalsBetween(startDateTime: DateTime, endDateTime: DateTime): [number, number][] {
      return entity.getActiveIntervalsBetween(startDateTime, endDateTime);
    },
    setDefinition(definition: HassScheduleDefinition): void {
      entity.setDefinition(definition);
    },
    getLastUpdateTimestamp(): DateTime {
      return entity.getLastUpdateTimestamp();
    },
  });
}

/**
 * Typed signal facade wrapping the singleton {@link TimeSensor} (`#time`).
 */
export type TimeSignal = Signal<DateTime, TimeSensor> & {
  /** Stop the periodic 30-second tick interval. */
  destroy(): void;
  /** Return the current epoch millisecond timestamp. */
  valueOf(): number;
};

/**
 * Create a typed {@link TimeSignal} facade wrapping a {@link TimeSensor} in the active context.
 *
 * @returns Frozen {@link TimeSignal} facade.
 */
export function timeSensor(): TimeSignal {
  const {registry, logger} = currentEntityContext();
  const entity = new TimeSensor(registry, logger);

  return createFacade(entity, {
    destroy(): void {
      entity.destroy();
    },
    valueOf(): number {
      return entity.valueOf();
    },
  });
}

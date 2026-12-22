import type {DateTime} from 'luxon';
import {dateTimeCoercion} from '../../classes/entities/coercions/date-time.js';
import {numberCoercion} from '../../classes/entities/coercions/number.js';
import type {ValueType} from '../../classes/entity.js';
import type {Signal} from '../facade.js';
import {haEntity} from '../factories.js';

/**
 * Identity options required for Home Assistant-backed sensor presets.
 */
export interface SensorPresetOptions {
  /**
   * Human-readable friendly name for Home Assistant and the dependency graph UI.
   */
  friendlyName: string;
}

/**
 * Create a Home Assistant-backed temperature sensor (`°C`, coerced to 1 decimal, 12-hour staleness).
 *
 * @param entityId - Home Assistant sensor entity ID.
 * @param options - Friendly name options.
 * @returns Read-only numeric {@link Signal} facade.
 */
export function temperatureSensor(entityId: string, options: SensorPresetOptions): Signal<number> {
  return haEntity<number>(entityId, {
    friendlyName: options.friendlyName,
    deviceClass: 'temperature',
    unitOfMeasurement: '°C',
    coercion: numberCoercion(1),
    stalenessThreshold: {hours: 12},
  });
}

/**
 * Create a Home Assistant-backed relative humidity sensor (`%`, coerced to 1 decimal, 12-hour staleness).
 *
 * @param entityId - Home Assistant sensor entity ID.
 * @param options - Friendly name options.
 * @returns Read-only numeric {@link Signal} facade.
 */
export function relativeHumiditySensor(entityId: string, options: SensorPresetOptions): Signal<number> {
  return haEntity<number>(entityId, {
    friendlyName: options.friendlyName,
    deviceClass: 'humidity',
    unitOfMeasurement: '%',
    coercion: numberCoercion(1),
    stalenessThreshold: {hours: 12},
  });
}

/**
 * Create a Home Assistant-backed carbon dioxide sensor (`ppm`, integer coercion, 12-hour staleness).
 *
 * @param entityId - Home Assistant sensor entity ID.
 * @param options - Friendly name options.
 * @returns Read-only numeric {@link Signal} facade.
 */
export function carbonDioxideSensor(entityId: string, options: SensorPresetOptions): Signal<number> {
  return haEntity<number>(entityId, {
    friendlyName: options.friendlyName,
    deviceClass: 'carbon_dioxide',
    unitOfMeasurement: 'ppm',
    coercion: numberCoercion(),
    stalenessThreshold: {hours: 12},
  });
}

/**
 * Create a Home Assistant-backed air quality index sensor (`aqi`, integer coercion, 12-hour staleness).
 *
 * @param entityId - Home Assistant sensor entity ID.
 * @param options - Friendly name options.
 * @returns Read-only numeric {@link Signal} facade.
 */
export function airQualityIndexSensor(entityId: string, options: SensorPresetOptions): Signal<number> {
  return haEntity<number>(entityId, {
    friendlyName: options.friendlyName,
    deviceClass: 'aqi',
    coercion: numberCoercion(),
    stalenessThreshold: {hours: 12},
  });
}

/**
 * Create a Home Assistant-backed next alarm sensor (`DateTime`, 36-hour staleness).
 *
 * @param entityId - Home Assistant sensor entity ID.
 * @param options - Friendly name options.
 * @returns Read-only `DateTime` {@link Signal} facade.
 */
export function nextAlarmSensor(entityId: string, options: SensorPresetOptions): Signal<DateTime> {
  return haEntity<DateTime>(entityId, {
    friendlyName: options.friendlyName,
    coercion: dateTimeCoercion,
    stalenessThreshold: {hours: 36},
  });
}

/**
 * Create a Home Assistant-backed preheat offset helper sensor (`input_number`, no wall-clock expiration).
 *
 * @param entityId - Home Assistant `input_number` entity ID.
 * @param options - Friendly name options.
 * @returns Read-only numeric {@link Signal} facade.
 */
export function preheatOffsetSensor(entityId: string, options: SensorPresetOptions): Signal<number> {
  return haEntity<number>(entityId, {
    friendlyName: options.friendlyName,
    coercion: numberCoercion(0),
    stalenessThreshold: null,
  });
}

/**
 * Create a plain Home Assistant-backed entity reference for voice announcement targets.
 *
 * @param entityId - Home Assistant `media_player` entity ID.
 * @param options - Friendly name options.
 * @returns Read-only {@link Signal} facade.
 */
export function announcementTargetEntity(entityId: string, options: SensorPresetOptions): Signal<ValueType> {
  return haEntity<ValueType>(entityId, {
    friendlyName: options.friendlyName,
  });
}

import type {Logger} from 'pino';
import {Entity} from '../../entity.js';
import type {Registry} from '../../registry.js';

/**
 * Map of standard Home Assistant `weather.*` condition identifiers to human-readable labels.
 */
export const WeatherCondition = {
  'clear-night': 'Clear night',
  cloudy: 'Many clouds',
  exceptional: 'Exceptional',
  fog: 'Fog',
  hail: 'Hail',
  lightning: 'Lightning or thunderstorms',
  'lightning-rainy': 'Lightning or thunderstorms, and rain',
  partlycloudy: 'A few clouds',
  pouring: 'Pouring rain',
  rainy: 'Rain',
  snowy: 'Snow',
  'snowy-rainy': 'Snow and rain',
  sunny: 'Sunshine',
  windy: 'Wind',
  'windy-variant': 'Wind and clouds',
}

/**
 * Represents a Home Assistant `weather.*` entity with convenience helpers classifying
 * the current condition as good, bad, or very bad (e.g. for outdoor ventilation gating).
 */
export class WeatherSensor extends Entity<keyof typeof WeatherCondition> {
  #badWeatherConditions: (keyof typeof WeatherCondition)[] = [
    'rainy',
    'snowy',
  ];

  #goodWeatherConditions: (keyof typeof WeatherCondition)[] = [
    'clear-night',
    'partlycloudy',
    'sunny',
  ]

  #veryBadWeatherConditions: (keyof typeof WeatherCondition)[] = [
    'exceptional',
    'lightning',
    'hail',
    'lightning-rainy',
    'pouring',
    'snowy-rainy',
  ];

  /**
   * Create a {@link WeatherSensor} entity.
   *
   * @param id - Home Assistant weather entity ID (e.g. `weather.home`).
   * @param name - Human-readable friendly name.
   * @param registry - Registry managing dependency tracking.
   * @param parentLogger - Parent Pino logger instance.
   */
  constructor(
    id: string,
    name: string,
    registry: Registry,
    parentLogger: Logger,
  ) {
    super(
      id,
      name,
      registry,
      parentLogger,
      {
        stalenessThreshold: {hours: 12},
      },
    );
  }

  /**
   * Return `true` when the current condition is rainy or snowy.
   */
  isBad() {
    return this.value !== null && this.#badWeatherConditions.includes(this.value);
  }

  /**
   * Return `true` when the current condition is clear night, partly cloudy, or sunny.
   */
  isGood() {
    return this.value !== null && this.#goodWeatherConditions.includes(this.value);
  }

  /**
   * Return `true` when the current condition is severe (hail, lightning, pouring rain,
   * snowy-rainy, or exceptional).
   */
  isVeryBad() {
    return this.value !== null && this.#veryBadWeatherConditions.includes(this.value);
  }
}
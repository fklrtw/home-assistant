import {
  computed,
  type ComputedEntity,
  type ConfigSignal,
  createFacade,
  currentEntityContext,
  type EntityIdentityOptions,
  presetIdentity,
  type ScheduleSignal,
  type Signal,
  type ThermostatSignal,
  type TimeSignal,
  type WeatherSignal,
} from '@fklrtw/has';
import {DateTime} from 'luxon';
import type {IndoorClimateArea} from '../../features/indoor-climate.js';
import {VentilationNecessitySensor} from '../../classes/entities/computed/ventilation-necessity.js';
import {VentilationNecessityDueToTimeSinceLastVentilation} from '../../classes/entities/computed/ventilation-necessity/time-since-last-ventilation.js';
import type {AggregatedVentilationEvent} from '../../classes/ventilation/aggregated-ventilation-event.js';
import {clamp, normalize, round} from '../../util.js';

/**
 * Compute ventilation necessity contribution from a room's ventilation recommendation schedule.
 *
 * @param inputs - Explicit ventilation schedule and home time signals.
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function scheduledVentilation(
  inputs: {ventilationSchedule: ScheduleSignal; timeSensor: TimeSignal},
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    if (inputs.ventilationSchedule()) {
      const turnOnTimestamp = inputs.ventilationSchedule.getLastUpdateTimestamp();
      const turnOffTimestamp = DateTime.fromISO(inputs.ventilationSchedule.state.attributes.nextEvent);

      return 1 - normalize(turnOnTimestamp.valueOf(), inputs.timeSensor.valueOf(), turnOffTimestamp.valueOf());
    }

    const timestamp = inputs.ventilationSchedule.getNextActiveEvent();

    if (timestamp === null) {
      return null;
    }

    const timeLeftInMilliseconds = timestamp.valueOf() - inputs.timeSensor.valueOf();

    if (timeLeftInMilliseconds === 0) {
      return 1;
    }

    if (timeLeftInMilliseconds < 0) {
      return 0;
    }

    const halflifeWindowInMilliseconds = 5 * 60 * 1000;

    // Window of 5 minutes where necessity rises from 0.5 to 1.
    return clamp(0, halflifeWindowInMilliseconds / timeLeftInMilliseconds, 1);
  }, {
    ...presetIdentity('scheduled_ventilation', options),
    stateClass: 'measurement',
    icon: 'mdi:calendar-clock',
  });
}

/**
 * Compute ventilation necessity contribution in `[0, 1]` from indoor CO2 concentration.
 *
 * @param inputs - Explicit CO2 sensor (optional) and threshold config signals.
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function ventilationNecessityDueToCarbonDioxide(
  inputs: {
    carbonDioxide: Signal<number> | null;
    problemThreshold: ConfigSignal<number>;
    criticalThreshold: ConfigSignal<number>;
  },
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    const carbonDioxideValue = inputs.carbonDioxide !== null ? inputs.carbonDioxide() : null;

    if (carbonDioxideValue === null) {
      return null;
    }

    const problemThresholdValue = inputs.problemThreshold();
    const criticalThresholdValue = inputs.criticalThreshold();

    if (carbonDioxideValue < problemThresholdValue) {
      return 0;
    }

    return round(normalize(
      problemThresholdValue,
      carbonDioxideValue,
      criticalThresholdValue,
    ), 3);
  }, {
    ...presetIdentity('ventilation_necessity_due_to_carbon_dioxide', options),
    stateClass: 'measurement',
    icon: 'mdi:molecule-co2',
  });
}

/**
 * Compute ventilation necessity contribution in `[0, 1]` from indoor relative humidity.
 *
 * @param inputs - Explicit relative humidity sensor (optional) and threshold config signals.
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function ventilationNecessityDueToRelativeHumidity(
  inputs: {
    relativeHumidity: Signal<number> | null;
    problemThreshold: ConfigSignal<number>;
    criticalThreshold: ConfigSignal<number>;
  },
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    const relativeHumidityValue = inputs.relativeHumidity !== null ? inputs.relativeHumidity() : null;

    if (relativeHumidityValue === null) {
      return null;
    }

    const problemThresholdValue = inputs.problemThreshold();
    const criticalThresholdValue = inputs.criticalThreshold();

    if (relativeHumidityValue < problemThresholdValue) {
      return 0;
    }

    return round(normalize(
      problemThresholdValue,
      relativeHumidityValue,
      criticalThresholdValue,
    ), 3);
  }, {
    ...presetIdentity('ventilation_necessity_due_to_relative_humidity', options),
    stateClass: 'measurement',
    icon: 'mdi:water-percent',
  });
}

/**
 * Compute ventilation necessity contribution in `[0, 1]` when outdoor air can help
 * move indoor temperature toward the room's target temperature.
 *
 * @param inputs - Explicit indoor/target/outdoor temperature signals and room thermostats.
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function ventilationNecessityDueToTargetTemperature(
  inputs: {
    indoorTemperature: Signal<number> | null;
    targetTemperature: Signal<number>;
    outdoorTemperature: Signal<number>;
    thermostats: readonly ThermostatSignal[];
  },
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    const indoorTemperatureValue = inputs.indoorTemperature !== null ? inputs.indoorTemperature() : null;
    const targetTemperatureValue = inputs.targetTemperature();
    const outdoorTemperatureValue = inputs.outdoorTemperature();

    if (
      indoorTemperatureValue === null ||
      targetTemperatureValue === null ||
      outdoorTemperatureValue === null
    ) {
      return 0;
    }

    const coolDownPossible = indoorTemperatureValue > targetTemperatureValue &&
      outdoorTemperatureValue < indoorTemperatureValue &&
      !inputs.thermostats.some((thermostatSignal) => thermostatSignal() === 'heat');

    const warmUpPossible = indoorTemperatureValue < targetTemperatureValue &&
      outdoorTemperatureValue > indoorTemperatureValue;

    if (!coolDownPossible && !warmUpPossible) {
      return 0;
    }

    return round(
      Math.pow(normalize(0, Math.abs(indoorTemperatureValue - targetTemperatureValue), 10), 2),
      3,
    );
  }, {
    ...presetIdentity('ventilation_necessity_due_to_target_temperature', options),
    stateClass: 'measurement',
    icon: 'mdi:thermometer-lines',
  });
}

/**
 * Compute ventilation inhibition in `[-1, 0]` when outdoor absolute humidity is
 * higher than or equal to indoor absolute humidity.
 *
 * @param inputs - Explicit indoor (optional) and outdoor absolute humidity signals.
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function ventilationNecessityDueToAbsoluteHumidity(
  inputs: {
    indoorAbsoluteHumidity: Signal<number> | null;
    outdoorAbsoluteHumidity: Signal<number>;
  },
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    const outdoorAbsoluteHumidityValue = inputs.outdoorAbsoluteHumidity();
    const indoorAbsoluteHumidityValue = inputs.indoorAbsoluteHumidity !== null
      ? inputs.indoorAbsoluteHumidity()
      : null;

    if (
      outdoorAbsoluteHumidityValue === null ||
      indoorAbsoluteHumidityValue === null ||
      outdoorAbsoluteHumidityValue < indoorAbsoluteHumidityValue
    ) {
      return 0;
    }

    // Calculate humidity quotient: indoor absolute humidity over outdoor absolute humidity.
    const humidityQuotient = indoorAbsoluteHumidityValue / outdoorAbsoluteHumidityValue;
    const penalty = clamp(0, 1 - humidityQuotient, 1);

    return penalty * -1;
  }, {
    ...presetIdentity('ventilation_necessity_due_to_absolute_humidity', options),
    stateClass: 'measurement',
    icon: 'mdi:water-sync',
  });
}

/**
 * Compute ventilation inhibition in `[-1, 0]` based on how long windows have
 * already been open compared to the temperature-dependent recommended duration.
 *
 * Preserves the short-circuit check (`!inputs.isVentilating()`) before reading
 * `targetTemperature` and `outdoorTemperature` so the dependency graph matches
 * the baseline snapshot exactly.
 *
 * @param inputs - Explicit ventilation state, history, temperature, and time inputs.
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function ventilationNecessityDueToVentilationTime(
  inputs: {
    isVentilating: () => boolean;
    getLastAggregatedVentilationEvent: () => AggregatedVentilationEvent | null;
    targetTemperature: Signal<number>;
    outdoorTemperature: Signal<number>;
    timeSensor: TimeSignal;
  },
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    if (!inputs.isVentilating()) {
      return 0;
    }

    const targetTemperatureValue = inputs.targetTemperature();
    const outdoorTemperatureValue = inputs.outdoorTemperature();

    if (targetTemperatureValue === null || outdoorTemperatureValue === null) {
      return 0;
    }

    const lastAggregatedVentilationEvent = inputs.getLastAggregatedVentilationEvent();

    if (
      typeof lastAggregatedVentilationEvent === 'undefined' ||
      lastAggregatedVentilationEvent === null ||
      !lastAggregatedVentilationEvent.value
    ) {
      return 0;
    }

    const temperatureDifference = Math.abs(targetTemperatureValue - outdoorTemperatureValue);
    const clampedTemperatureDifference = clamp(0, temperatureDifference, 5);
    const ventilationTimeInSeconds = (
      inputs.timeSensor.valueOf() - lastAggregatedVentilationEvent.timestamp.valueOf()
    ) / 1000;
    const recommendedVentilationTimeInSeconds = -5 * clampedTemperatureDifference + 30 * 60;
    const ventilationTimeSummand = Math.min(ventilationTimeInSeconds, recommendedVentilationTimeInSeconds)
      / recommendedVentilationTimeInSeconds;

    return round(ventilationTimeSummand * -1, 3);
  }, {
    ...presetIdentity('ventilation_necessity_due_to_ventilation_time', options),
    stateClass: 'measurement',
    icon: 'mdi:timer-outline',
  });
}

/**
 * Compute ventilation inhibition in `[-1, 0]` from outdoor air quality index.
 *
 * @param inputs - Explicit outdoor AQI signal (optional).
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function ventilationNecessityDueToBadOutdoorAir(
  inputs: {outdoorAirQuality: Signal<number> | null},
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    const outdoorAirQualityValue = inputs.outdoorAirQuality !== null ? inputs.outdoorAirQuality() : null;

    if (outdoorAirQualityValue === null) {
      return 0;
    }

    return clamp(-1, -1 * Math.pow((outdoorAirQualityValue - 1) / 4, 2), 0);
  }, {
    ...presetIdentity('ventilation_necessity_due_to_bad_outdoor_air', options),
    stateClass: 'measurement',
    icon: 'mdi:air-filter',
  });
}

/**
 * Compute ventilation inhibition (`0`, `-0.5`, or `-1`) from outdoor weather
 * conditions and the room's `unaffectedByBadWeather` flag.
 *
 * @param inputs - Explicit weather signal (optional) and room weather-immunity config signal.
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function ventilationNecessityDueToBadWeather(
  inputs: {
    weather: WeatherSignal | null;
    unaffectedByBadWeather: ConfigSignal<boolean>;
  },
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    if (
      inputs.weather === null ||
      inputs.weather() === null ||
      inputs.unaffectedByBadWeather() === true
    ) {
      return 0;
    }

    if (inputs.weather.isVeryBad()) {
      return -1;
    }

    if (inputs.weather.isBad()) {
      return -0.5;
    }

    return 0;
  }, {
    ...presetIdentity('ventilation_necessity_due_to_bad_weather', options),
    stateClass: 'measurement',
    icon: 'mdi:weather-lightning-rainy',
  });
}

/**
 * Create a typed {@link Signal} facade wrapping {@link VentilationNecessityDueToTimeSinceLastVentilation}
 * in the active {@link EntityContext}.
 *
 * @param area - Owning HAIC {@link Area}.
 * @returns Frozen {@link Signal} facade.
 */
export function timeSinceLastVentilation(area: IndoorClimateArea): Signal<number, VentilationNecessityDueToTimeSinceLastVentilation> {
  const {registry, logger} = currentEntityContext();
  const entity = new VentilationNecessityDueToTimeSinceLastVentilation(registry, logger, area);

  return createFacade(entity);
}

/**
 * Typed signal facade wrapping the aggregating {@link VentilationNecessitySensor}.
 */
export type VentilationNecessitySignal = Signal<number, VentilationNecessitySensor> & {
  /** Sub-sensor signals aggregated into the net ventilation necessity value. */
  readonly sensors: Signal<number>[];
  /** Bad-weather inhibitor signal evaluated up front during open-window severe weather. */
  readonly badWeatherSensor: Signal<number>;
  /** Optional area ventilation recommendation schedule signal. */
  readonly ventilationSchedule: ScheduleSignal | null;
};

/**
 * Create a typed {@link VentilationNecessitySignal} facade wrapping {@link VentilationNecessitySensor}
 * in the active {@link EntityContext}.
 *
 * @param area - Owning HAIC {@link Area}.
 * @returns Frozen {@link VentilationNecessitySignal} facade.
 */
export function ventilationNecessity(area: IndoorClimateArea): VentilationNecessitySignal {
  const {registry, logger} = currentEntityContext();
  const entity = new VentilationNecessitySensor(registry, logger, area);

  return createFacade(entity, {
    get sensors(): Signal<number>[] {
      return entity.sensors;
    },
    get badWeatherSensor(): Signal<number> {
      return entity.badWeatherSensor;
    },
    get ventilationSchedule(): ScheduleSignal | null {
      return entity.ventilationSchedule;
    },
  });
}

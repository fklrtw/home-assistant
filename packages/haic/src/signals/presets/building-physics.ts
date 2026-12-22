import {
  computed,
  type ComputedEntity,
  type ConfigSignal,
  type EntityIdentityOptions,
  presetIdentity,
  type Signal,
  type ThermostatSignal,
} from '@fklrtw/has';
import {calculateHumidityMeasures, clamp, round} from '../../util.js';

/**
 * Compute absolute humidity (`g/m³`, 2 decimals) from temperature and relative humidity.
 *
 * @param inputs - Explicit upstream temperature and relative humidity signals.
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function absoluteHumidity(
  inputs: {relativeHumidity: Signal<number>; temperature: Signal<number>},
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    const relativeHumidityValue = inputs.relativeHumidity();
    const temperatureValue = inputs.temperature();

    if (relativeHumidityValue === null || temperatureValue === null) {
      return null;
    }

    const {absoluteHumidity: computedAbsoluteHumidity} = calculateHumidityMeasures(
      temperatureValue,
      relativeHumidityValue,
    );

    return round(computedAbsoluteHumidity, 2);
  }, {
    ...presetIdentity('absolute_humidity', options),
    deviceClass: 'absolute_humidity',
    unitOfMeasurement: 'g/m³',
    stateClass: 'measurement',
    icon: 'mdi:water',
  });
}

/**
 * Compute dew point temperature (`°C`, 1 decimal) from temperature and relative humidity.
 *
 * @param inputs - Explicit upstream temperature and relative humidity signals.
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function dewPointTemperature(
  inputs: {relativeHumidity: Signal<number>; temperature: Signal<number>},
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    const relativeHumidityValue = inputs.relativeHumidity();
    const temperatureValue = inputs.temperature();

    if (relativeHumidityValue === null || temperatureValue === null) {
      return null;
    }

    const {dewPointTemperature: computedDewPointTemperature} = calculateHumidityMeasures(
      temperatureValue,
      relativeHumidityValue,
    );

    return round(computedDewPointTemperature, 1);
  }, {
    ...presetIdentity('dew_point_temperature', options),
    deviceClass: 'temperature',
    unitOfMeasurement: '°C',
    stateClass: 'measurement',
    icon: 'mdi:thermometer-water',
  });
}

/**
 * Compute the inner surface temperature of outer walls (`°C`, 1 decimal) using
 * steady-state thermal resistance (`R_si`) and transmittance (`U`).
 *
 * @param inputs - Explicit indoor/outdoor temperature and thermal config signals.
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function wallSurfaceTemperature(
  inputs: {
    indoorTemperature: Signal<number>;
    outdoorTemperature: Signal<number>;
    thermalResistance: ConfigSignal<number>;
    thermalTransmittance: ConfigSignal<number>;
  },
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    const indoorTemperatureValue = inputs.indoorTemperature();
    const outdoorTemperatureValue = inputs.outdoorTemperature();

    if (indoorTemperatureValue === null || outdoorTemperatureValue === null) {
      return null;
    }

    const thermalTransmittanceValue = inputs.thermalTransmittance();
    const thermalResistanceValue = inputs.thermalResistance();

    return round(
      indoorTemperatureValue
      - thermalResistanceValue
      * thermalTransmittanceValue
      * (indoorTemperatureValue - outdoorTemperatureValue),
      1,
    );
  }, {
    ...presetIdentity('outer_walls_inner_surface_temperature', options),
    deviceClass: 'temperature',
    unitOfMeasurement: '°C',
    stateClass: 'measurement',
    icon: 'mdi:home-thermometer-outline',
  });
}

/**
 * Compute normalized mold risk in `[0, 1]` (3 decimals) from the margin between
 * outer-wall inner surface temperature and indoor dew point temperature.
 *
 * @param inputs - Explicit dew point and wall surface temperature signals.
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function moldRisk(
  inputs: {dewPointTemperature: Signal<number>; wallSurfaceTemperature: Signal<number>},
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    const wallSurfaceTemperatureValue = inputs.wallSurfaceTemperature();
    const dewPointTemperatureValue = inputs.dewPointTemperature();

    if (wallSurfaceTemperatureValue === null || dewPointTemperatureValue === null) {
      return null;
    }

    const temperatureDifference = wallSurfaceTemperatureValue - dewPointTemperatureValue;

    if (temperatureDifference <= 0) {
      return 1;
    }

    return round(clamp(0, 1 / temperatureDifference, 1), 3);
  }, {
    ...presetIdentity('mold_risk', options),
    stateClass: 'measurement',
    icon: (riskValue) => {
      if (riskValue === null) {
        return 'mdi:mushroom-outline';
      }
      if (riskValue >= 0.5) {
        return 'mdi:alert-octagon';
      }
      if (riskValue > 0) {
        return 'mdi:mushroom-outline';
      }
      return 'mdi:shield-check-outline';
    },
  });
}

/**
 * Compute the active target indoor temperature (`°C`) for an area from its heating
 * thermostats or its reactive `indoorTargetTemperatureConfig` fallback.
 *
 * @param inputs - Explicit thermostat signals and target temperature config signal.
 * @param options - Optional identity overrides (defaults derived from ambient area).
 * @returns Read-only computed {@link Signal} facade.
 */
export function targetTemperature(
  inputs: {
    thermostats: readonly ThermostatSignal[];
    indoorTargetTemperatureConfig: ConfigSignal<number>;
  },
  options: Partial<EntityIdentityOptions> = {},
): Signal<number, ComputedEntity<number>> {
  return computed(() => {
    const fallbackTargetTemperature = inputs.indoorTargetTemperatureConfig();
    const relevantThermostats = inputs.thermostats.filter((thermostatSignal) => thermostatSignal() === 'heat');

    if (relevantThermostats.length === 0) {
      return fallbackTargetTemperature;
    }

    return relevantThermostats.reduce(
      (temperatureSum, thermostatSignal) =>
        temperatureSum + (thermostatSignal.state?.attributes?.temperature ?? fallbackTargetTemperature),
      0,
    ) / inputs.thermostats.length;
  }, {
    ...presetIdentity('target_temperature', options),
    deviceClass: 'temperature',
    unitOfMeasurement: '°C',
    stateClass: 'measurement',
    icon: 'mdi:thermometer-auto',
  });
}

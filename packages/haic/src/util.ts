import type {HassDevice} from '@fklrtw/has';

export {
  camelCaseToSnakeCase,
  clamp,
  equalOrGreaterThan,
  equalOrLowerThan,
  normalize,
  round,
  sleep,
  snakeCaseToCamelCase,
  snakify,
} from '@fklrtw/has';

/**
 * Calculates both the dew point temperature and absolute humidity using the Magnus-Tetens formula
 *
 * @param temperature Temperature in degrees Celsius (°C)
 * @param relativeHumidity Relative humidity in percent (%)
 */
export function calculateHumidityMeasures(
  temperature: number,
  relativeHumidity: number
): {
  dewPointTemperature: number;
  absoluteHumidity: number;
} {
  const a = 17.625;
  const b = 243.04;

  // 1. Calculate dew point
  const alpha = Math.log(relativeHumidity / 100) + (a * temperature) / (b + temperature);
  const dewPoint = (b * alpha) / (a - alpha);

  // 2. Calculate saturation vapor pressure (in hPa) at the dew point temperature
  const vaporPressure = 6.112 * Math.exp((a * dewPoint) / (b + dewPoint));

  // 3. Convert vapor pressure and temperature to absolute humidity (g/m³)
  const absoluteHumidity = (216.7 * vaporPressure) / (temperature + 273.15);

  return {
    dewPointTemperature: dewPoint,
    absoluteHumidity,
  };
}

/**
 * Check if a device is virtual
 *
 * @param device Device to check
 */
export function isVersatileThermostat(device: HassDevice): boolean {
  return device.model === 'versatile_thermostat';
}
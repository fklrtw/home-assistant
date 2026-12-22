import {
  ComputedEntity,
  type Registry,
  runInEntityContext,
  schedule,
  type ScheduleSignal,
  type Signal,
} from '@fklrtw/has';
import type {Logger} from 'pino';
import {
  scheduledVentilation,
  timeSinceLastVentilation,
  ventilationNecessityDueToAbsoluteHumidity,
  ventilationNecessityDueToBadOutdoorAir,
  ventilationNecessityDueToBadWeather,
  ventilationNecessityDueToCarbonDioxide,
  ventilationNecessityDueToRelativeHumidity,
  ventilationNecessityDueToTargetTemperature,
  ventilationNecessityDueToVentilationTime,
} from '../../../signals/presets/ventilation-necessity.js';
import {clamp, round} from '../../../util.js';
import type {IndoorClimateArea} from '../../../features/indoor-climate.js';

/**
 * Aggregated ventilation necessity metric in `[-1, 1]` for an {@link Area}.
 *
 * Combines positive ventilation drivers via independent compound risk (`1 - product(1 - p_i)`),
 * scales by the good-weather multiplier when applicable, adds negative inhibitors (including bad weather),
 * and clamps the net result according to window state: `[0, 1]` when closed, `[-1, 0]` when ventilating.
 */
export class VentilationNecessitySensor extends ComputedEntity<number> {
  badWeatherSensor!: Signal<number>;

  sensors: Signal<number>[] = [];

  ventilationSchedule: null | ScheduleSignal = null;

  /**
   * Create a {@link VentilationNecessitySensor} for an area.
   *
   * @param registry - Registry used for automatic dependency tracking.
   * @param parentLogger - Parent Pino logger instance.
   * @param area - Monitored area whose sub-sensors and window state are aggregated.
   */
  constructor(
    registry: Registry,
    parentLogger: Logger,
    area: IndoorClimateArea,
  ) {
    super(
      `haic_${area.id}_ventilation_necessity`,
      `${area.name} ventilation necessity`,
      registry,
      () => {
        this.logger.debug(`Evaluating ventilation necessity.`);

        // Read window state up front so Registry records window sensor dependencies on every evaluation.
        const isVentilating = area.isVentilating;

        if (isVentilating && this.badWeatherSensor() === -1) {
          // Ensure open windows are forced closed immediately during severe weather regardless of indoor air quality.
          return -1;
        }

        const sensorValues = this.sensors.map((sensor) => sensor());

        let ventilationNecessity = 1 - sensorValues
          .filter((value): value is number => value !== null && value >= 0)
          .reduce((product, value) => product * (1 - value), 1);

        if (area.home.weatherSensor !== null && area.home.weatherSensor.isGood()) {
          // TODO: make this configurable

          const goodWeatherFactor = 1.25;

          this.logger.debug(`Multiplying ventilation necessity with ${goodWeatherFactor} because of good weather.`);

          ventilationNecessity *= goodWeatherFactor;
        }

        ventilationNecessity += sensorValues
          .filter((value): value is number => value !== null && value < 0)
          .reduce((sum, value) => sum + value, 0);

        // Clamp by window state: closed rooms only express open-demand [0, 1]; open rooms only express close-demand [-1, 0].
        ventilationNecessity = isVentilating
          ? clamp(-1, ventilationNecessity, 0)
          : clamp(0, ventilationNecessity, 1);

        const roundedVentilationNecessity = round(ventilationNecessity, 3);

        return roundedVentilationNecessity === 0 ? 0 : roundedVentilationNecessity;
      },
      {
        area,
        stalenessMode: 'never',
        stateClass: 'measurement',
        icon: (necessityValue) => {
          if (necessityValue !== null && necessityValue > 0.25) {
            return 'mdi:window-open-variant';
          }
          if (necessityValue !== null && necessityValue < -0.25) {
            return 'mdi:window-closed-variant';
          }
          return 'mdi:check-circle-outline';
        },
        attributes: (necessityValue) => ({
          is_ventilating: area.isVentilating,
          action_recommendation:
            necessityValue !== null && necessityValue > 0.25
              ? 'open'
              : necessityValue !== null && necessityValue < -0.25
                ? 'close'
                : 'none',
        }),
      },
      parentLogger,
    );

    runInEntityContext({registry, logger: this.logger, area}, () => {
      if (registry.hasInitialEntity(`schedule.${area.id}_ventilation_recommendation`)) {
        const ventilationScheduleEntity = registry.getInitialEntity(`schedule.${area.id}_ventilation_recommendation`)!;

        this.ventilationSchedule = schedule(
          ventilationScheduleEntity.entity_id,
          {friendlyName: ventilationScheduleEntity.name ?? `${this.friendlyName} ventilation schedule`},
        );

        this.sensors.push(scheduledVentilation({
          ventilationSchedule: this.ventilationSchedule,
          timeSensor: area.home.timeSensor,
        }));
      }

      if (area.moldRiskSensor !== null) {
        this.sensors.push(area.moldRiskSensor);
      }

      this.sensors.push(ventilationNecessityDueToCarbonDioxide({
        carbonDioxide: area.carbonDioxideSensor,
        problemThreshold: area.home.carbonDioxideProblemThresholdConfig,
        criticalThreshold: area.home.carbonDioxideCriticalThresholdConfig,
      }));

      this.sensors.push(ventilationNecessityDueToRelativeHumidity({
        relativeHumidity: area.relativeHumiditySensor,
        problemThreshold: area.home.relativeHumidityProblemThresholdConfig,
        criticalThreshold: area.home.relativeHumidityCriticalThresholdConfig,
      }));

      this.sensors.push(timeSinceLastVentilation(area));

      this.sensors.push(ventilationNecessityDueToTargetTemperature({
        indoorTemperature: area.temperatureSensor,
        targetTemperature: area.targetTemperatureSensor,
        outdoorTemperature: area.home.outdoorTemperatureSensor,
        thermostats: area.thermostats,
      }));

      this.sensors.push(ventilationNecessityDueToAbsoluteHumidity({
        indoorAbsoluteHumidity: area.absoluteHumiditySensor,
        outdoorAbsoluteHumidity: area.home.outdoorAbsoluteHumiditySensor,
      }));

      this.sensors.push(ventilationNecessityDueToVentilationTime({
        isVentilating: () => area.isVentilating,
        getLastAggregatedVentilationEvent: () => area.getLastAggregatedVentilationEvent(),
        targetTemperature: area.targetTemperatureSensor,
        outdoorTemperature: area.home.outdoorTemperatureSensor,
        timeSensor: area.home.timeSensor,
      }));

      this.sensors.push(ventilationNecessityDueToBadOutdoorAir({
        outdoorAirQuality: area.home.outdoorAirQualitySensor,
      }));

      this.badWeatherSensor = ventilationNecessityDueToBadWeather({
        weather: area.home.weatherSensor,
        unaffectedByBadWeather: area.unaffectedByBadWeatherConfig,
      });

      this.sensors.push(this.badWeatherSensor);
    });
  }
}

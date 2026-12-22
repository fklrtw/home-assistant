import {DateTime, Interval} from 'luxon';
import {mkdir, writeFile} from 'node:fs/promises';
import {env} from 'node:process';
import type {Logger} from 'pino';
import {
  type API,
  type Area,
  type ComputedEntity,
  defineHomeFeature,
  type HassState,
  Home,
  type HomeFeature,
  type HomeFeatureHandle,
  type Registry,
  sendVoiceAnnouncement,
  type ValueType,
} from '@fklrtw/has';
import type {AppConfig} from '../config.js';
import {
  VentilationWindowSensor,
  ventilationWindowSensor,
  type VentilationWindowSignal,
} from '../classes/entities/ventilation-window-sensor.js';
import {AggregatedVentilationEvent} from '../classes/ventilation/aggregated-ventilation-event.js';
import type {VentilationEvent} from '../classes/ventilation/ventilation-event.js';
import {
  absoluteHumidity,
  airQualityIndexSensor,
  announcementTargetEntity,
  carbonDioxideSensor,
  configSignal,
  dewPointTemperature,
  light,
  moldRisk,
  nextAlarmSensor,
  notificationLightControl,
  preheatOffsetSensor,
  relativeHumiditySensor,
  schedule,
  targetTemperature,
  temperatureControl,
  temperatureSensor,
  thermostat,
  ventilationNecessity,
  ventilationNecessityAnnouncement,
  wallSurfaceTemperature,
  weatherSensor,
  type ConfigSignal,
  type EffectRef,
  type LightSignal,
  type ScheduleSignal,
  type Signal,
  type TemperatureControlRef,
  type ThermostatSignal,
  type TimeSignal,
  type VentilationNecessitySignal,
  type WeatherSignal,
} from '../signals/index.js';
import {isVersatileThermostat, round} from '../util.js';

/**
 * Comparison helper returning `true` when `firstValue >= secondValue`.
 */
function equalOrGreaterThan(firstValue: number, secondValue: number): boolean {
  return firstValue >= secondValue;
}

/**
 * Comparison helper returning `true` when `firstValue <= secondValue`.
 */
function equalOrLowerThan(firstValue: number, secondValue: number): boolean {
  return firstValue <= secondValue;
}

/**
 * Build the Home Assistant `history/period` endpoint for loading initial window sensor
 * history across `[startDateTime, endDateTime]`.
 *
 * Explicitly includes `end_time` because Home Assistant defaults `end_time` to
 * `start_time + 1 day` when omitted.
 *
 * @param windowEntityIds - Home Assistant window sensor entity IDs.
 * @param startDateTime - Inclusive start of the history window.
 * @param endDateTime - Inclusive end of the history window.
 * @returns Relative REST endpoint path and query string for `API.sendRequest`.
 */
export function buildWindowHistoryEndpoint(
  windowEntityIds: string[],
  startDateTime: DateTime,
  endDateTime: DateTime,
): string {
  const startIso = startDateTime.toISO() ?? '';
  const endIso = endDateTime.toISO() ?? '';

  return (
    `history/period/${encodeURIComponent(startIso)}` +
    `?end_time=${encodeURIComponent(endIso)}` +
    `&filter_entity_id=${encodeURIComponent(windowEntityIds.join(','))}`
  );
}

/**
 * Area-level state and reactive signals owned by the indoor climate feature.
 */
export interface IndoorClimateArea {
  /**
   * Underlying generic {@link Area} from `@fklrtw/has`.
   */
  readonly area: Area;

  /**
   * Home Assistant area identifier.
   */
  readonly id: string;

  /**
   * Human-readable area name.
   */
  readonly name: string;

  /**
   * Primary alias for this area, falling back to {@link name}.
   */
  readonly alias: string;

  /**
   * Owning home-level indoor climate slice.
   */
  readonly home: IndoorClimateHome;

  /**
   * Area-scoped logger.
   */
  readonly logger: Logger;

  /**
   * Active application configuration (kept synchronized on reactive/api updates).
   */
  appConfig: AppConfig;

  /**
   * Room absolute humidity signal (`g/m³`), present when temperature & humidity exist.
   */
  absoluteHumiditySensor: Signal<number, ComputedEntity<number>> | null;

  /**
   * Optional voice announcement target entity for this area.
   */
  announcementTarget: Signal<ValueType> | null;

  /**
   * Optional indoor CO₂ sensor signal.
   */
  carbonDioxideSensor: Signal<number> | null;

  /**
   * Room dew point temperature signal (`°C`), present when temperature & humidity exist.
   */
  dewPointTemperatureSensor: Signal<number, ComputedEntity<number>> | null;

  /**
   * Optional heating schedule (`schedule.<area>_heating_schedule`).
   */
  heatingSchedule: ScheduleSignal | null;

  /**
   * Optional mold risk signal in `[0, 1]`.
   */
  moldRiskSensor: Signal<number, ComputedEntity<number>> | null;

  /**
   * Optional notification light entity (Home Assistant Voice PE LED ring).
   */
  notificationLight: LightSignal | null;

  /**
   * Active notification light controller effect when a notification light exists.
   */
  notificationLightControl: EffectRef<DateTime> | null;

  /**
   * Optional inner surface temperature of exterior walls (`°C`).
   */
  outerWallsInnerSurfaceTemperatureSensor: Signal<number, ComputedEntity<number>> | null;

  /**
   * Optional preheat offset helper (`input_number.<area>_preheat_offset`, minutes).
   */
  preheatOffsetSensor: Signal<number> | null;

  /**
   * Primary room relative humidity sensor signal (`%`).
   */
  relativeHumiditySensor: Signal<number> | null;

  /**
   * Derived room target temperature signal (`°C`).
   */
  targetTemperatureSensor: Signal<number, ComputedEntity<number>>;

  /**
   * Thermostat preset controller handle.
   */
  temperatureControl: TemperatureControlRef;

  /**
   * Primary room temperature sensor signal (`°C`).
   */
  temperatureSensor: Signal<number> | null;

  /**
   * Thermostats assigned to this area.
   */
  thermostats: ThermostatSignal[];

  /**
   * Rising-edge ventilation necessity announcement triggers configured for this area.
   */
  triggers: EffectRef<boolean>[];

  /**
   * Aggregated ventilation necessity signal in `[-1, 1]`.
   */
  ventilationNecessitySensor: VentilationNecessitySignal;

  /**
   * Window contact sensors tracking ventilation events for this area.
   */
  windowSensors: VentilationWindowSignal[];

  /**
   * Reactive effective indoor target temperature configuration entity for this area.
   */
  indoorTargetTemperatureConfig: ConfigSignal<number>;

  /**
   * Reactive effective exterior wall thermal transmittance (`U`) configuration entity for this area.
   */
  thermalTransmittanceConfig: ConfigSignal<number>;

  /**
   * Reactive configuration entity indicating whether this area ignores bad outdoor weather.
   */
  unaffectedByBadWeatherConfig: ConfigSignal<boolean>;

  /**
   * Whether at least one window sensor in this area is currently open.
   */
  readonly isVentilating: boolean;

  /**
   * Record a window transition event and recompute aggregated ventilation intervals.
   */
  addVentilationEvent(ventilationEvent: VentilationEvent): void;

  /**
   * Return the most recent aggregated open/close ventilation event, or `null`.
   */
  getLastAggregatedVentilationEvent(): AggregatedVentilationEvent | null;

  /**
   * Return the most recent completed ventilation interval matching `condition`, or `null`.
   */
  getLastVentilationIntervalMatching(condition: (interval: Interval) => boolean): Interval | null;

  /**
   * Return a shallow copy of recorded open-window ventilation intervals for this area.
   */
  getVentilationIntervals(): readonly Interval[];

  /**
   * Update this area's reactive `#config_*` entities from `nextConfig`.
   */
  applyReactiveConfig(nextConfig: AppConfig): string[];

  /**
   * Send a voice announcement to this area's `announcementTarget`, enforcing per-room cooldown.
   */
  sendAnnouncement(
    announcement: string,
    currentTime?: DateTime,
    announcementType?: string,
  ): Promise<boolean>;
}

/**
 * Home-level state and reactive signals owned by the indoor climate feature.
 */
export interface IndoorClimateHome {
  /**
   * Underlying generic {@link Home} from `@fklrtw/has`.
   */
  readonly home: Home;

  /**
   * Shared Home Assistant API client.
   */
  readonly api: API;

  /**
   * Shared reactive entity graph registry.
   */
  readonly registry: Registry;

  /**
   * Shared `#time` clock signal owned by {@link Home}.
   */
  readonly timeSensor: TimeSignal;

  /**
   * Home-scoped logger.
   */
  readonly logger: Logger;

  /**
   * Active application configuration.
   */
  appConfig: AppConfig;

  /**
   * Area slices keyed by area ID.
   */
  readonly areas: ReadonlyMap<string, IndoorClimateArea>;

  /**
   * Optional next alarm timestamp sensor.
   */
  nextAlarmSensor: Signal<DateTime> | null;

  /**
   * Optional schedule controlling when notification lights may turn on.
   */
  notificationSchedule: ScheduleSignal | null;

  /**
   * Outdoor absolute humidity signal (`g/m³`).
   */
  outdoorAbsoluteHumiditySensor: Signal<number, ComputedEntity<number>>;

  /**
   * Optional outdoor air quality index sensor signal.
   */
  outdoorAirQualitySensor: Signal<number> | null;

  /**
   * Outdoor dew point temperature signal (`°C`).
   */
  outdoorDewPointTemperatureSensor: Signal<number, ComputedEntity<number>>;

  /**
   * Outdoor relative humidity sensor signal (`%`).
   */
  outdoorRelativeHumiditySensor: Signal<number>;

  /**
   * Outdoor temperature sensor signal (`°C`).
   */
  outdoorTemperatureSensor: Signal<number>;

  /**
   * Optional weather sensor signal.
   */
  weatherSensor: WeatherSignal | null;

  /**
   * Reactive configuration entity for exterior wall interior thermal resistance (`R_si`).
   */
  thermalResistanceConfig: ConfigSignal<number>;

  /**
   * Reactive configuration entity for CO2 problem threshold in ppm.
   */
  carbonDioxideProblemThresholdConfig: ConfigSignal<number>;

  /**
   * Reactive configuration entity for CO2 critical threshold in ppm.
   */
  carbonDioxideCriticalThresholdConfig: ConfigSignal<number>;

  /**
   * Reactive configuration entity for relative humidity problem threshold in %.
   */
  relativeHumidityProblemThresholdConfig: ConfigSignal<number>;

  /**
   * Reactive configuration entity for relative humidity critical threshold in %.
   */
  relativeHumidityCriticalThresholdConfig: ConfigSignal<number>;

  /**
   * Reactive configuration entity for minimum open-window duration in minutes.
   */
  minimumVentilationDurationConfig: ConfigSignal<number>;

  /**
   * Reactive configuration entity for recency inhibition duration in hours.
   */
  ventilationRecencyInhibitionHoursConfig: ConfigSignal<number>;

  /**
   * Reactive configuration entity for enforcement interval in hours.
   */
  ventilationEnforcementHoursConfig: ConfigSignal<number>;

  /**
   * Apply non-structural configuration changes in-place across home and area `#config_*` entities.
   */
  applyReactiveConfig(nextConfig: AppConfig): string[];

  /**
   * Print a tabular status summary of outdoor and per-area climate metrics to stdout.
   */
  printStatus(): void;
}

/**
 * Combined runtime pairing a generic {@link Home} with its mounted indoor climate feature handle.
 */
export interface IndoorClimateRuntime {
  /**
   * Generic Home Assistant host from `@fklrtw/has`.
   */
  readonly home: Home;

  /**
   * Typed handle to the mounted indoor climate feature slices.
   */
  readonly climate: HomeFeatureHandle<IndoorClimateHome, IndoorClimateArea>;
}

/**
 * Create the composable indoor climate {@link HomeFeature} for `@fklrtw/has`.
 *
 * Uses the scoped `HomeDiscovery` / `AreaDiscovery` inverted indexes during startup to
 * discover sensors, thermostats, windows, Voice PE lights, and announcement targets
 * without leaking domain assumptions into `@fklrtw/has`.
 *
 * @param initialConfig - Validated initial {@link AppConfig}.
 * @returns {@link HomeFeature} definition ready to pass to `home.use(...)`.
 */
export function createIndoorClimateFeature(
  initialConfig: AppConfig,
): HomeFeature<IndoorClimateHome, IndoorClimateArea> {
  let activeConfig = initialConfig;

  return defineHomeFeature<IndoorClimateHome, IndoorClimateArea>({
    setupHome(home) {
      const areaSlicesMap = new Map<string, IndoorClimateArea>();

      const thermalResistanceConfig = configSignal<number>(activeConfig.thermal_resistance, {
        id: '#config_thermal_resistance',
        friendlyName: 'Config: Thermal resistance',
      });

      const carbonDioxideProblemThresholdConfig = configSignal<number>(
        activeConfig.carbon_dioxide_problem_threshold,
        {
          id: '#config_carbon_dioxide_problem_threshold',
          friendlyName: 'Config: CO2 problem threshold',
        },
      );

      const carbonDioxideCriticalThresholdConfig = configSignal<number>(
        activeConfig.carbon_dioxide_critical_threshold,
        {
          id: '#config_carbon_dioxide_critical_threshold',
          friendlyName: 'Config: CO2 critical threshold',
        },
      );

      const relativeHumidityProblemThresholdConfig = configSignal<number>(
        activeConfig.relative_humidity_problem_threshold,
        {
          id: '#config_relative_humidity_problem_threshold',
          friendlyName: 'Config: Relative humidity problem threshold',
        },
      );

      const relativeHumidityCriticalThresholdConfig = configSignal<number>(
        activeConfig.relative_humidity_critical_threshold,
        {
          id: '#config_relative_humidity_critical_threshold',
          friendlyName: 'Config: Relative humidity critical threshold',
        },
      );

      const minimumVentilationDurationConfig = configSignal<number>(
        activeConfig.minimum_ventilation_duration ?? 5,
        {
          id: '#config_minimum_ventilation_duration',
          friendlyName: 'Config: Minimum ventilation duration',
        },
      );

      const ventilationRecencyInhibitionHoursConfig = configSignal<number>(
        activeConfig.ventilation_recency_inhibition_hours ?? 6,
        {
          id: '#config_ventilation_recency_inhibition_hours',
          friendlyName: 'Config: Ventilation recency inhibition hours',
        },
      );

      const ventilationEnforcementHoursConfig = configSignal<number>(
        activeConfig.ventilation_enforcement_hours ?? 24,
        {
          id: '#config_ventilation_enforcement_hours',
          friendlyName: 'Config: Ventilation enforcement hours',
        },
      );

      const outdoorRelativeHumiditySensor = relativeHumiditySensor(
        activeConfig.outdoor_relative_humidity_sensor,
        {friendlyName: 'Outdoor relative humidity sensor'},
      );

      const outdoorTemperatureSensor = temperatureSensor(
        activeConfig.outdoor_temperature_sensor,
        {friendlyName: 'Outdoor temperature sensor'},
      );

      const outdoorAbsoluteHumiditySensor = absoluteHumidity(
        {
          relativeHumidity: outdoorRelativeHumiditySensor,
          temperature: outdoorTemperatureSensor,
        },
        {
          id: 'haic_outdoor_absolute_humidity',
          friendlyName: 'Outdoor absolute humidity',
        },
      );

      const outdoorDewPointTemperatureSensor = dewPointTemperature(
        {
          relativeHumidity: outdoorRelativeHumiditySensor,
          temperature: outdoorTemperatureSensor,
        },
        {
          id: 'haic_outdoor_dew_point_temperature',
          friendlyName: 'Outdoor dew point temperature',
        },
      );

      const outdoorAirQualitySensor = activeConfig.outdoor_air_quality_index_sensor
        ? airQualityIndexSensor(activeConfig.outdoor_air_quality_index_sensor, {
            friendlyName: 'Outdoor air quality sensor',
          })
        : null;

      const configuredWeatherSensor = activeConfig.weather_sensor !== null
        ? weatherSensor(activeConfig.weather_sensor, {friendlyName: 'Weather sensor'})
        : null;

      const notificationSchedule =
        typeof activeConfig.notification_schedule === 'string' &&
        activeConfig.notification_schedule.length > 0
          ? schedule(activeConfig.notification_schedule, {friendlyName: 'Notification schedule'})
          : null;

      const configuredNextAlarmSensor =
        typeof activeConfig.next_alarm_sensor === 'string' &&
        activeConfig.next_alarm_sensor.length > 0
          ? nextAlarmSensor(activeConfig.next_alarm_sensor, {friendlyName: 'Next alarm sensor'})
          : null;

      const homeSlice: IndoorClimateHome = {
        home,
        api: home.api,
        registry: home.registry,
        timeSensor: home.timeSensor,
        logger: home.logger,
        get appConfig(): AppConfig {
          return activeConfig;
        },
        set appConfig(nextConfig: AppConfig) {
          activeConfig = nextConfig;
        },
        areas: areaSlicesMap,
        nextAlarmSensor: configuredNextAlarmSensor,
        notificationSchedule,
        outdoorAbsoluteHumiditySensor,
        outdoorAirQualitySensor,
        outdoorDewPointTemperatureSensor,
        outdoorRelativeHumiditySensor,
        outdoorTemperatureSensor,
        weatherSensor: configuredWeatherSensor,
        thermalResistanceConfig,
        carbonDioxideProblemThresholdConfig,
        carbonDioxideCriticalThresholdConfig,
        relativeHumidityProblemThresholdConfig,
        relativeHumidityCriticalThresholdConfig,
        minimumVentilationDurationConfig,
        ventilationRecencyInhibitionHoursConfig,
        ventilationEnforcementHoursConfig,

        applyReactiveConfig(nextConfig: AppConfig): string[] {
          activeConfig = nextConfig;
          home.api.minimumQueueDelayMs = nextConfig.api_minimum_queue_delay;

          const updatedConfigEntityIds: string[] = [];

          if (thermalResistanceConfig.set(nextConfig.thermal_resistance)) {
            updatedConfigEntityIds.push(thermalResistanceConfig.id);
          }

          if (carbonDioxideProblemThresholdConfig.set(nextConfig.carbon_dioxide_problem_threshold)) {
            updatedConfigEntityIds.push(carbonDioxideProblemThresholdConfig.id);
          }

          if (carbonDioxideCriticalThresholdConfig.set(nextConfig.carbon_dioxide_critical_threshold)) {
            updatedConfigEntityIds.push(carbonDioxideCriticalThresholdConfig.id);
          }

          if (relativeHumidityProblemThresholdConfig.set(nextConfig.relative_humidity_problem_threshold)) {
            updatedConfigEntityIds.push(relativeHumidityProblemThresholdConfig.id);
          }

          if (relativeHumidityCriticalThresholdConfig.set(nextConfig.relative_humidity_critical_threshold)) {
            updatedConfigEntityIds.push(relativeHumidityCriticalThresholdConfig.id);
          }

          if (minimumVentilationDurationConfig.set(nextConfig.minimum_ventilation_duration ?? 5)) {
            updatedConfigEntityIds.push(minimumVentilationDurationConfig.id);
          }

          if (ventilationRecencyInhibitionHoursConfig.set(nextConfig.ventilation_recency_inhibition_hours ?? 6)) {
            updatedConfigEntityIds.push(ventilationRecencyInhibitionHoursConfig.id);
          }

          if (ventilationEnforcementHoursConfig.set(nextConfig.ventilation_enforcement_hours ?? 24)) {
            updatedConfigEntityIds.push(ventilationEnforcementHoursConfig.id);
          }

          for (const areaSlice of areaSlicesMap.values()) {
            updatedConfigEntityIds.push(...areaSlice.applyReactiveConfig(nextConfig));
          }

          return updatedConfigEntityIds;
        },

        printStatus(): void {
          const info: Array<{measurement: string; value: string}> = [
            {
              measurement: 'Outdoor temperature',
              value: `${outdoorTemperatureSensor()}${outdoorTemperatureSensor.unitOfMeasurement}`,
            },
            {
              measurement: 'Outdoor relative humidity',
              value: `${outdoorRelativeHumiditySensor()}${outdoorRelativeHumiditySensor.unitOfMeasurement}`,
            },
            {
              measurement: 'Outdoor absolute humidity',
              value: `${outdoorAbsoluteHumiditySensor()}${outdoorAbsoluteHumiditySensor.unitOfMeasurement}`,
            },
            {
              measurement: 'Outdoor dew point temperature',
              value: `${outdoorDewPointTemperatureSensor()}${outdoorDewPointTemperatureSensor.unitOfMeasurement}`,
            },
          ];

          if (configuredWeatherSensor !== null) {
            info.push({
              measurement: 'Weather',
              value: `${configuredWeatherSensor()} ${configuredWeatherSensor.isGood() ? '☀' : configuredWeatherSensor.isVeryBad() ? '⛈' : '🌤'}`,
            });
          }

          if (outdoorAirQualitySensor !== null) {
            info.push({
              measurement: 'Outdoor air quality index',
              value: `${outdoorAirQualitySensor()}`,
            });
          }

          console.table(info);

          console.table(
            Array.from(areaSlicesMap.values(), (areaSlice) => {
              const relativeHumidityValue =
                areaSlice.relativeHumiditySensor !== null ? areaSlice.relativeHumiditySensor() : null;
              const absoluteHumidityValue =
                areaSlice.absoluteHumiditySensor !== null ? areaSlice.absoluteHumiditySensor() : null;
              const carbonDioxideValue =
                areaSlice.carbonDioxideSensor !== null ? areaSlice.carbonDioxideSensor() : null;
              const dewPointValue =
                areaSlice.dewPointTemperatureSensor !== null ? areaSlice.dewPointTemperatureSensor() : null;
              const wallSurfaceTemperatureValue =
                areaSlice.outerWallsInnerSurfaceTemperatureSensor !== null
                  ? areaSlice.outerWallsInnerSurfaceTemperatureSensor()
                  : null;
              return {
                name: areaSlice.name,
                T: areaSlice.temperatureSensor?.(),
                Tt: areaSlice.targetTemperatureSensor(),
                RH: relativeHumidityValue !== null ? round(relativeHumidityValue, 1) : null,
                AH: absoluteHumidityValue !== null ? round(absoluteHumidityValue, 1) : null,
                CO2: carbonDioxideValue !== null ? round(carbonDioxideValue, 1) : null,
                Td: dewPointValue !== null ? round(dewPointValue, 1) : null,
                Tsi: wallSurfaceTemperatureValue !== null ? round(wallSurfaceTemperatureValue, 1) : null,
                VN: areaSlice.ventilationNecessitySensor(),
                ventilating: areaSlice.isVentilating,
                lastVentilation:
                  areaSlice
                    .getLastAggregatedVentilationEvent()
                    ?.timestamp.toLocaleString(DateTime.DATETIME_MED, {locale: 'de'}) ?? null,
              };
            }),
          );
        },
      };

      return homeSlice;
    },

    setupArea(area, homeSlice, discovery) {
      let aggregatedVentilationEvents: AggregatedVentilationEvent[] = [];
      let ventilationEvents: VentilationEvent[] = [];
      let ventilationIntervals: Interval[] = [];
      const lastAnnouncementTimestamps = new Map<string, DateTime>();

      const initialRoomOverride = activeConfig.room_overrides.find((override) => override.id === area.id);

      const indoorTargetTemperatureConfig = configSignal<number>(
        initialRoomOverride?.indoor_target_temperature ?? activeConfig.indoor_target_temperature,
        {
          id: `#config_room_${area.id}_indoor_target_temperature`,
          friendlyName: `Config: ${area.name} target temperature`,
        },
      );

      const thermalTransmittanceConfig = configSignal<number>(
        initialRoomOverride?.thermal_transmittance ?? activeConfig.thermal_transmittance,
        {
          id: `#config_room_${area.id}_thermal_transmittance`,
          friendlyName: `Config: ${area.name} thermal transmittance`,
        },
      );

      const unaffectedByBadWeatherConfig = configSignal<boolean>(
        activeConfig.rooms_unaffected_by_bad_weather.includes(area.id),
        {
          id: `#config_room_${area.id}_unaffected_by_bad_weather`,
          friendlyName: `Config: ${area.name} unaffected by bad weather`,
        },
      );

      let roomRelativeHumiditySensor: Signal<number> | null = null;
      if (
        discovery.primaryHumidityEntity !== undefined &&
        discovery.primaryHumidityEntity.entity !== null
      ) {
        roomRelativeHumiditySensor = relativeHumiditySensor(
          discovery.primaryHumidityEntity.entityId,
          {friendlyName: `${area.name} relative humidity`},
        );
        area.logger.debug(`[${area.name}] Found and added relative humidity sensor...`);
      } else {
        area.logger.debug(`[${area.name}] Could not find relative humidity sensor...`);
      }

      let roomTemperatureSensor: Signal<number> | null = null;
      if (
        discovery.primaryTemperatureEntity !== undefined &&
        discovery.primaryTemperatureEntity.entity !== null
      ) {
        roomTemperatureSensor = temperatureSensor(
          discovery.primaryTemperatureEntity.entityId,
          {friendlyName: `${area.name} temperature`},
        );
        area.logger.debug(`[${area.name}] Found and added temperature sensor...`);
      } else {
        area.logger.debug(`[${area.name}] Could not find temperature sensor...`);
      }

      let roomAbsoluteHumiditySensor: Signal<number, ComputedEntity<number>> | null = null;
      let roomDewPointTemperatureSensor: Signal<number, ComputedEntity<number>> | null = null;
      if (roomRelativeHumiditySensor && roomTemperatureSensor) {
        roomAbsoluteHumiditySensor = absoluteHumidity({
          relativeHumidity: roomRelativeHumiditySensor,
          temperature: roomTemperatureSensor,
        });

        roomDewPointTemperatureSensor = dewPointTemperature({
          relativeHumidity: roomRelativeHumiditySensor,
          temperature: roomTemperatureSensor,
        });
      }

      const outerWallsInnerSurfaceTemperatureSensor =
        roomTemperatureSensor !== null
          ? wallSurfaceTemperature({
              indoorTemperature: roomTemperatureSensor,
              outdoorTemperature: homeSlice.outdoorTemperatureSensor,
              thermalResistance: homeSlice.thermalResistanceConfig,
              thermalTransmittance: thermalTransmittanceConfig,
            })
          : null;

      const roomMoldRiskSensor =
        roomDewPointTemperatureSensor !== null && outerWallsInnerSurfaceTemperatureSensor !== null
          ? moldRisk({
              dewPointTemperature: roomDewPointTemperatureSensor,
              wallSurfaceTemperature: outerWallsInnerSurfaceTemperatureSensor,
            })
          : null;

      const heatingScheduleEntry = discovery.queryOne({
        entityId: `schedule.${area.id}_heating_schedule`,
        where: (entry) => entry.entity !== null && entry.state !== null,
      });
      const heatingSchedule = heatingScheduleEntry
        ? schedule(heatingScheduleEntry.entityId, {
            friendlyName: heatingScheduleEntry.entity?.name ?? `${area.name} heating schedule`,
          })
        : null;

      const preheatOffsetEntry = discovery.queryOne({
        entityId: `input_number.${area.id}_preheat_offset`,
        where: (entry) => entry.entity !== null && entry.state !== null,
      });
      const roomPreheatOffsetSensor = preheatOffsetEntry
        ? preheatOffsetSensor(preheatOffsetEntry.entityId, {
            friendlyName: preheatOffsetEntry.entity?.name ?? `${area.name} preheat offset`,
          })
        : null;

      let roomCarbonDioxideSensor: Signal<number> | null = null;
      for (const entry of discovery.query({
        deviceClass: 'carbon_dioxide',
        where: (candidate) =>
          candidate.entity !== null &&
          candidate.device !== null &&
          !isVersatileThermostat(candidate.device),
      })) {
        roomCarbonDioxideSensor = carbonDioxideSensor(entry.entityId, {
          friendlyName: `${area.name} carbon dioxide`,
        });
      }

      const thermostats: ThermostatSignal[] = [];
      for (const entry of discovery.query({
        domain: 'climate',
        where: (candidate) => candidate.entity !== null && candidate.device !== null,
      })) {
        thermostats.push(
          thermostat(entry.entityId, {
            friendlyName: entry.device!.name,
            platform: entry.platform,
          }),
        );
      }

      let notificationLight: LightSignal | null = null;
      const voicePeLightEntry = discovery.queryOne({
        domain: 'light',
        device: {manufacturer: 'Nabu Casa', model: 'Home Assistant Voice PE'},
        where: (candidate) => candidate.entity !== null,
      });
      if (voicePeLightEntry) {
        notificationLight = light(voicePeLightEntry.entityId, {
          friendlyName: voicePeLightEntry.entity?.name ?? `${area.name} notification light`,
        });
        area.logger.info(`Set ${voicePeLightEntry.entityId} as notification light for ${area.name}.`);
      }

      let announcementTarget: Signal<ValueType> | null = null;
      const voicePeMediaPlayerEntry = discovery.queryOne({
        domain: 'media_player',
        device: {manufacturer: 'Nabu Casa', model: 'Home Assistant Voice PE'},
        where: (candidate) => candidate.entity !== null,
      });
      if (voicePeMediaPlayerEntry) {
        announcementTarget = announcementTargetEntity(voicePeMediaPlayerEntry.entityId, {
          friendlyName:
            voicePeMediaPlayerEntry.entity?.name ?? `${area.name} announcement target`,
        });
        area.logger.info(
          `Set ${voicePeMediaPlayerEntry.entityId} as announcement target for ${area.name}.`,
        );
      }

      // The Kiosk Satellite's media player belongs to a separate Music Assistant device
      // (manufacturer `Kiosk Satellite`) that has no area. It shares the ESPHome device's
      // name, so derive its entity ID and look it up via `discovery.home`.
      for (const satelliteEntry of discovery.query({
        domain: 'assist_satellite',
        device: {manufacturer: 'kiosk_satellite'},
      })) {
        const slug = satelliteEntry.device!.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '');
        const candidateMediaPlayer = discovery.home.getById(`media_player.${slug}`);

        if (
          candidateMediaPlayer?.device?.manufacturer === 'Kiosk Satellite' &&
          candidateMediaPlayer.device.model === 'Kiosk Satellite'
        ) {
          announcementTarget = announcementTargetEntity(candidateMediaPlayer.entityId, {
            friendlyName:
              candidateMediaPlayer.entity?.name ?? `${area.name} announcement target`,
          });
          area.logger.info(
            `Set ${candidateMediaPlayer.entityId} as announcement target for ${area.name}.`,
          );
        }
      }

      const windowSensors: VentilationWindowSignal[] = [];

      // Create the areaSlice object before wiring sensors that hold a reference to it
      // (VentilationWindowSensor, ventilationNecessity, notificationLightControl).
      const areaSlice: IndoorClimateArea = {
        area,
        id: area.id,
        name: area.name,
        alias: area.alias,
        home: homeSlice,
        logger: area.logger,
        appConfig: activeConfig,
        absoluteHumiditySensor: roomAbsoluteHumiditySensor,
        announcementTarget,
        carbonDioxideSensor: roomCarbonDioxideSensor,
        dewPointTemperatureSensor: roomDewPointTemperatureSensor,
        heatingSchedule,
        moldRiskSensor: roomMoldRiskSensor,
        notificationLight,
        notificationLightControl: null,
        outerWallsInnerSurfaceTemperatureSensor,
        preheatOffsetSensor: roomPreheatOffsetSensor,
        relativeHumiditySensor: roomRelativeHumiditySensor,
        targetTemperatureSensor: undefined as unknown as Signal<number, ComputedEntity<number>>,
        temperatureControl: undefined as unknown as TemperatureControlRef,
        temperatureSensor: roomTemperatureSensor,
        thermostats,
        triggers: [],
        ventilationNecessitySensor: undefined as unknown as VentilationNecessitySignal,
        windowSensors,
        indoorTargetTemperatureConfig,
        thermalTransmittanceConfig,
        unaffectedByBadWeatherConfig,

        get isVentilating(): boolean {
          return windowSensors.some((sensor) => sensor());
        },

        addVentilationEvent(ventilationEvent: VentilationEvent): void {
          ventilationEvents.push(ventilationEvent);

          // Sort newest-first before trimming so `pop()` drops the oldest events and retains
          // the 100 most recent transitions when history exceeds the cap.
          ventilationEvents.sort(
            (firstEvent, secondEvent) =>
              secondEvent.timestamp.valueOf() - firstEvent.timestamp.valueOf(),
          );

          while (ventilationEvents.length > 100) {
            ventilationEvents.pop();
          }

          const ventilationEventsMap = new Map<string, VentilationEvent>();
          const nextAggregatedEvents: AggregatedVentilationEvent[] = [];
          const nextIntervals: Interval[] = [];
          let openingTimestamp: DateTime | null = null;

          for (const currentEvent of ventilationEvents.toReversed()) {
            const windowOpenBeforeEvent = ventilationEventsMap
              .values()
              .some((event) => event.value);
            ventilationEventsMap.set(currentEvent.sensor.id, currentEvent);
            const windowOpenAfterEvent = ventilationEventsMap
              .values()
              .some((event) => event.value);

            if (!windowOpenBeforeEvent && windowOpenAfterEvent) {
              openingTimestamp = currentEvent.timestamp;
              nextAggregatedEvents.push(
                new AggregatedVentilationEvent(
                  areaSlice,
                  ventilationEventsMap.values().toArray(),
                  currentEvent.timestamp,
                  windowOpenAfterEvent,
                ),
              );
            }

            if (windowOpenBeforeEvent && !windowOpenAfterEvent && openingTimestamp !== null) {
              nextIntervals.push(
                Interval.fromDateTimes(openingTimestamp, currentEvent.timestamp),
              );
              nextAggregatedEvents.push(
                new AggregatedVentilationEvent(
                  areaSlice,
                  ventilationEventsMap.values().toArray(),
                  currentEvent.timestamp,
                  windowOpenAfterEvent,
                ),
              );
            }
          }

          aggregatedVentilationEvents = nextAggregatedEvents;
          ventilationIntervals = nextIntervals;
        },

        getLastAggregatedVentilationEvent(): AggregatedVentilationEvent | null {
          if (aggregatedVentilationEvents.length > 0) {
            return aggregatedVentilationEvents[aggregatedVentilationEvents.length - 1]!;
          }
          return null;
        },

        getLastVentilationIntervalMatching(condition: (interval: Interval) => boolean): Interval | null {
          for (const ventilationInterval of ventilationIntervals.toReversed()) {
            if (condition(ventilationInterval)) {
              return ventilationInterval;
            }
          }
          return null;
        },

        getVentilationIntervals(): readonly Interval[] {
          return [...ventilationIntervals];
        },

        applyReactiveConfig(nextConfig: AppConfig): string[] {
          areaSlice.appConfig = nextConfig;

          const updatedConfigEntityIds: string[] = [];
          const roomOverride = nextConfig.room_overrides.find((override) => override.id === area.id);

          const effectiveTargetTemperature =
            roomOverride?.indoor_target_temperature ?? nextConfig.indoor_target_temperature;
          if (indoorTargetTemperatureConfig.set(effectiveTargetTemperature)) {
            updatedConfigEntityIds.push(indoorTargetTemperatureConfig.id);
          }

          const effectiveThermalTransmittance =
            roomOverride?.thermal_transmittance ?? nextConfig.thermal_transmittance;
          if (thermalTransmittanceConfig.set(effectiveThermalTransmittance)) {
            updatedConfigEntityIds.push(thermalTransmittanceConfig.id);
          }

          const effectiveUnaffectedByBadWeather =
            nextConfig.rooms_unaffected_by_bad_weather.includes(area.id);
          if (unaffectedByBadWeatherConfig.set(effectiveUnaffectedByBadWeather)) {
            updatedConfigEntityIds.push(unaffectedByBadWeatherConfig.id);
          }

          return updatedConfigEntityIds;
        },

        async sendAnnouncement(
          announcement: string,
          currentTime: DateTime = DateTime.now(),
          announcementType = 'default',
        ): Promise<boolean> {
          if (areaSlice.announcementTarget === null) {
            return false;
          }

          const cooldownMinutes = homeSlice.appConfig.notification_cooldown ?? 0;
          const lastAnnouncementTimestamp = lastAnnouncementTimestamps.get(announcementType);

          if (cooldownMinutes > 0 && lastAnnouncementTimestamp !== undefined) {
            const elapsedMilliseconds = currentTime.valueOf() - lastAnnouncementTimestamp.valueOf();
            const cooldownMilliseconds = cooldownMinutes * 60 * 1000;

            if (elapsedMilliseconds < cooldownMilliseconds) {
              area.logger.debug(
                `Suppressing voice announcement in ${area.name} due to ${cooldownMinutes}-minute notification cooldown.`,
              );
              return false;
            }
          }

          lastAnnouncementTimestamps.set(announcementType, currentTime);

          await sendVoiceAnnouncement(
            homeSlice.api,
            homeSlice.appConfig.notification_script,
            announcement,
            {entity_id: areaSlice.announcementTarget.id},
            area.logger,
          );

          return true;
        },
      };

      for (const entry of discovery.query({
        deviceClass: 'window',
        where: (candidate) =>
          candidate.entity !== null &&
          candidate.device !== null &&
          !isVersatileThermostat(candidate.device),
      })) {
        windowSensors.push(
          ventilationWindowSensor(entry.entityId, areaSlice, {
            friendlyName: entry.device!.name,
          }),
        );
      }

      areaSlice.targetTemperatureSensor = targetTemperature({
        thermostats,
        indoorTargetTemperatureConfig,
      });

      areaSlice.ventilationNecessitySensor = ventilationNecessity(areaSlice);

      areaSlice.temperatureControl = temperatureControl(
        {
          thermostats,
          getHeatingSchedule: () => areaSlice.heatingSchedule,
          timeSensor: homeSlice.timeSensor,
          nextAlarmSensor: homeSlice.nextAlarmSensor,
          getPreheatOffsetSensor: () => areaSlice.preheatOffsetSensor,
        },
        {
          id: `haic_${area.id}_temperature_control`,
          friendlyName: `${area.name} temperature control`,
        },
      );

      if (notificationLight !== null) {
        areaSlice.notificationLightControl = notificationLightControl(
          {
            ventilationNecessity: areaSlice.ventilationNecessitySensor,
            isVentilating: () => areaSlice.isVentilating,
            notificationSchedule: homeSlice.notificationSchedule,
            notificationLight,
          },
          {
            id: `haic_${area.id}_notification_light_control`,
            friendlyName: `${area.name} notification light control`,
          },
        );
      }

      areaSlice.triggers = activeConfig.announcement_triggers.map((triggerConfiguration) => {
        const comparisonOperation =
          triggerConfiguration.operator === 'equal_or_greater_than'
            ? equalOrGreaterThan
            : equalOrLowerThan;
        const triggerFriendlyName = `${area.name} ${triggerConfiguration.id.replaceAll('_', ' ')}`;

        return ventilationNecessityAnnouncement(
          {
            ventilationNecessity: areaSlice.ventilationNecessitySensor,
            operation: comparisonOperation,
            operatorName: triggerConfiguration.operator,
            threshold: triggerConfiguration.threshold,
            debounceTimeMilliseconds: triggerConfiguration.debounce_seconds * 1000,
            announcement: triggerConfiguration.message,
            sendAnnouncement: (message) =>
              areaSlice.sendAnnouncement(message, undefined, 'ventilation-necessity'),
          },
          {
            id: `haic_${area.id}_${triggerConfiguration.id}`,
            friendlyName: triggerFriendlyName,
          },
        );
      });

      (homeSlice.areas as Map<string, IndoorClimateArea>).set(area.id, areaSlice);
      return areaSlice;
    },

    async afterHydrate(home) {
      const windowEntityIds = home.registry
        .listEntities()
        .filter((entity) => entity.deviceClass === 'window')
        .map((sensor) => sensor.id);

      if (windowEntityIds.length === 0) {
        return;
      }

      home.logger.debug(`Getting history for ${windowEntityIds.length} window(s)...`);

      const endDateTime = DateTime.now();
      const startDateTime = endDateTime.minus({days: 7});
      const endpoint = buildWindowHistoryEndpoint(windowEntityIds, startDateTime, endDateTime);

      const history = await home.api.sendRequest<HassState[][]>(endpoint);

      for (const statesPerSensor of history) {
        for (const state of statesPerSensor) {
          const entity = home.registry.getEntity(state.entity_id);

          if (
            typeof entity === 'undefined' ||
            typeof entity.area === 'undefined' ||
            !(entity instanceof VentilationWindowSensor)
          ) {
            home.logger.warn(`Could not find window sensor ${state.entity_id} for state...`);
            continue;
          }

          entity.addVentilationEvent(state);
        }
      }
    },
  });
}

/**
 * Construct a generic {@link Home} from `@fklrtw/has` configured for HAIC and mount
 * {@link createIndoorClimateFeature} onto it.
 *
 * @param appConfig - Validated application configuration.
 * @param api - Connected Home Assistant API client.
 * @param parentLogger - Parent Pino logger.
 * @returns {@link IndoorClimateRuntime} holding both the generic `Home` and typed feature handle.
 */
export function createIndoorClimateRuntime(
  appConfig: AppConfig,
  api: API,
  parentLogger: Logger,
): IndoorClimateRuntime {
  const home = new Home(api, parentLogger, {
    registryOptions: {
      virtualEntityPrefix: 'haic_',
      ignoredEntityPrefixes: ['haic_', 'sensor.haic_', 'binary_sensor.haic_', 'sensor.ventilation_recommendation'],
    },
    excludeAreas: appConfig.exclude_rooms,
    onSnapshotLoaded: async (snapshot) => {
      const runningInAppContainer =
        typeof env.SUPERVISOR_TOKEN === 'string' && env.SUPERVISOR_TOKEN.length > 0;

      if (runningInAppContainer) {
        return;
      }

      await mkdir('data', {recursive: true});
      await Promise.all([
        writeFile('data/areas.json', JSON.stringify(snapshot.areas, null, 2)),
        writeFile('data/devices.json', JSON.stringify(snapshot.devices, null, 2)),
        writeFile('data/entities.json', JSON.stringify(snapshot.entities, null, 2)),
        writeFile('data/states.json', JSON.stringify(snapshot.states, null, 2)),
      ]);
    },
  });

  const climate = home.use(createIndoorClimateFeature(appConfig));

  return {home, climate};
}

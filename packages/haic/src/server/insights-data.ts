import type {Entity, HassState, ValueType} from '@fklrtw/has';
import {DateTime} from 'luxon';
import type {IndoorClimateArea, IndoorClimateHome} from '../features/indoor-climate.js';
import {
  entityOf,
  MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS,
  type Signal,
  type TemperatureControlReason,
} from '../signals/index.js';
import {round} from '../util.js';

/**
 * Read the stored value of a callable {@link Signal} facade via `entityOf().untrackedValue`
 * without recording dependencies or triggering recomputation.
 *
 * @param candidate - Signal facade to read, or `null` / `undefined`.
 * @returns Stored untracked value or `null`.
 */
function readUntrackedValue<VALUE_TYPE extends ValueType>(
  candidate: Signal<VALUE_TYPE, Entity<VALUE_TYPE>> | null | undefined,
): VALUE_TYPE | null {
  if (candidate === null || typeof candidate === 'undefined') {
    return null;
  }

  return entityOf(candidate).untrackedValue;
}

/**
 * Supported historical lookback windows (in hours) for `GET /api/insights/history`.
 */
export const ALLOWED_INSIGHTS_HISTORY_HOURS = [24, 72, 168] as const;

/**
 * Minimum open-window duration in minutes required by
 * {@link VentilationNecessityDueToTimeSinceLastVentilation} for an interval to count as
 * a full ventilation event.
 */
export const MINIMUM_VENTILATION_DURATION_MINUTES = 5;

/**
 * Weather states considered favorable for ventilation, matching `WeatherSensor.isGood()`
 * without triggering reactive dependency recording.
 */
const GOOD_WEATHER_STATES = new Set<string>(['clear-night', 'partlycloudy', 'sunny']);

/**
 * Maximum number of points retained per raw timeline series to keep ECharts rendering responsive.
 */
const MAX_TIMELINE_POINTS_PER_SERIES = 600;

/**
 * Window states treated as open/ventilating when reconstructing intervals from HA history.
 */
const OPEN_WINDOW_STATES = new Set<string>(['on', 'open', 'true']);

/**
 * Single sub-factor contribution to an area's `VentilationNecessitySensor`.
 */
export interface InsightsNecessityFactor {
  /**
   * Internal entity identifier of the sub-factor sensor.
   */
  entityId: string;

  /**
   * Normalized factor key (e.g. `carbon_dioxide`, `bad_weather`).
   */
  key: string;

  /**
   * Human-readable short label for charts and legends.
   */
  label: string;

  /**
   * Current untracked numeric value in `[-1, 1]`, or `null` if unavailable.
   */
  value: number | null;
}

/**
 * Completed or ongoing open-window ventilation interval for an area.
 */
export interface InsightsVentilationInterval {
  /**
   * ISO-8601 start timestamp when the first window opened.
   */
  startIso: string;

  /**
   * ISO-8601 end timestamp when the last window closed (or current time if still open).
   */
  endIso: string;

  /**
   * Duration of the interval in minutes, rounded to one decimal place.
   */
  durationMinutes: number;

  /**
   * Whether this interval represents a currently open window.
   */
  isOngoing: boolean;

  /**
   * Whether the interval lasted at least {@link MINIMUM_VENTILATION_DURATION_MINUTES} minutes.
   */
  meetsMinimumDuration: boolean;
}

/**
 * Live heating, schedule, and pre-heat diagnostic state for a single area.
 */
export interface InsightsAreaHeatingLiveSnapshot {
  hasThermostat: boolean;
  thermostatEntityId: string | null;
  thermostatStale: boolean;
  hvacMode: string | null;
  hvacAction: string | null;
  currentPresetMode: string | null;
  targetPresetMode: 'eco' | 'comfort' | 'none';
  activeReason: TemperatureControlReason;
  manualOverrideEndsAtIso: string | null;
  heatingScheduleEntityId: string | null;
  heatingScheduleActive: boolean | null;
  heatingScheduleStale: boolean;
  preheatOffsetEntityId: string | null;
  preheatOffsetMinutes: number | null;
  preheatOffsetStale: boolean;
  preheatWindowStartIso: string | null;
  preheatWindowEndIso: string | null;
  bridgedPreheatIntervals: [number, number][];
  upcomingScheduleIntervals: [number, number][];
}

/**
 * Live air-quality, building-physics, and ventilation state for a single area.
 */
export interface InsightsAreaLiveSnapshot {
  areaId: string;
  areaName: string;
  ventilationNecessity: number | null;
  moldRisk: number | null;
  temperature: number | null;
  targetTemperature: number | null;
  relativeHumidity: number | null;
  absoluteHumidity: number | null;
  dewPointTemperature: number | null;
  wallSurfaceTemperature: number | null;
  condensationMargin: number | null;
  carbonDioxide: number | null;
  isVentilating: boolean;
  minutesSinceLastVentilation: number | null;
  necessityFactors: InsightsNecessityFactor[];
  ventilationIntervals: InsightsVentilationInterval[];
  heating: InsightsAreaHeatingLiveSnapshot;
}

/**
 * Live next-alarm sensor diagnostic snapshot for pre-heat scheduling.
 */
export interface InsightsNextAlarmSnapshot {
  entityId: string | null;
  valueIso: string | null;
  rawState: string | null;
  isStale: boolean;
  isValid: boolean;
}

/**
 * Live outdoor conditions snapshot for the Insights dashboard.
 */
export interface InsightsOutdoorSnapshot {
  temperature: number | null;
  relativeHumidity: number | null;
  absoluteHumidity: number | null;
  dewPointTemperature: number | null;
  weatherState: string | null;
  isGoodWeather: boolean;
  airQualityIndex: number | null;
}

/**
 * Configured thresholds used by Insights gauges, heatmaps, and reference lines.
 */
export interface InsightsThresholdSnapshot {
  carbonDioxideProblem: number;
  carbonDioxideCritical: number;
  relativeHumidityProblem: number;
  relativeHumidityCritical: number;
  indoorTargetTemperature: number;
}

/**
 * Full live snapshot returned by `GET /api/insights/live`.
 */
export interface InsightsLiveSnapshot {
  generatedAt: string;
  thresholds: InsightsThresholdSnapshot;
  outdoor: InsightsOutdoorSnapshot;
  nextAlarm: InsightsNextAlarmSnapshot;
  areas: InsightsAreaLiveSnapshot[];
}

/**
 * Numeric time-series tuple `[timestampMilliseconds, value]`.
 */
export type TimeSeriesPoint = [number, number];

/**
 * Multi-axis room time-series collections for a single area.
 */
export interface AreaHistoryTimeline {
  ventilationNecessity: TimeSeriesPoint[];
  carbonDioxide: TimeSeriesPoint[];
  relativeHumidity: TimeSeriesPoint[];
  absoluteHumidity: TimeSeriesPoint[];
  temperature: TimeSeriesPoint[];
  dewPointTemperature: TimeSeriesPoint[];
  wallSurfaceTemperature: TimeSeriesPoint[];
  moldRisk: TimeSeriesPoint[];
}

/**
 * Aligned necessity sub-factor time series for stacked area visualization.
 */
export interface InsightsDriverTimeSeries {
  key: string;
  label: string;
  points: TimeSeriesPoint[];
}

/**
 * Measured before/after environmental impact of a single open-window session.
 */
export interface VentilationEffectivenessRecord {
  startMs: number;
  endMs: number;
  durationMinutes: number;
  meetsMinimumDuration: boolean;
  carbonDioxideBefore: number | null;
  carbonDioxideAfter: number | null;
  carbonDioxideDelta: number | null;
  absoluteHumidityBefore: number | null;
  absoluteHumidityAfter: number | null;
  absoluteHumidityDelta: number | null;
  temperatureBefore: number | null;
  temperatureAfter: number | null;
  temperatureDelta: number | null;
}

/**
 * Hour-of-day (0..23) × day-of-week (0=Mon..6=Sun) heatmap matrices.
 */
export interface AreaHourlyHeatmaps {
  ventilationNecessity: [number, number, number][];
  carbonDioxide: [number, number, number][];
  relativeHumidity: [number, number, number][];
}

/**
 * Contiguous thermostat preset interval reconstructed from Home Assistant history.
 */
export interface AreaHeatingPresetInterval {
  startMs: number;
  endMs: number;
  presetMode: string;
}

/**
 * Heating, schedule, alarm pre-heat, and thermostat state history for a single area.
 */
export interface AreaHeatingHistoryPayload {
  forecastEndIso: string;
  outdoorTemperature: TimeSeriesPoint[];
  targetTemperature: TimeSeriesPoint[];
  thermostatSetpoint: TimeSeriesPoint[];
  scheduleOnIntervals: [number, number][];
  preheatIntervals: [number, number][];
  bridgedPreheatIntervals: [number, number][];
  alarmTimestamps: number[];
  manualOverrideIntervals: [number, number][];
  presetModeIntervals: AreaHeatingPresetInterval[];
  heatingActiveIntervals: [number, number][];
}

/**
 * Processed historical payload returned by `GET /api/insights/history`.
 */
export interface AreaInsightsHistoryPayload {
  areaId: string;
  areaName: string;
  hours: number;
  startIso: string;
  endIso: string;
  timeline: AreaHistoryTimeline;
  openWindowIntervals: [number, number][];
  necessityDriverSeries: InsightsDriverTimeSeries[];
  ventilationEffectiveness: VentilationEffectivenessRecord[];
  hourlyHeatmap: AreaHourlyHeatmaps;
  heating: AreaHeatingHistoryPayload;
}

/**
 * Map a necessity sub-sensor entity ID to a stable key and human-readable label.
 *
 * @param entityId - Internal HAIC entity ID (e.g. `haic_bedroom_ventilation_necessity_due_to_carbon_dioxide`).
 * @returns Normalized key and display label.
 */
export function describeNecessityFactor(entityId: string): {key: string; label: string} {
  if (entityId.endsWith('_due_to_carbon_dioxide')) {
    return {key: 'carbon_dioxide', label: 'CO₂'};
  }
  if (entityId.endsWith('_due_to_relative_humidity')) {
    return {key: 'relative_humidity', label: 'Relative Humidity'};
  }
  if (entityId.endsWith('_due_to_absolute_humidity')) {
    return {key: 'absolute_humidity', label: 'Absolute Humidity'};
  }
  if (entityId.endsWith('_due_to_time_since_last_ventilation')) {
    return {key: 'time_since_last_ventilation', label: 'Time Since Ventilation'};
  }
  if (entityId.endsWith('_due_to_ventilation_time')) {
    return {key: 'ventilation_time', label: 'Ventilation Time'};
  }
  if (entityId.endsWith('_due_to_target_temperature')) {
    return {key: 'target_temperature', label: 'Target Temperature'};
  }
  if (entityId.endsWith('_due_to_bad_outdoor_air')) {
    return {key: 'bad_outdoor_air', label: 'Bad Outdoor Air'};
  }
  if (entityId.endsWith('_due_to_bad_weather')) {
    return {key: 'bad_weather', label: 'Bad Weather'};
  }
  if (entityId.endsWith('_mold_risk')) {
    return {key: 'mold_risk', label: 'Mold Risk'};
  }
  if (entityId.endsWith('_scheduled_ventilation')) {
    return {key: 'scheduled_ventilation', label: 'Scheduled Ventilation'};
  }

  return {key: entityId, label: entityId};
}

/**
 * Convert a virtual HAIC entity ID into its Home Assistant `sensor.*` entity ID.
 *
 * @param entityId - Internal HAIC entity ID.
 * @returns Full Home Assistant `entity_id`.
 */
export function toHomeAssistantEntityId(entityId: string): string {
  return entityId.includes('.') ? entityId : `sensor.${entityId}`;
}

/**
 * Build a live Insights snapshot from the active {@link Home} instance using
 * `.untrackedValue` on all entities so reactive dependency recording is unaffected.
 *
 * @param home - Active initialized {@link Home} instance.
 * @param referenceTime - Optional reference timestamp (defaults to `DateTime.now()`).
 * @returns Live snapshot ready for JSON serialization.
 */
export function buildInsightsLiveSnapshot(
  home: IndoorClimateHome,
  referenceTime: DateTime = DateTime.now(),
): InsightsLiveSnapshot {
  const weatherState = readUntrackedValue(home.weatherSensor);
  const isGoodWeather = weatherState !== null && GOOD_WEATHER_STATES.has(weatherState);

  const nextAlarmValue = readUntrackedValue(home.nextAlarmSensor);
  const isNextAlarmValid = nextAlarmValue !== null && nextAlarmValue.isValid;
  const nextAlarmSnapshot: InsightsNextAlarmSnapshot = {
    entityId: home.nextAlarmSensor?.id ?? null,
    valueIso: isNextAlarmValid ? (nextAlarmValue.toISO() ?? null) : null,
    rawState: home.nextAlarmSensor?.state.state ?? null,
    isStale: home.nextAlarmSensor?.isStale() ?? false,
    isValid: isNextAlarmValid,
  };

  const upcomingScheduleEnd = referenceTime.plus({hours: 12});

  const areaSnapshots: InsightsAreaLiveSnapshot[] = Array.from(home.areas.values())
    .sort((firstArea, secondArea) => firstArea.name.localeCompare(secondArea.name))
    .map((area) => {
      const wallSurfaceTemperature = readUntrackedValue(area.outerWallsInnerSurfaceTemperatureSensor);
      const dewPointTemperature = readUntrackedValue(area.dewPointTemperatureSensor);
      const condensationMargin =
        wallSurfaceTemperature !== null && dewPointTemperature !== null
          ? round(wallSurfaceTemperature - dewPointTemperature, 2)
          : null;

      const isVentilating = area.windowSensors.some((windowSensor) => Boolean(readUntrackedValue(windowSensor)));
      const lastAggregatedEvent = area.getLastAggregatedVentilationEvent();
      const lastQualifyingInterval = area.getLastVentilationIntervalMatching(
        (interval) => interval.length('minutes') >= MINIMUM_VENTILATION_DURATION_MINUTES,
      );

      let minutesSinceLastVentilation: number | null = null;
      if (isVentilating) {
        minutesSinceLastVentilation = 0;
      } else if (lastQualifyingInterval !== null && lastQualifyingInterval.end !== null) {
        const elapsedMinutes = (referenceTime.valueOf() - lastQualifyingInterval.end.valueOf()) / 60_000;
        minutesSinceLastVentilation = round(Math.max(0, elapsedMinutes), 1);
      }

      const ventilationIntervals: InsightsVentilationInterval[] = area
        .getVentilationIntervals()
        .map((ventilationInterval) => {
          const startIso = ventilationInterval.start?.toISO() ?? referenceTime.toISO() ?? '';
          const endIso = ventilationInterval.end?.toISO() ?? referenceTime.toISO() ?? '';
          const rawDurationMinutes = ventilationInterval.length('minutes');
          return {
            startIso,
            endIso,
            durationMinutes: round(rawDurationMinutes, 1),
            isOngoing: false,
            meetsMinimumDuration: rawDurationMinutes >= MINIMUM_VENTILATION_DURATION_MINUTES,
          };
        });

      if (isVentilating && lastAggregatedEvent !== null && lastAggregatedEvent.value) {
        const ongoingMinutes = Math.max(
          0,
          (referenceTime.valueOf() - lastAggregatedEvent.timestamp.valueOf()) / 60_000,
        );
        ventilationIntervals.push({
          startIso: lastAggregatedEvent.timestamp.toISO() ?? referenceTime.toISO() ?? '',
          endIso: referenceTime.toISO() ?? '',
          durationMinutes: round(ongoingMinutes, 1),
          isOngoing: true,
          meetsMinimumDuration: ongoingMinutes >= MINIMUM_VENTILATION_DURATION_MINUTES,
        });
      }

      const necessityFactors: InsightsNecessityFactor[] = area.ventilationNecessitySensor.sensors.map((factorEntity) => {
        const descriptor = describeNecessityFactor(factorEntity.id);
        return {
          entityId: factorEntity.id,
          key: descriptor.key,
          label: descriptor.label,
          value: readUntrackedValue(factorEntity),
        };
      });

      const mainThermostat = area.temperatureControl?.mainThermostat ?? null;
      const thermostatAttributes = mainThermostat?.state.attributes;
      const hvacAction = typeof thermostatAttributes?.hvacAction === 'string'
        ? thermostatAttributes.hvacAction
        : null;
      const currentPresetMode = typeof thermostatAttributes?.presetMode === 'string'
        ? thermostatAttributes.presetMode
        : null;
      const preheatOffsetMinutes = readUntrackedValue(area.preheatOffsetSensor);

      let preheatWindowStartIso: string | null = null;
      let preheatWindowEndIso: string | null = null;
      if (
        isNextAlarmValid
        && nextAlarmValue !== null
        && preheatOffsetMinutes !== null
        && preheatOffsetMinutes > 0
      ) {
        preheatWindowStartIso = nextAlarmValue.minus({minutes: preheatOffsetMinutes}).toISO() ?? null;
        preheatWindowEndIso = nextAlarmValue.toISO() ?? null;
      }

      const upcomingScheduleIntervals =
        area.heatingSchedule?.getActiveIntervalsBetween(referenceTime, upcomingScheduleEnd) ?? [];
      const referenceTimeMs = referenceTime.valueOf();
      const upcomingScheduleEndMs = upcomingScheduleEnd.valueOf();
      const bridgeScheduleIntervals =
        area.heatingSchedule !== null && typeof area.heatingSchedule.getActiveIntervalsBetween === 'function'
          ? area.heatingSchedule.getActiveIntervalsBetween(
              referenceTime.minus({milliseconds: MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS + 1}),
              upcomingScheduleEnd.plus({milliseconds: MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS + 1}),
            )
          : [];
      const upcomingPreheatIntervals: [number, number][] =
        isNextAlarmValid
        && nextAlarmValue !== null
        && preheatOffsetMinutes !== null
        && preheatOffsetMinutes > 0
          ? [[nextAlarmValue.minus({minutes: preheatOffsetMinutes}).valueOf(), nextAlarmValue.valueOf()]]
          : [];
      const rawBridgedPreheatIntervals = computeBridgedPreheatIntervals(
        upcomingPreheatIntervals,
        bridgeScheduleIntervals,
        referenceTimeMs,
        upcomingScheduleEndMs,
      );

      // Include an active latched post-alarm bridge if `nextAlarmSensor` has already rolled over
      // to tomorrow's alarm or `null` while `TemperatureControl` is holding comfort.
      const activeControlWindow = area.temperatureControl?.activePreheatWindow ?? null;
      if (
        area.temperatureControl?.activeReason === 'preheat'
        && activeControlWindow !== null
        && activeControlWindow.end.valueOf() > referenceTimeMs
      ) {
        const isCoveredByUpcomingAlarm = upcomingPreheatIntervals.some(
          ([startMs, endMs]) => referenceTimeMs >= startMs && referenceTimeMs < endMs,
        );
        if (!isCoveredByUpcomingAlarm) {
          const latchedStartMs = Math.max(referenceTimeMs, activeControlWindow.start.valueOf());
          const latchedEndMs = Math.min(upcomingScheduleEndMs, activeControlWindow.end.valueOf());
          if (latchedEndMs > latchedStartMs) {
            rawBridgedPreheatIntervals.push([latchedStartMs, latchedEndMs]);
          }
        }
      }

      const heatingSnapshot: InsightsAreaHeatingLiveSnapshot = {
        hasThermostat: mainThermostat !== null,
        thermostatEntityId: mainThermostat?.id ?? null,
        thermostatStale: mainThermostat?.isStale() ?? false,
        hvacMode: readUntrackedValue(mainThermostat),
        hvacAction,
        currentPresetMode,
        targetPresetMode: area.temperatureControl?.targetPreset ?? 'eco',
        activeReason: area.temperatureControl?.activeReason ?? 'inactive',
        manualOverrideEndsAtIso: area.temperatureControl?.manualOverrideEndsAt?.toISO() ?? null,
        heatingScheduleEntityId: area.heatingSchedule?.id ?? null,
        heatingScheduleActive: readUntrackedValue(area.heatingSchedule),
        heatingScheduleStale: area.heatingSchedule?.isStale() ?? false,
        preheatOffsetEntityId: area.preheatOffsetSensor?.id ?? null,
        preheatOffsetMinutes,
        preheatOffsetStale: area.preheatOffsetSensor?.isStale() ?? false,
        preheatWindowStartIso,
        preheatWindowEndIso,
        bridgedPreheatIntervals: mergeIntervals(rawBridgedPreheatIntervals),
        upcomingScheduleIntervals,
      };

      return {
        areaId: area.id,
        areaName: area.name,
        ventilationNecessity: readUntrackedValue(area.ventilationNecessitySensor),
        moldRisk: readUntrackedValue(area.moldRiskSensor),
        temperature: readUntrackedValue(area.temperatureSensor),
        targetTemperature: readUntrackedValue(area.targetTemperatureSensor),
        relativeHumidity: readUntrackedValue(area.relativeHumiditySensor),
        absoluteHumidity: readUntrackedValue(area.absoluteHumiditySensor),
        dewPointTemperature,
        wallSurfaceTemperature,
        condensationMargin,
        carbonDioxide: readUntrackedValue(area.carbonDioxideSensor),
        isVentilating,
        minutesSinceLastVentilation,
        necessityFactors,
        ventilationIntervals,
        heating: heatingSnapshot,
      };
    });

  return {
    generatedAt: referenceTime.toISO() ?? new Date().toISOString(),
    thresholds: {
      carbonDioxideProblem: home.appConfig.carbon_dioxide_problem_threshold,
      carbonDioxideCritical: home.appConfig.carbon_dioxide_critical_threshold,
      relativeHumidityProblem: home.appConfig.relative_humidity_problem_threshold,
      relativeHumidityCritical: home.appConfig.relative_humidity_critical_threshold,
      indoorTargetTemperature: home.appConfig.indoor_target_temperature,
    },
    outdoor: {
      temperature: readUntrackedValue(home.outdoorTemperatureSensor),
      relativeHumidity: readUntrackedValue(home.outdoorRelativeHumiditySensor),
      absoluteHumidity: readUntrackedValue(home.outdoorAbsoluteHumiditySensor),
      dewPointTemperature: readUntrackedValue(home.outdoorDewPointTemperatureSensor),
      weatherState,
      isGoodWeather,
      airQualityIndex: readUntrackedValue(home.outdoorAirQualitySensor),
    },
    nextAlarm: nextAlarmSnapshot,
    areas: areaSnapshots,
  };
}

/**
 * Parse a Home Assistant state string into a finite number, returning `null` for
 * non-numeric, `'unknown'`, or `'unavailable'` states.
 *
 * @param rawState - Raw Home Assistant state string.
 * @returns Parsed finite number or `null`.
 */
function parseNumericState(rawState: string | null | undefined): number | null {
  if (typeof rawState !== 'string') {
    return null;
  }

  const normalized = rawState.trim();
  if (normalized.length === 0 || normalized === 'unknown' || normalized === 'unavailable') {
    return null;
  }

  const parsedValue = Number(normalized);
  return Number.isFinite(parsedValue) ? parsedValue : null;
}

/**
 * Extract millisecond timestamp from a Home Assistant history state entry.
 *
 * @param stateEntry - Home Assistant state object from `history/period`.
 * @returns Epoch milliseconds or `null` if missing/invalid.
 */
function parseStateTimestampMs(stateEntry: HassState): number | null {
  const rawTimestamp = stateEntry.last_changed ?? stateEntry.last_updated;
  if (typeof rawTimestamp !== 'string') {
    return null;
  }

  const parsedTimestamp = DateTime.fromISO(rawTimestamp);
  return parsedTimestamp.isValid ? parsedTimestamp.valueOf() : null;
}

/**
 * Downsample a chronological time series to at most `maxPoints` while always
 * preserving the first and last points.
 *
 * @param points - Chronological `[timestampMs, value]` points.
 * @param maxPoints - Maximum output point count.
 * @returns Downsampled array.
 */
function downsampleTimeSeries(points: TimeSeriesPoint[], maxPoints: number): TimeSeriesPoint[] {
  if (points.length <= maxPoints) {
    return points;
  }

  const stepSize = (points.length - 1) / (maxPoints - 1);
  const result: TimeSeriesPoint[] = [];

  for (let index = 0; index < maxPoints; index++) {
    const sourceIndex = Math.round(index * stepSize);
    const point = points[sourceIndex];
    if (point !== undefined) {
      result.push(point);
    }
  }

  return result;
}

/**
 * Reconstruct merged `[startMs, endMs]` open-window intervals across all window sensors
 * of an area from Home Assistant history batches.
 *
 * @param windowEntityIds - Home Assistant window sensor entity IDs belonging to the area.
 * @param statesByEntityId - Map of entity ID to chronological state entries.
 * @param rangeStartMs - Query window start in epoch milliseconds.
 * @param rangeEndMs - Query window end in epoch milliseconds.
 * @returns Merged non-overlapping `[startMs, endMs]` intervals.
 */
function reconstructOpenWindowIntervals(
  windowEntityIds: string[],
  statesByEntityId: Map<string, HassState[]>,
  rangeStartMs: number,
  rangeEndMs: number,
): [number, number][] {
  interface WindowTransitionEvent {
    entityId: string;
    timestampMs: number;
    isOpen: boolean;
  }

  const transitions: WindowTransitionEvent[] = [];

  for (const entityId of windowEntityIds) {
    const entries = statesByEntityId.get(entityId) ?? [];
    for (const entry of entries) {
      const timestampMs = parseStateTimestampMs(entry);
      if (timestampMs === null || typeof entry.state !== 'string') {
        continue;
      }

      const normalizedState = entry.state.trim().toLowerCase();
      if (normalizedState === 'unknown' || normalizedState === 'unavailable') {
        continue;
      }

      transitions.push({
        entityId,
        timestampMs,
        isOpen: OPEN_WINDOW_STATES.has(normalizedState),
      });
    }
  }

  transitions.sort((firstEvent, secondEvent) => firstEvent.timestampMs - secondEvent.timestampMs);

  const openStatesBySensor = new Map<string, boolean>();
  const intervals: [number, number][] = [];
  let activeIntervalStartMs: number | null = null;

  for (const transition of transitions) {
    const clampedTimestampMs = Math.max(rangeStartMs, Math.min(rangeEndMs, transition.timestampMs));
    const wasAnyWindowOpen = Array.from(openStatesBySensor.values()).some(Boolean);
    openStatesBySensor.set(transition.entityId, transition.isOpen);
    const isAnyWindowOpen = Array.from(openStatesBySensor.values()).some(Boolean);

    if (!wasAnyWindowOpen && isAnyWindowOpen) {
      activeIntervalStartMs = clampedTimestampMs;
    } else if (wasAnyWindowOpen && !isAnyWindowOpen && activeIntervalStartMs !== null) {
      if (clampedTimestampMs > activeIntervalStartMs) {
        intervals.push([activeIntervalStartMs, clampedTimestampMs]);
      }
      activeIntervalStartMs = null;
    }
  }

  if (activeIntervalStartMs !== null && rangeEndMs > activeIntervalStartMs) {
    intervals.push([activeIntervalStartMs, rangeEndMs]);
  }

  return intervals;
}

/**
 * Sample a raw step-held time series onto a uniform timestamp grid using the most recent
 * known value at or before each grid timestamp.
 *
 * @param rawPoints - Chronological `[timestampMs, value]` points.
 * @param gridTimestamps - Sorted grid timestamps in epoch milliseconds.
 * @returns Aligned `[timestampMs, value]` points.
 */
function sampleStepSeriesOnGrid(rawPoints: TimeSeriesPoint[], gridTimestamps: number[]): TimeSeriesPoint[] {
  if (rawPoints.length === 0 || gridTimestamps.length === 0) {
    return [];
  }

  const alignedPoints: TimeSeriesPoint[] = [];
  let rawIndex = 0;
  let lastKnownValue: number | null = null;

  for (const gridTimestamp of gridTimestamps) {
    while (rawIndex < rawPoints.length) {
      const candidatePoint = rawPoints[rawIndex];
      if (candidatePoint === undefined || candidatePoint[0] > gridTimestamp) {
        break;
      }
      lastKnownValue = candidatePoint[1];
      rawIndex += 1;
    }

    if (lastKnownValue !== null) {
      alignedPoints.push([gridTimestamp, round(lastKnownValue, 3)]);
    }
  }

  return alignedPoints;
}

/**
 * Return the last recorded numeric value in `points` at or before `targetMs`
 * using step-hold semantics, or `null` if no point exists at or before `targetMs`.
 *
 * @param points - Chronological `[timestampMs, value]` points.
 * @param targetMs - Reference timestamp in epoch milliseconds.
 * @returns Step-held numeric value or `null`.
 */
function findStepHeldSeriesValue(
  points: TimeSeriesPoint[],
  targetMs: number,
): number | null {
  let latestValue: number | null = null;
  for (const point of points) {
    if (point[0] <= targetMs) {
      latestValue = point[1];
    } else {
      break;
    }
  }
  return latestValue;
}

/**
 * Aggregate a numeric time series into `[hourOfDay (0..23), dayOfWeek (0=Mon..6=Sun), average]` cells.
 *
 * @param points - Chronological `[timestampMs, value]` points.
 * @returns Non-empty heatmap cell tuples.
 */
function aggregateHourlyHeatmap(points: TimeSeriesPoint[]): [number, number, number][] {
  const bucketTotals = new Map<string, {hourOfDay: number; dayOfWeek: number; sum: number; count: number}>();

  for (const point of points) {
    const timestamp = DateTime.fromMillis(point[0]);
    if (!timestamp.isValid) {
      continue;
    }

    const hourOfDay = timestamp.hour;
    const dayOfWeek = timestamp.weekday - 1;
    const bucketKey = `${dayOfWeek}-${hourOfDay}`;
    const existingBucket = bucketTotals.get(bucketKey);

    if (existingBucket !== undefined) {
      existingBucket.sum += point[1];
      existingBucket.count += 1;
    } else {
      bucketTotals.set(bucketKey, {
        hourOfDay,
        dayOfWeek,
        sum: point[1],
        count: 1,
      });
    }
  }

  return Array.from(bucketTotals.values()).map((bucket) => [
    bucket.hourOfDay,
    bucket.dayOfWeek,
    round(bucket.sum / bucket.count, 3),
  ]);
}

/**
 * Sort and merge overlapping or immediately adjacent `[startMs, endMs]` intervals.
 *
 * @param intervals - Unsorted `[startMs, endMs]` intervals.
 * @returns Merged non-overlapping intervals in ascending chronological order.
 */
function mergeIntervals(intervals: [number, number][]): [number, number][] {
  const validIntervals = intervals
    .filter(([startMs, endMs]) => Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs)
    .sort((firstInterval, secondInterval) => firstInterval[0] - secondInterval[0]);

  const merged: [number, number][] = [];
  for (const currentInterval of validIntervals) {
    const previousInterval = merged[merged.length - 1];
    if (previousInterval !== undefined && currentInterval[0] <= previousInterval[1]) {
      previousInterval[1] = Math.max(previousInterval[1], currentInterval[1]);
    } else {
      merged.push([currentInterval[0], currentInterval[1]]);
    }
  }

  return merged;
}

/**
 * Compute `[startMs, endMs]` gap intervals (at most {@link MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS},
 * i.e. 1 hour inclusive) where {@link TemperatureControl} bridges heating between an alarm pre-heat
 * window and an adjacent scheduled heating period, clamped to `[rangeStartMs, rangeEndMs]`.
 *
 * @param preheatIntervals - Unclamped `[startMs, endMs]` alarm pre-heat windows.
 * @param scheduleIntervals - Active `[startMs, endMs]` heating schedule intervals.
 * @param rangeStartMs - Inclusive lower bound of the display window in epoch milliseconds.
 * @param rangeEndMs - Inclusive upper bound of the display window in epoch milliseconds.
 * @returns Merged, non-overlapping `[startMs, endMs]` bridged heating intervals.
 */
export function computeBridgedPreheatIntervals(
  preheatIntervals: [number, number][],
  scheduleIntervals: [number, number][],
  rangeStartMs: number,
  rangeEndMs: number,
): [number, number][] {
  const mergedSchedules = mergeIntervals(scheduleIntervals);
  const rawBridgedIntervals: [number, number][] = [];

  for (const [preheatStartMs, preheatEndMs] of preheatIntervals) {
    if (!Number.isFinite(preheatStartMs) || !Number.isFinite(preheatEndMs) || preheatEndMs <= preheatStartMs) {
      continue;
    }

    // Post-preheat gap: find the earliest schedule starting within (preheatEndMs, preheatEndMs + 1h].
    const hasOverlappingScheduleAtEnd = mergedSchedules.some(
      ([scheduleStartMs, scheduleEndMs]) => scheduleStartMs <= preheatEndMs && scheduleEndMs > preheatEndMs,
    );
    if (!hasOverlappingScheduleAtEnd) {
      const nextSchedule = mergedSchedules.find(
        ([scheduleStartMs]) =>
          scheduleStartMs > preheatEndMs
          && scheduleStartMs - preheatEndMs <= MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS,
      );
      if (nextSchedule !== undefined) {
        const clampedStartMs = Math.max(rangeStartMs, preheatEndMs);
        const clampedEndMs = Math.min(rangeEndMs, nextSchedule[0]);
        if (clampedEndMs > clampedStartMs) {
          rawBridgedIntervals.push([clampedStartMs, clampedEndMs]);
        }
      }
    }

    // Pre-preheat gap: find the latest schedule ending within [preheatStartMs - 1h, preheatStartMs).
    const hasOverlappingScheduleAtStart = mergedSchedules.some(
      ([scheduleStartMs, scheduleEndMs]) => scheduleStartMs < preheatStartMs && scheduleEndMs >= preheatStartMs,
    );
    if (!hasOverlappingScheduleAtStart) {
      let previousSchedule: [number, number] | undefined;
      for (const candidateInterval of mergedSchedules) {
        if (
          candidateInterval[1] < preheatStartMs
          && preheatStartMs - candidateInterval[1] <= MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS
        ) {
          previousSchedule = candidateInterval;
        }
      }
      if (previousSchedule !== undefined) {
        const clampedStartMs = Math.max(rangeStartMs, previousSchedule[1]);
        const clampedEndMs = Math.min(rangeEndMs, preheatStartMs);
        if (clampedEndMs > clampedStartMs) {
          rawBridgedIntervals.push([clampedStartMs, clampedEndMs]);
        }
      }
    }
  }

  return mergeIntervals(rawBridgedIntervals);
}

/**
 * Reconstruct `[startMs, endMs]` intervals where a Home Assistant boolean/schedule entity
 * was in an active (`on` / `true`) state within `[rangeStartMs, rangeEndMs]`.
 *
 * @param entries - Historical state entries for the entity.
 * @param rangeStartMs - Query window start in epoch milliseconds.
 * @param rangeEndMs - Query window end in epoch milliseconds.
 * @returns Merged `[startMs, endMs]` active intervals.
 */
function reconstructBooleanOnIntervals(
  entries: HassState[],
  rangeStartMs: number,
  rangeEndMs: number,
): [number, number][] {
  const transitions: Array<{timestampMs: number; isActive: boolean}> = [];

  for (const entry of entries) {
    const timestampMs = parseStateTimestampMs(entry);
    if (timestampMs === null || typeof entry.state !== 'string') {
      continue;
    }

    const normalizedState = entry.state.trim().toLowerCase();
    if (normalizedState === 'unknown' || normalizedState === 'unavailable') {
      continue;
    }

    transitions.push({
      timestampMs,
      isActive: normalizedState === 'on' || normalizedState === 'true',
    });
  }

  transitions.sort((firstEvent, secondEvent) => firstEvent.timestampMs - secondEvent.timestampMs);

  const intervals: [number, number][] = [];
  let activeStartMs: number | null = null;

  for (const transition of transitions) {
    const clampedTimestampMs = Math.max(rangeStartMs, Math.min(rangeEndMs, transition.timestampMs));
    if (transition.isActive && activeStartMs === null) {
      activeStartMs = clampedTimestampMs;
    } else if (!transition.isActive && activeStartMs !== null) {
      if (clampedTimestampMs > activeStartMs) {
        intervals.push([activeStartMs, clampedTimestampMs]);
      }
      activeStartMs = null;
    }
  }

  if (activeStartMs !== null && rangeEndMs > activeStartMs) {
    intervals.push([activeStartMs, rangeEndMs]);
  }

  return mergeIntervals(intervals);
}

/**
 * Reconstruct thermostat setpoint series, preset-mode intervals, manual-override intervals,
 * and active-heating (`hvac_action === 'heating'`) intervals from full-attribute thermostat history.
 *
 * @param thermostatHistoryStates - Chronological or unsorted thermostat `HassState` entries.
 * @param rangeStartMs - Query window start in epoch milliseconds.
 * @param rangeEndMs - Query window end in epoch milliseconds.
 */
function reconstructThermostatHistory(
  thermostatHistoryStates: HassState[],
  rangeStartMs: number,
  rangeEndMs: number,
): {
  thermostatSetpoint: TimeSeriesPoint[];
  presetModeIntervals: AreaHeatingPresetInterval[];
  manualOverrideIntervals: [number, number][];
  heatingActiveIntervals: [number, number][];
} {
  const sortedEntries = thermostatHistoryStates
    .map((entry) => ({
      entry,
      timestampMs: parseStateTimestampMs(entry),
    }))
    .filter((item): item is {entry: HassState; timestampMs: number} => item.timestampMs !== null)
    .sort((firstItem, secondItem) => firstItem.timestampMs - secondItem.timestampMs);

  const thermostatSetpoint: TimeSeriesPoint[] = [];
  const presetModeIntervals: AreaHeatingPresetInterval[] = [];
  const manualOverrideIntervals: [number, number][] = [];
  const heatingActiveIntervals: [number, number][] = [];

  let activePresetMode: string | null = null;
  let activePresetStartMs: number | null = null;
  let activeHeatingStartMs: number | null = null;

  for (const {entry, timestampMs} of sortedEntries) {
    const attributes = (entry.attributes ?? {}) as Record<string, unknown>;
    const rawTemperature = attributes.temperature;
    if (typeof rawTemperature === 'number' && Number.isFinite(rawTemperature)) {
      thermostatSetpoint.push([timestampMs, rawTemperature]);
    } else if (typeof rawTemperature === 'string') {
      const parsedTemperature = parseNumericState(rawTemperature);
      if (parsedTemperature !== null) {
        thermostatSetpoint.push([timestampMs, parsedTemperature]);
      }
    }

    const clampedTimestampMs = Math.max(rangeStartMs, Math.min(rangeEndMs, timestampMs));

    const rawPresetMode = attributes.preset_mode ?? attributes.presetMode;
    if (typeof rawPresetMode === 'string' && rawPresetMode.length > 0) {
      if (activePresetMode !== rawPresetMode) {
        if (activePresetMode !== null && activePresetStartMs !== null && clampedTimestampMs > activePresetStartMs) {
          presetModeIntervals.push({
            startMs: activePresetStartMs,
            endMs: clampedTimestampMs,
            presetMode: activePresetMode,
          });
          if (activePresetMode === 'none') {
            manualOverrideIntervals.push([activePresetStartMs, clampedTimestampMs]);
          }
        }
        activePresetMode = rawPresetMode;
        activePresetStartMs = clampedTimestampMs;
      }
    }

    const rawHvacAction = attributes.hvac_action ?? attributes.hvacAction;
    if (typeof rawHvacAction === 'string') {
      const isHeatingNow = rawHvacAction === 'heating';
      if (isHeatingNow && activeHeatingStartMs === null) {
        activeHeatingStartMs = clampedTimestampMs;
      } else if (!isHeatingNow && activeHeatingStartMs !== null) {
        if (clampedTimestampMs > activeHeatingStartMs) {
          heatingActiveIntervals.push([activeHeatingStartMs, clampedTimestampMs]);
        }
        activeHeatingStartMs = null;
      }
    }
  }

  if (activePresetMode !== null && activePresetStartMs !== null && rangeEndMs > activePresetStartMs) {
    presetModeIntervals.push({
      startMs: activePresetStartMs,
      endMs: rangeEndMs,
      presetMode: activePresetMode,
    });
    if (activePresetMode === 'none') {
      manualOverrideIntervals.push([activePresetStartMs, rangeEndMs]);
    }
  }

  if (activeHeatingStartMs !== null && rangeEndMs > activeHeatingStartMs) {
    heatingActiveIntervals.push([activeHeatingStartMs, rangeEndMs]);
  }

  return {
    thermostatSetpoint: downsampleTimeSeries(thermostatSetpoint, MAX_TIMELINE_POINTS_PER_SERIES),
    presetModeIntervals,
    manualOverrideIntervals: mergeIntervals(manualOverrideIntervals),
    heatingActiveIntervals: mergeIntervals(heatingActiveIntervals),
  };
}

/**
 * Transform raw Home Assistant `history/period` batches into chart-ready series,
 * open-window intervals, driver stacks, effectiveness deltas, hourly heatmaps,
 * and heating/pre-heat timeline diagnostics.
 *
 * Handles Home Assistant's `minimal_response` format where only the first state object
 * in each entity batch is guaranteed to include `entity_id`.
 *
 * @param area - Target {@link Area} instance.
 * @param rawHistoryBatches - Response array returned by `GET /api/history/period/...`.
 * @param startDateTime - Start of the queried period.
 * @param endDateTime - End of the queried period.
 * @param hours - Lookback duration in hours.
 * @param thermostatHistoryStates - Optional full-attribute history entries for the area's main thermostat.
 * @returns Structured {@link AreaInsightsHistoryPayload}.
 */
export function buildAreaInsightsHistoryFromStates(
  area: IndoorClimateArea,
  rawHistoryBatches: HassState[][],
  startDateTime: DateTime,
  endDateTime: DateTime,
  hours: number,
  thermostatHistoryStates: HassState[] = [],
): AreaInsightsHistoryPayload {
  const statesByEntityId = new Map<string, HassState[]>();

  for (const statesPerEntity of rawHistoryBatches) {
    const firstEntry = statesPerEntity[0];
    if (firstEntry === undefined || typeof firstEntry.entity_id !== 'string') {
      continue;
    }

    statesByEntityId.set(firstEntry.entity_id, statesPerEntity);
  }

  const extractNumericSeries = (entityId: string | null): TimeSeriesPoint[] => {
    if (entityId === null) {
      return [];
    }

    const entries = statesByEntityId.get(entityId) ?? [];
    const numericPoints: TimeSeriesPoint[] = [];

    for (const entry of entries) {
      const timestampMs = parseStateTimestampMs(entry);
      const numericValue = parseNumericState(entry.state);

      if (timestampMs !== null && numericValue !== null) {
        numericPoints.push([timestampMs, numericValue]);
      }
    }

    numericPoints.sort((firstPoint, secondPoint) => firstPoint[0] - secondPoint[0]);
    return numericPoints;
  };

  const rawVentilationNecessity = extractNumericSeries(toHomeAssistantEntityId(area.ventilationNecessitySensor.id));
  const rawCarbonDioxide = extractNumericSeries(area.carbonDioxideSensor?.id ?? null);
  const rawRelativeHumidity = extractNumericSeries(area.relativeHumiditySensor?.id ?? null);
  const rawAbsoluteHumidity = extractNumericSeries(
    area.absoluteHumiditySensor ? toHomeAssistantEntityId(area.absoluteHumiditySensor.id) : null,
  );
  const rawTemperature = extractNumericSeries(area.temperatureSensor?.id ?? null);
  const rawDewPointTemperature = extractNumericSeries(
    area.dewPointTemperatureSensor ? toHomeAssistantEntityId(area.dewPointTemperatureSensor.id) : null,
  );
  const rawWallSurfaceTemperature = extractNumericSeries(
    area.outerWallsInnerSurfaceTemperatureSensor
      ? toHomeAssistantEntityId(area.outerWallsInnerSurfaceTemperatureSensor.id)
      : null,
  );
  const rawMoldRisk = extractNumericSeries(
    area.moldRiskSensor ? toHomeAssistantEntityId(area.moldRiskSensor.id) : null,
  );
  const rawOutdoorTemperature = extractNumericSeries(area.home?.outdoorTemperatureSensor?.id ?? null);
  const rawTargetTemperature = extractNumericSeries(
    area.targetTemperatureSensor ? toHomeAssistantEntityId(area.targetTemperatureSensor.id) : null,
  );
  const rawPreheatOffset = extractNumericSeries(area.preheatOffsetSensor?.id ?? null);

  const rangeStartMs = startDateTime.valueOf();
  const rangeEndMs = endDateTime.valueOf();
  const forecastEndDateTime = endDateTime.plus({hours: 6});
  const forecastEndMs = forecastEndDateTime.valueOf();

  const historicalScheduleIntervals = (area.heatingSchedule ?? null) !== null
    ? reconstructBooleanOnIntervals(
        statesByEntityId.get(area.heatingSchedule!.id) ?? [],
        rangeStartMs,
        rangeEndMs,
      )
    : [];
  const upcomingScheduleIntervals = area.heatingSchedule?.getActiveIntervalsBetween?.(endDateTime, forecastEndDateTime) ?? [];
  const scheduleOnIntervals = mergeIntervals([...historicalScheduleIntervals, ...upcomingScheduleIntervals]);

  const alarmTimestampSet = new Set<number>();
  const nextAlarmSensor = area.home?.nextAlarmSensor ?? null;
  if (nextAlarmSensor !== null) {
    const alarmEntries = statesByEntityId.get(nextAlarmSensor.id) ?? [];
    for (const entry of alarmEntries) {
      if (typeof entry.state !== 'string') {
        continue;
      }
      const parsedAlarm = DateTime.fromISO(entry.state.trim());
      if (parsedAlarm.isValid) {
        alarmTimestampSet.add(parsedAlarm.valueOf());
      }
    }
    const liveAlarm = readUntrackedValue(nextAlarmSensor);
    if (liveAlarm !== null && liveAlarm.isValid) {
      alarmTimestampSet.add(liveAlarm.valueOf());
    }
  }

  const alarmTimestamps = Array.from(alarmTimestampSet)
    .filter((alarmMs) => alarmMs >= rangeStartMs && alarmMs <= forecastEndMs)
    .sort((firstMs, secondMs) => firstMs - secondMs);

  const rawPreheatIntervals: [number, number][] = [];
  const unclampedPreheatIntervals: [number, number][] = [];
  const fallbackOffsetMinutes = readUntrackedValue(area.preheatOffsetSensor);
  for (const alarmMs of alarmTimestampSet) {
    const offsetMinutes = findStepHeldSeriesValue(rawPreheatOffset, alarmMs) ?? fallbackOffsetMinutes;
    if (offsetMinutes === null || offsetMinutes <= 0) {
      continue;
    }

    const preheatStartMs = alarmMs - offsetMinutes * 60_000;
    unclampedPreheatIntervals.push([preheatStartMs, alarmMs]);
    const clampedStartMs = Math.max(rangeStartMs, preheatStartMs);
    const clampedEndMs = Math.min(forecastEndMs, alarmMs);
    if (clampedEndMs > clampedStartMs) {
      rawPreheatIntervals.push([clampedStartMs, clampedEndMs]);
    }
  }
  const preheatIntervals = mergeIntervals(rawPreheatIntervals);

  const extendedUpcomingScheduleIntervals =
    area.heatingSchedule?.getActiveIntervalsBetween?.(
      endDateTime,
      forecastEndDateTime.plus({milliseconds: MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS + 1}),
    ) ?? [];
  const scheduleIntervalsForBridging = mergeIntervals([
    ...historicalScheduleIntervals,
    ...extendedUpcomingScheduleIntervals,
  ]);
  const bridgedPreheatIntervals = computeBridgedPreheatIntervals(
    mergeIntervals(unclampedPreheatIntervals),
    scheduleIntervalsForBridging,
    rangeStartMs,
    forecastEndMs,
  );

  const thermostatHistory = reconstructThermostatHistory(thermostatHistoryStates, rangeStartMs, rangeEndMs);

  const openWindowIntervals = reconstructOpenWindowIntervals(
    area.windowSensors.map((windowSensor) => windowSensor.id),
    statesByEntityId,
    rangeStartMs,
    rangeEndMs,
  );

  const bucketMinutes = hours <= 24 ? 15 : hours <= 72 ? 30 : 60;
  const bucketMilliseconds = bucketMinutes * 60_000;
  const gridTimestamps: number[] = [];
  for (let cursorMs = rangeStartMs; cursorMs <= rangeEndMs; cursorMs += bucketMilliseconds) {
    gridTimestamps.push(cursorMs);
  }

  const necessityDriverSeries: InsightsDriverTimeSeries[] = area.ventilationNecessitySensor.sensors
    .map((factorEntity) => {
      const descriptor = describeNecessityFactor(factorEntity.id);
      const rawFactorPoints = extractNumericSeries(toHomeAssistantEntityId(factorEntity.id));
      return {
        key: descriptor.key,
        label: descriptor.label,
        points: sampleStepSeriesOnGrid(rawFactorPoints, gridTimestamps),
      };
    })
    .filter((driverSeries) => driverSeries.points.length > 0);

  const postCloseSettlingWindowMs = 10 * 60_000;
  const ventilationEffectiveness: VentilationEffectivenessRecord[] = openWindowIntervals
    .map(([startMs, endMs]) => {
      const rawDurationMinutes = (endMs - startMs) / 60_000;
      const durationMinutes = round(rawDurationMinutes, 1);
      if (durationMinutes < 1) {
        return null;
      }

      const afterLookupMs = endMs + postCloseSettlingWindowMs;

      const carbonDioxideBefore = findStepHeldSeriesValue(rawCarbonDioxide, startMs);
      const carbonDioxideAfter = findStepHeldSeriesValue(rawCarbonDioxide, afterLookupMs);

      const absoluteHumidityBefore = findStepHeldSeriesValue(rawAbsoluteHumidity, startMs);
      const absoluteHumidityAfter = findStepHeldSeriesValue(rawAbsoluteHumidity, afterLookupMs);

      const temperatureBefore = findStepHeldSeriesValue(rawTemperature, startMs);
      const temperatureAfter = findStepHeldSeriesValue(rawTemperature, afterLookupMs);

      return {
        startMs,
        endMs,
        durationMinutes,
        meetsMinimumDuration: rawDurationMinutes >= MINIMUM_VENTILATION_DURATION_MINUTES,
        carbonDioxideBefore: carbonDioxideBefore !== null ? round(carbonDioxideBefore, 1) : null,
        carbonDioxideAfter: carbonDioxideAfter !== null ? round(carbonDioxideAfter, 1) : null,
        carbonDioxideDelta:
          carbonDioxideBefore !== null && carbonDioxideAfter !== null
            ? round(carbonDioxideAfter - carbonDioxideBefore, 1)
            : null,
        absoluteHumidityBefore: absoluteHumidityBefore !== null ? round(absoluteHumidityBefore, 2) : null,
        absoluteHumidityAfter: absoluteHumidityAfter !== null ? round(absoluteHumidityAfter, 2) : null,
        absoluteHumidityDelta:
          absoluteHumidityBefore !== null && absoluteHumidityAfter !== null
            ? round(absoluteHumidityAfter - absoluteHumidityBefore, 2)
            : null,
        temperatureBefore: temperatureBefore !== null ? round(temperatureBefore, 2) : null,
        temperatureAfter: temperatureAfter !== null ? round(temperatureAfter, 2) : null,
        temperatureDelta:
          temperatureBefore !== null && temperatureAfter !== null
            ? round(temperatureAfter - temperatureBefore, 2)
            : null,
      };
    })
    .filter((record): record is VentilationEffectivenessRecord => record !== null);

  return {
    areaId: area.id,
    areaName: area.name,
    hours,
    startIso: startDateTime.toISO() ?? '',
    endIso: endDateTime.toISO() ?? '',
    timeline: {
      ventilationNecessity: downsampleTimeSeries(rawVentilationNecessity, MAX_TIMELINE_POINTS_PER_SERIES),
      carbonDioxide: downsampleTimeSeries(rawCarbonDioxide, MAX_TIMELINE_POINTS_PER_SERIES),
      relativeHumidity: downsampleTimeSeries(rawRelativeHumidity, MAX_TIMELINE_POINTS_PER_SERIES),
      absoluteHumidity: downsampleTimeSeries(rawAbsoluteHumidity, MAX_TIMELINE_POINTS_PER_SERIES),
      temperature: downsampleTimeSeries(rawTemperature, MAX_TIMELINE_POINTS_PER_SERIES),
      dewPointTemperature: downsampleTimeSeries(rawDewPointTemperature, MAX_TIMELINE_POINTS_PER_SERIES),
      wallSurfaceTemperature: downsampleTimeSeries(rawWallSurfaceTemperature, MAX_TIMELINE_POINTS_PER_SERIES),
      moldRisk: downsampleTimeSeries(rawMoldRisk, MAX_TIMELINE_POINTS_PER_SERIES),
    },
    openWindowIntervals,
    necessityDriverSeries,
    ventilationEffectiveness,
    hourlyHeatmap: {
      ventilationNecessity: aggregateHourlyHeatmap(rawVentilationNecessity),
      carbonDioxide: aggregateHourlyHeatmap(rawCarbonDioxide),
      relativeHumidity: aggregateHourlyHeatmap(rawRelativeHumidity),
    },
    heating: {
      forecastEndIso: forecastEndDateTime.toISO() ?? '',
      outdoorTemperature: downsampleTimeSeries(rawOutdoorTemperature, MAX_TIMELINE_POINTS_PER_SERIES),
      targetTemperature: downsampleTimeSeries(rawTargetTemperature, MAX_TIMELINE_POINTS_PER_SERIES),
      thermostatSetpoint: thermostatHistory.thermostatSetpoint,
      scheduleOnIntervals,
      preheatIntervals,
      bridgedPreheatIntervals,
      alarmTimestamps,
      manualOverrideIntervals: thermostatHistory.manualOverrideIntervals,
      presetModeIntervals: thermostatHistory.presetModeIntervals,
      heatingActiveIntervals: thermostatHistory.heatingActiveIntervals,
    },
  };
}

/**
 * Short-lived per-Home cache entry for processed area history payloads.
 */
interface CachedAreaHistoryEntry {
  expiresAtMilliseconds: number;
  payload: AreaInsightsHistoryPayload;
}

/**
 * Cache time-to-live (30 seconds) for `fetchAreaInsightsHistory` so rapid room/range
 * toggling reuses recent Recorder results without re-querying Home Assistant.
 */
const INSIGHTS_HISTORY_CACHE_TTL_MILLISECONDS = 30_000;

/**
 * Per-`Home` history cache keyed by `${areaId}:${hours}`. Using a `WeakMap` ensures
 * cached entries are automatically discarded when `Home` is replaced during hot-reload.
 */
const areaHistoryCacheByHome = new WeakMap<IndoorClimateHome, Map<string, CachedAreaHistoryEntry>>();

/**
 * Query Home Assistant Recorder history for a single area in one batched `history/period`
 * request via {@link API.sendInteractiveRequest} and return processed chart-ready data.
 *
 * Uses a short-lived per-`Home` cache (30s) and honors `signal` so cancelled browser
 * requests abort upstream fetches immediately without blocking the background API queue.
 *
 * @param home - Active initialized {@link Home} instance.
 * @param areaId - Target Home Assistant `area_id`.
 * @param hours - Lookback window in hours (`24`, `72`, or `168`).
 * @param signal - Optional `AbortSignal` to cancel the upstream Home Assistant query.
 * @returns Processed {@link AreaInsightsHistoryPayload}, or `null` if the area does not exist.
 */
export async function fetchAreaInsightsHistory(
  home: IndoorClimateHome,
  areaId: string,
  hours: number,
  signal?: AbortSignal,
): Promise<AreaInsightsHistoryPayload | null> {
  const area = home.areas.get(areaId);
  if (typeof area === 'undefined') {
    return null;
  }

  let homeCache = areaHistoryCacheByHome.get(home);
  if (typeof homeCache === 'undefined') {
    homeCache = new Map<string, CachedAreaHistoryEntry>();
    areaHistoryCacheByHome.set(home, homeCache);
  }

  const cacheKey = `${areaId}:${hours}`;
  const cachedEntry = homeCache.get(cacheKey);
  if (typeof cachedEntry !== 'undefined' && Date.now() < cachedEntry.expiresAtMilliseconds) {
    return cachedEntry.payload;
  }

  const endDateTime = DateTime.now();
  const startDateTime = endDateTime.minus({hours});

  const candidateEntityIds: (string | null)[] = [
    toHomeAssistantEntityId(area.ventilationNecessitySensor.id),
    area.temperatureSensor?.id ?? null,
    area.relativeHumiditySensor?.id ?? null,
    area.carbonDioxideSensor?.id ?? null,
    area.absoluteHumiditySensor ? toHomeAssistantEntityId(area.absoluteHumiditySensor.id) : null,
    area.dewPointTemperatureSensor ? toHomeAssistantEntityId(area.dewPointTemperatureSensor.id) : null,
    area.outerWallsInnerSurfaceTemperatureSensor
      ? toHomeAssistantEntityId(area.outerWallsInnerSurfaceTemperatureSensor.id)
      : null,
    area.moldRiskSensor ? toHomeAssistantEntityId(area.moldRiskSensor.id) : null,
    area.heatingSchedule?.id ?? null,
    area.preheatOffsetSensor?.id ?? null,
    area.home?.nextAlarmSensor?.id ?? null,
    area.home?.outdoorTemperatureSensor?.id ?? null,
    area.targetTemperatureSensor ? toHomeAssistantEntityId(area.targetTemperatureSensor.id) : null,
    ...area.windowSensors.map((windowSensor) => windowSensor.id),
    ...area.ventilationNecessitySensor.sensors.map((factorEntity) => toHomeAssistantEntityId(factorEntity.id)),
  ];

  const uniqueEntityIds = Array.from(
    new Set(candidateEntityIds.filter((entityId): entityId is string => entityId !== null && entityId.length > 0)),
  );

  const startIso = startDateTime.toISO() ?? '';
  const endIso = endDateTime.toISO() ?? '';
  const endpoint =
    `history/period/${encodeURIComponent(startIso)}` +
    `?end_time=${encodeURIComponent(endIso)}` +
    `&filter_entity_id=${encodeURIComponent(uniqueEntityIds.join(','))}` +
    `&minimal_response&no_attributes`;

  const mainThermostatId = area.temperatureControl?.mainThermostat?.id ?? null;
  const thermostatEndpoint = mainThermostatId !== null
    ? `history/period/${encodeURIComponent(startIso)}` +
      `?end_time=${encodeURIComponent(endIso)}` +
      `&filter_entity_id=${encodeURIComponent(mainThermostatId)}`
    : null;

  const [rawHistoryBatches, rawThermostatBatches] = await Promise.all([
    home.api.sendInteractiveRequest<HassState[][]>(endpoint, {signal}),
    thermostatEndpoint !== null
      ? home.api.sendInteractiveRequest<HassState[][]>(thermostatEndpoint, {signal}).catch(() => [] as HassState[][])
      : Promise.resolve([] as HassState[][]),
  ]);

  const thermostatHistoryStates = Array.isArray(rawThermostatBatches) && Array.isArray(rawThermostatBatches[0])
    ? rawThermostatBatches[0]
    : [];

  const payload = buildAreaInsightsHistoryFromStates(
    area,
    Array.isArray(rawHistoryBatches) ? rawHistoryBatches : [],
    startDateTime,
    endDateTime,
    hours,
    thermostatHistoryStates,
  );

  homeCache.set(cacheKey, {
    expiresAtMilliseconds: Date.now() + INSIGHTS_HISTORY_CACHE_TTL_MILLISECONDS,
    payload,
  });

  return payload;
}

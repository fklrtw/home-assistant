import {
  currentEntityContext,
  effect,
  type EffectRef,
  type EightBit,
  type EntityIdentityOptions,
  entityOf,
  type LightSignal,
  type RGBColor,
  type ScheduleSignal,
  type Signal,
  type ThermostatSignal,
  type TimeSignal,
  trigger,
  untracked,
} from '@fklrtw/has';
import chroma from 'chroma-js';
import {DateTime} from 'luxon';
import {clamp} from '../../util.js';

/**
 * Dead-zone threshold around zero where no ventilation notification light is shown.
 */
const VENTILATION_DEAD_ZONE_THRESHOLD = 0.25;

/**
 * Minimum light brightness (20% of 255) used at the edge of the dead zone.
 */
const MINIMUM_NOTIFICATION_BRIGHTNESS = 51;

/**
 * Maximum light brightness at full ventilation necessity magnitude.
 */
const MAXIMUM_NOTIFICATION_BRIGHTNESS = 255;

/**
 * Color scale for positive ventilation necessity ("open window"): yellow -> red.
 */
const OPEN_WINDOW_COLOR_SCALE = chroma.scale(['yellow', 'red']).mode('lab');

/**
 * Color scale for negative ventilation necessity ("close window"): cyan -> blue.
 */
const CLOSE_WINDOW_COLOR_SCALE = chroma.scale(['cyan', 'blue']).mode('lab');

/**
 * Desired state produced by {@link computeVentilationNotificationLightState}.
 */
export interface LightTargetState {
  /** Whether the light should be turned on (`true`) or off (`false`). */
  on: boolean;
  /** Desired brightness (`0..255`). A value of `0` turns the light off. */
  brightness?: EightBit;
  /** Desired RGB color tuple `[red, green, blue]`. */
  rgbColor?: RGBColor;
  /** Optional transition duration in seconds passed to Home Assistant's `light.turn_on`. */
  transition?: number;
}

/**
 * Maximum gap (1 hour, inclusive) between an alarm pre-heat window and an adjacent scheduled
 * heating period across which {@link temperatureControl} keeps the thermostat in `'comfort'` mode.
 */
export const MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS = 60 * 60 * 1000;

/**
 * Diagnostic reason explaining why {@link temperatureControl} selected its current target preset.
 */
export type TemperatureControlReason =
  | 'inactive'
  | 'manual_override'
  | 'preheat'
  | 'schedule'
  | 'eco';

/**
 * Compute the desired notification light state from an area's ventilation necessity,
 * current window-open status, and whether notifications are currently allowed by schedule.
 *
 * @param ventilationNecessity - Current ventilation necessity in `[-1, 1]`, or `null`.
 * @param isVentilating - Whether at least one window in the area is currently open.
 * @param transitionSeconds - Transition duration in seconds for `light.turn_on`.
 * @param notificationsAllowed - Whether notifications are currently allowed (defaults to `true`).
 * @returns Computed {@link LightTargetState} or `null`.
 */
export function computeVentilationNotificationLightState(
  ventilationNecessity: number | null,
  isVentilating: boolean,
  transitionSeconds: number = 1,
  notificationsAllowed: boolean = true,
): LightTargetState | null {
  if (!notificationsAllowed) {
    return {on: false};
  }

  if (ventilationNecessity === null) {
    return null;
  }

  const clampedNecessity = clamp(-1, ventilationNecessity, 1);
  const absoluteMagnitude = Math.abs(clampedNecessity);

  if (absoluteMagnitude < VENTILATION_DEAD_ZONE_THRESHOLD) {
    return {on: false};
  }

  if (clampedNecessity < 0 && !isVentilating) {
    return {on: false};
  }

  const normalizedIntensity =
    (absoluteMagnitude - VENTILATION_DEAD_ZONE_THRESHOLD) / (1 - VENTILATION_DEAD_ZONE_THRESHOLD);

  const brightness = clamp(
    0,
    Math.round(
      MINIMUM_NOTIFICATION_BRIGHTNESS +
        normalizedIntensity * (MAXIMUM_NOTIFICATION_BRIGHTNESS - MINIMUM_NOTIFICATION_BRIGHTNESS),
    ),
    255,
  ) as EightBit;

  const colorScale = clampedNecessity > 0 ? OPEN_WINDOW_COLOR_SCALE : CLOSE_WINDOW_COLOR_SCALE;
  const [redChannel, greenChannel, blueChannel] = colorScale(normalizedIntensity).rgb();

  const rgbColor: RGBColor = [
    clamp(0, Math.round(redChannel), 255) as EightBit,
    clamp(0, Math.round(greenChannel), 255) as EightBit,
    clamp(0, Math.round(blueChannel), 255) as EightBit,
  ];

  return {
    on: true,
    brightness,
    rgbColor,
    transition: transitionSeconds,
  };
}

/**
 * Grace period (60 seconds) before the scheduled alarm timestamp during which an active
 * post-preheat bridge survives an early `next_alarm` sensor rollover between `#time` ticks.
 */
const ALARM_ROLLOVER_GRACE_MILLISECONDS = 60 * 1000;

/**
 * Compare two notification light target states for equality across `on`, `brightness`, and `rgbColor`.
 */
function isSameTargetState(leftState: LightTargetState | null, rightState: LightTargetState): boolean {
  if (leftState === null) {
    return false;
  }

  return (
    leftState.on === rightState.on &&
    leftState.brightness === rightState.brightness &&
    leftState.rgbColor?.[0] === rightState.rgbColor?.[0] &&
    leftState.rgbColor?.[1] === rightState.rgbColor?.[1] &&
    leftState.rgbColor?.[2] === rightState.rgbColor?.[2]
  );
}

/**
 * Compute the effective pre-heat window for an upcoming alarm, extending it across
 * any gap of at most {@link MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS} (1 hour) to an
 * adjacent scheduled heating period before `baseStart` or after `baseEnd`.
 *
 * @param nextAlarmTime - Valid upcoming alarm timestamp.
 * @param preheatOffsetMinutes - Positive pre-heat lead time in minutes.
 * @param heatingSchedule - Area heating schedule signal, or `null` when unavailable.
 * @returns Effective `{start, alarmTime, end}` pre-heat window.
 */
export function computeEffectivePreheatWindow(
  nextAlarmTime: DateTime,
  preheatOffsetMinutes: number,
  heatingSchedule: ScheduleSignal | null,
): {start: DateTime; alarmTime: DateTime; end: DateTime} {
  const baseStart = nextAlarmTime.minus({minutes: preheatOffsetMinutes});
  const baseEnd = nextAlarmTime;
  let effectiveStart = baseStart;
  let effectiveEnd = baseEnd;

  if (heatingSchedule !== null && typeof heatingSchedule.getActiveIntervalsBetween === 'function') {
    // Post-preheat bridge: query +1ms past the 1-hour boundary because getActiveIntervalsBetween
    // excludes zero-length intersections (e.g. a schedule starting at exactly baseEnd + 1 hour).
    const upcomingScheduleIntervals = heatingSchedule.getActiveIntervalsBetween(
      baseEnd,
      baseEnd.plus({milliseconds: MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS + 1}),
    );
    const firstUpcomingInterval = upcomingScheduleIntervals[0];

    if (firstUpcomingInterval !== undefined) {
      const gapAfterPreheatMilliseconds = firstUpcomingInterval[0] - baseEnd.valueOf();
      if (gapAfterPreheatMilliseconds > 0 && gapAfterPreheatMilliseconds <= MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS) {
        effectiveEnd = DateTime.fromMillis(firstUpcomingInterval[0], {zone: baseEnd.zone});
      }
    }

    // Pre-preheat bridge: query +1ms before the 1-hour lookback boundary for the same reason,
    // keeping comfort active between a recently ended schedule period and pre-heat start.
    const precedingScheduleIntervals = heatingSchedule.getActiveIntervalsBetween(
      baseStart.minus({milliseconds: MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS + 1}),
      baseStart,
    );
    const lastPrecedingInterval = precedingScheduleIntervals[precedingScheduleIntervals.length - 1];

    if (lastPrecedingInterval !== undefined) {
      const gapBeforePreheatMilliseconds = baseStart.valueOf() - lastPrecedingInterval[1];
      if (gapBeforePreheatMilliseconds > 0 && gapBeforePreheatMilliseconds <= MAXIMUM_PREHEAT_SCHEDULE_GAP_MILLISECONDS) {
        effectiveStart = DateTime.fromMillis(lastPrecedingInterval[1], {zone: baseStart.zone});
      }
    }
  }

  return {
    start: effectiveStart,
    alarmTime: baseEnd,
    end: effectiveEnd,
  };
}

/**
 * Create a debounced voice-announcement trigger monitoring an area's ventilation necessity.
 *
 * Uses edge-triggered {@link trigger} semantics: `when` is tracked and `then` runs
 * untracked only on rising edges after `debounceTimeMilliseconds` elapses.
 *
 * @param inputs - Necessity signal, comparison predicate, threshold, debounce ms, message, and sender callback.
 * @param options - Identity options (`id`, `friendlyName`).
 * @returns Frozen {@link EffectRef} handle exposing `destroy()`.
 */
export function ventilationNecessityAnnouncement(
  inputs: {
    ventilationNecessity: Signal<number>;
    operation: (left: number, right: number) => boolean;
    operatorName?: string;
    threshold: number;
    debounceTimeMilliseconds: number;
    announcement: string;
    sendAnnouncement: (message: string) => Promise<boolean>;
  },
  options: EntityIdentityOptions,
): EffectRef<boolean> {
  const {logger} = currentEntityContext();
  const controlLogger = logger.child({name: 'ventilation-necessity-announcement'});

  const staticAttributes: Record<string, unknown> = {
    threshold: inputs.threshold,
    debounce_seconds: inputs.debounceTimeMilliseconds / 1000,
    ...(typeof inputs.operatorName === 'string' ? {operator: inputs.operatorName} : {}),
  };

  return trigger({
    when: () => {
      const ventilationNecessityValue = inputs.ventilationNecessity();
      return ventilationNecessityValue !== null && inputs.operation(ventilationNecessityValue, inputs.threshold);
    },
    then: () => {
      void inputs.sendAnnouncement(inputs.announcement).catch((error: unknown) => {
        controlLogger.error({error}, `Failed to send voice announcement for trigger ${options.id}.`);
      });
    },
    debounceTime: inputs.debounceTimeMilliseconds,
  }, {
    ...options,
    icon: (isTriggered) => (isTriggered === true ? 'mdi:bullhorn' : 'mdi:bullhorn-outline'),
    attributes: staticAttributes,
  });
}

/**
 * Create an {@link effect}-based notification light controller that synchronizes
 * an area's notification light with ventilation necessity, window state, and
 * the optional notification schedule.
 *
 * Deduplication state lives inside the effect closure. Defaults to a `2000` ms
 * `minimumLatency` to prevent flickering light calls.
 *
 * @param inputs - Upstream signals and notification light facade.
 * @param options - Identity options and optional `minimumLatency` (default `2000` ms).
 * @returns Frozen {@link EffectRef} handle exposing `destroy()`.
 */
export function notificationLightControl(
  inputs: {
    ventilationNecessity: Signal<number>;
    isVentilating: () => boolean;
    notificationSchedule: ScheduleSignal | null;
    notificationLight: LightSignal | null;
  },
  options: EntityIdentityOptions & {minimumLatency?: number},
): EffectRef<DateTime> {
  const {logger} = currentEntityContext();
  const controlLogger = logger.child({name: 'notification-light-control'});
  let lastAppliedState: LightTargetState | null = null;

  return effect(() => {
    // Read all upstream values up front so Registry records every dependency consistently
    // even when notifications are currently disallowed or the schedule is uninitialized.
    const ventilationNecessityValue = inputs.ventilationNecessity();
    const isVentilatingValue = inputs.isVentilating();
    const notificationScheduleState = inputs.notificationSchedule !== null
      ? inputs.notificationSchedule()
      : true;

    if (notificationScheduleState === null) {
      return;
    }

    const nextTargetState = computeVentilationNotificationLightState(
      ventilationNecessityValue,
      isVentilatingValue,
      1,
      notificationScheduleState,
    );

    if (inputs.notificationLight === null || nextTargetState === null) {
      return;
    }

    if (isSameTargetState(lastAppliedState, nextTargetState)) {
      return;
    }

    lastAppliedState = nextTargetState;

    const targetLight = inputs.notificationLight;

    untracked(() => {
      if (!nextTargetState.on || nextTargetState.brightness === 0) {
        void targetLight.turnOff().catch((error: unknown) => {
          controlLogger.error({error}, `Failed to turn off notification light ${targetLight.id}.`);
        });
        return;
      }

      if (typeof nextTargetState.brightness !== 'undefined') {
        targetLight.setBrightness(nextTargetState.brightness);
      }

      if (typeof nextTargetState.rgbColor !== 'undefined') {
        targetLight.setRGBColor(nextTargetState.rgbColor);
      }

      void targetLight.turnOn(nextTargetState.transition).catch((error: unknown) => {
        controlLogger.error({error}, `Failed to turn on notification light ${targetLight.id}.`);
      });
    });
  }, {
    id: options.id,
    friendlyName: options.friendlyName,
    minimumLatency: options.minimumLatency ?? 2000,
    icon: () => (lastAppliedState?.on ? 'mdi:lightbulb-on-outline' : 'mdi:lightbulb-off-outline'),
    attributes: () => ({
      light_on: lastAppliedState?.on ?? false,
      brightness: lastAppliedState?.brightness ?? null,
      rgb_color: lastAppliedState?.rgbColor ?? null,
      notification_light: inputs.notificationLight?.id ?? null,
    }),
  });
}

/**
 * Typed handle returned by {@link temperatureControl}, exposing diagnostic state
 * consumed by Insights and tests alongside the {@link EffectRef} lifecycle handle.
 */
export type TemperatureControlRef = EffectRef<DateTime> & {
  /** Primary `versatile_thermostat` entity controlled for the area, or `null` if none exists. */
  mainThermostat: ThermostatSignal | null;
  /** Target thermostat preset mode selected by the most recent evaluation. */
  readonly targetPreset: 'eco' | 'comfort' | 'none';
  /** Diagnostic reason explaining why {@link targetPreset} was chosen. */
  readonly activeReason: TemperatureControlReason;
  /** Timestamp when the current 1-hour manual override timer expires, or `null`. */
  readonly manualOverrideEndsAt: DateTime | null;
  /** Currently active `{start, end}` pre-heat (or bridged) window, or `null`. */
  readonly activePreheatWindow: {start: DateTime; end: DateTime} | null;
  /** Active 1-hour manual override timer handle, or `null`. */
  readonly resetTimeout: NodeJS.Timeout | null;
};

/**
 * Create an {@link effect}-based thermostat preset controller managing `'eco'`,
 * `'comfort'`, and `'none'` modes from heating schedule, alarm pre-heat windows
 * (with `<= 1 hour` gap bridging), and 1-hour manual overrides.
 *
 * All upstream dependencies are read unconditionally at the start of the effect
 * so the dependency graph matches the baseline snapshot identically.
 *
 * @param inputs - Area thermostats, schedules, time, alarm, and preheat offset signals.
 * @param options - Identity options (`id`, `friendlyName`).
 * @returns Frozen {@link TemperatureControlRef} handle.
 */
export function temperatureControl(
  inputs: {
    thermostats: readonly ThermostatSignal[];
    getHeatingSchedule: () => ScheduleSignal | null;
    timeSensor: TimeSignal;
    nextAlarmSensor: Signal<DateTime> | null;
    getPreheatOffsetSensor: () => Signal<number> | null;
  },
  options: EntityIdentityOptions,
): TemperatureControlRef {
  const {registry, logger} = currentEntityContext();
  const controlLogger = logger.child({name: 'temperature-control'});

  let mainThermostat: ThermostatSignal | null = null;
  let manualOverrideEndsAt: DateTime | null = null;
  let resetTimeout: NodeJS.Timeout | null = null;
  let targetPreset: 'eco' | 'comfort' | 'none' = 'eco';
  let activeReason: TemperatureControlReason = 'inactive';
  let activePreheatWindow: {start: DateTime; end: DateTime} | null = null;
  let pendingPresetMode: 'eco' | 'comfort' | 'none' | null = null;
  let bridgedPreheatWindow: {start: DateTime; alarmTime: DateTime; end: DateTime} | null = null;

  for (const candidateThermostat of inputs.thermostats) {
    if (candidateThermostat.platform === 'versatile_thermostat') {
      mainThermostat = candidateThermostat;
    }
  }

  if (
    mainThermostat === null
    || !Array.isArray(mainThermostat.state.attributes.presetModes)
    || !mainThermostat.state.attributes.presetModes.includes('none')
    || !mainThermostat.state.attributes.presetModes.includes('eco')
    || !mainThermostat.state.attributes.presetModes.includes('comfort')
  ) {
    controlLogger.warn(`Temperature control ${options.id} is ineffective, because main thermostat is missing required features.`);
  }

  const resolveActivePreheatWindow = (
    currentTime: DateTime | null,
    nextAlarmTime: DateTime | null,
    preheatOffsetMinutes: number | null,
    heatingSchedule: ScheduleSignal | null,
    heatingScheduleActive: boolean,
  ): {start: DateTime; end: DateTime} | null => {
    if (
      currentTime !== null
      && nextAlarmTime !== null
      && nextAlarmTime.isValid
      && preheatOffsetMinutes !== null
      && preheatOffsetMinutes > 0
    ) {
      const effectiveWindow = computeEffectivePreheatWindow(
        nextAlarmTime,
        preheatOffsetMinutes,
        heatingSchedule,
      );

      if (currentTime >= effectiveWindow.start && currentTime < effectiveWindow.end) {
        if (effectiveWindow.end > effectiveWindow.alarmTime) {
          bridgedPreheatWindow = effectiveWindow;
        } else {
          bridgedPreheatWindow = null;
        }

        return {
          start: effectiveWindow.start,
          end: effectiveWindow.end,
        };
      }
    }

    if (bridgedPreheatWindow !== null) {
      if (
        heatingScheduleActive
        || currentTime === null
        || currentTime >= bridgedPreheatWindow.end
      ) {
        bridgedPreheatWindow = null;
      } else if (
        currentTime >= bridgedPreheatWindow.alarmTime.minus({milliseconds: ALARM_ROLLOVER_GRACE_MILLISECONDS})
      ) {
        return {
          start: bridgedPreheatWindow.start,
          end: bridgedPreheatWindow.end,
        };
      } else {
        bridgedPreheatWindow = null;
      }
    }

    return null;
  };

  const applyPresetMode = (): void => {
    if (mainThermostat === null) {
      return;
    }

    const thermostatToUpdate = mainThermostat;
    const requestedPresetMode = targetPreset;

    if (
      thermostatToUpdate.state.attributes.presetMode === requestedPresetMode
      || pendingPresetMode === requestedPresetMode
    ) {
      return;
    }

    pendingPresetMode = requestedPresetMode;

    Promise.resolve(
      registry.api.callService('climate', 'set_preset_mode', {
        preset_mode: requestedPresetMode,
      }, {
        entity_id: thermostatToUpdate.id,
      }),
    ).then(() => {
      if (mainThermostat === thermostatToUpdate) {
        thermostatToUpdate.state.attributes.presetMode = requestedPresetMode;
      }

      if (pendingPresetMode === requestedPresetMode) {
        pendingPresetMode = null;
      }
    }).catch((error: unknown) => {
      controlLogger.warn(
        {error},
        `Failed to set preset mode '${requestedPresetMode}' on ${thermostatToUpdate.id}; will retry on next update.`,
      );

      if (pendingPresetMode === requestedPresetMode) {
        pendingPresetMode = null;
      }
    });
  };

  const clearOverrideTimer = (): void => {
    if (resetTimeout !== null) {
      clearTimeout(resetTimeout);
      resetTimeout = null;
    }
  };

  const effectRef = effect(() => {
    const heatingSchedule = inputs.getHeatingSchedule();
    const preheatOffsetSensor = inputs.getPreheatOffsetSensor();

    // Read all upstream reactive dependencies unconditionally so Registry never drops
    // `timeSensor`, `nextAlarmSensor`, or `preheatOffsetSensor` due to short-circuiting.
    const thermostatMode = mainThermostat !== null ? mainThermostat() : null;
    const heatingScheduleActive = heatingSchedule !== null ? heatingSchedule() : null;
    const currentTime = inputs.timeSensor();
    const nextAlarmTime = inputs.nextAlarmSensor !== null ? inputs.nextAlarmSensor() : null;
    const preheatOffsetMinutes = preheatOffsetSensor !== null ? preheatOffsetSensor() : null;

    // Priority 1: Inactive until both thermostat and heating schedule have valid states.
    if (
      mainThermostat === null
      || thermostatMode === null
      || heatingSchedule === null
      || heatingScheduleActive === null
    ) {
      activeReason = 'inactive';
      activePreheatWindow = null;
      bridgedPreheatWindow = null;
      return;
    }

    // Priority 2: Preserve manual override (`presetMode === 'none'`) for 1 hour before resuming automation.
    if (mainThermostat.state.attributes.presetMode === 'none') {
      activeReason = 'manual_override';
      activePreheatWindow = null;
      bridgedPreheatWindow = null;

      if (targetPreset !== 'none') {
        const manualOverrideStart = DateTime.now();
        manualOverrideEndsAt = manualOverrideStart.plus({hours: 1});
        controlLogger.warn(`Starting manual override timer for ${mainThermostat.id}...`);
        targetPreset = 'none';

        clearOverrideTimer();
        resetTimeout = setTimeout(() => {
          resetTimeout = null;
          manualOverrideEndsAt = null;

          const latestHeatingSchedule = inputs.getHeatingSchedule();
          const latestPreheatOffsetSensor = inputs.getPreheatOffsetSensor();
          const untrackedNow = entityOf(inputs.timeSensor).untrackedValue ?? DateTime.now();
          const untrackedAlarm = inputs.nextAlarmSensor !== null ? entityOf(inputs.nextAlarmSensor).untrackedValue : null;
          const untrackedOffset = latestPreheatOffsetSensor !== null ? entityOf(latestPreheatOffsetSensor).untrackedValue : null;
          const scheduleActive = latestHeatingSchedule !== null ? Boolean(entityOf(latestHeatingSchedule).untrackedValue) : false;
          const preheatWindow = resolveActivePreheatWindow(
            untrackedNow,
            untrackedAlarm,
            untrackedOffset,
            latestHeatingSchedule,
            scheduleActive,
          );

          if (preheatWindow !== null) {
            targetPreset = 'comfort';
            activeReason = 'preheat';
            activePreheatWindow = preheatWindow;
          } else {
            targetPreset = scheduleActive ? 'comfort' : 'eco';
            activeReason = scheduleActive ? 'schedule' : 'eco';
            activePreheatWindow = null;
          }

          applyPresetMode();
        }, 60 * 60 * 1000);
      }

      if (thermostatMode === 'heat') {
        applyPresetMode();
      }
      return;
    }

    // Cancel any lingering manual-override timer once the thermostat leaves `'none'`.
    clearOverrideTimer();
    manualOverrideEndsAt = null;

    // Priority 3: Active alarm pre-heat window (including <= 1h bridges to/from scheduled heating).
    const resolvedPreheatWindow = resolveActivePreheatWindow(
      currentTime,
      nextAlarmTime,
      preheatOffsetMinutes,
      heatingSchedule,
      heatingScheduleActive,
    );

    if (resolvedPreheatWindow !== null) {
      targetPreset = 'comfort';
      activeReason = 'preheat';
      activePreheatWindow = resolvedPreheatWindow;
    } else {
      // Priority 4 & 5: Follow the area's heating schedule (`comfort`) or fall back to `eco`.
      activePreheatWindow = null;
      targetPreset = heatingScheduleActive ? 'comfort' : 'eco';
      activeReason = heatingScheduleActive ? 'schedule' : 'eco';
    }

    if (thermostatMode === 'heat') {
      applyPresetMode();
    }
  }, {
    id: options.id,
    friendlyName: options.friendlyName,
    onDestroy: clearOverrideTimer,
    icon: () => {
      if (activeReason === 'inactive') {
        return 'mdi:thermostat-off';
      }
      if (targetPreset === 'comfort') {
        return 'mdi:fire';
      }
      if (targetPreset === 'eco') {
        return 'mdi:leaf';
      }
      return 'mdi:hand-back-right-outline';
    },
    attributes: () => ({
      target_preset: targetPreset,
      active_reason: activeReason,
      main_thermostat: mainThermostat?.id ?? null,
      manual_override_ends_at: manualOverrideEndsAt?.toISO() ?? null,
      active_preheat_window_start: activePreheatWindow?.start.toISO() ?? null,
      active_preheat_window_end: activePreheatWindow?.end.toISO() ?? null,
    }),
  });

  // Build mutable diagnostic facade by copying descriptors onto a thin wrapper around effectRef.
  const controlRef = (() => effectRef()) as unknown as TemperatureControlRef;
  Object.defineProperties(controlRef, Object.getOwnPropertyDescriptors(effectRef));
  Object.defineProperties(controlRef, {
    mainThermostat: {
      get: () => mainThermostat,
      set: (nextThermostat: ThermostatSignal | null) => {
        mainThermostat = nextThermostat;
      },
      enumerable: true,
      configurable: false,
    },
    targetPreset: {
      get: () => targetPreset,
      enumerable: true,
      configurable: false,
    },
    activeReason: {
      get: () => activeReason,
      enumerable: true,
      configurable: false,
    },
    manualOverrideEndsAt: {
      get: () => manualOverrideEndsAt,
      enumerable: true,
      configurable: false,
    },
    activePreheatWindow: {
      get: () => activePreheatWindow,
      enumerable: true,
      configurable: false,
    },
    resetTimeout: {
      get: () => resetTimeout,
      enumerable: true,
      configurable: false,
    },
  });

  return Object.freeze(controlRef);
}

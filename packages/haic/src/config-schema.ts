import type {
  AnnouncementTriggerConfig,
  AnnouncementTriggerOperator,
  AppConfig,
  RoomOverrideConfig,
} from './config.js';

/**
 * Classification of how a configuration change is applied at runtime:
 * - `'reactive'`: updates internal `#config_*` entities in-place so only affected computed entities recompute.
 * - `'structural'`: changes which areas or root sensors exist and requires a clean `Home` re-initialization.
 * - `'api'`: takes effect immediately on the next `API` queue operation without touching `Home`.
 */
export type ConfigReloadMode = 'reactive' | 'structural' | 'api';

/**
 * Logical UI section grouping for configuration options.
 */
export type ConfigSection = 'sensors' | 'thermal' | 'thresholds' | 'rooms' | 'notifications' | 'advanced';

/**
 * UI control kind rendered for a configuration field.
 */
export type ConfigInputType =
  | 'sensor'
  | 'weather'
  | 'script'
  | 'schedule'
  | 'number'
  | 'integer'
  | 'room-list'
  | 'room-overrides'
  | 'announcement-triggers';

/**
 * Metadata describing a single {@link AppConfig} field for validation, reload routing, and UI rendering.
 */
export interface ConfigFieldMetadata {
  /**
   * Configuration key matching `config.yaml` and {@link AppConfig}.
   */
  key: keyof AppConfig;

  /**
   * How changing this field is applied at runtime.
   */
  reloadMode: ConfigReloadMode;

  /**
   * Settings UI section containing this field.
   */
  section: ConfigSection;

  /**
   * Human-readable field label.
   */
  label: string;

  /**
   * Explanatory description shown beneath or beside the control.
   */
  description: string;

  /**
   * Input widget kind for the Settings UI.
   */
  inputType: ConfigInputType;

  /**
   * Whether a non-null value is required.
   */
  required: boolean;

  /**
   * Preferred Home Assistant `device_class` when filtering sensor dropdowns.
   */
  optionalDeviceClass?: 'temperature' | 'humidity' | 'aqi' | 'timestamp';

  /**
   * Inclusive minimum value for numeric/integer fields.
   */
  min?: number;

  /**
   * Inclusive maximum value for numeric/integer fields.
   */
  max?: number;

  /**
   * Suggested HTML input step size for numeric fields.
   */
  step?: number;

  /**
   * Display unit suffix (for example `'°C'` or `'ppm'`).
   */
  unit?: string;

  /**
   * Required Home Assistant entity ID prefix for entity-picker fields.
   */
  entityPrefix?: 'sensor.' | 'weather.' | 'script.' | 'schedule.';

  /**
   * Optional summary label for a collapsible monospaced hint block in the Settings UI.
   */
  codeHintSummary?: string;

  /**
   * Optional monospaced code or YAML specification hint rendered beneath the field description.
   */
  codeHint?: string;
}

/**
 * Result returned by {@link validateAppConfig}.
 */
export type AppConfigValidationResult =
  | {
    valid: true;
    config: AppConfig;
  }
  | {
    valid: false;
    errors: Record<string, string>;
  };

/**
 * Result returned by {@link diffAppConfig} summarizing which keys changed and which reload path is needed.
 */
export interface AppConfigDiff {
  /**
   * All configuration keys whose values changed between the previous and next configurations.
   */
  changedKeys: (keyof AppConfig)[];

  /**
   * True when at least one `'structural'` key changed, requiring a full `Home` teardown and re-init.
   */
  requiresStructuralReload: boolean;

  /**
   * True when at least one `'reactive'` key changed.
   */
  requiresReactiveUpdate: boolean;

  /**
   * True when at least one `'api'` key changed.
   */
  requiresApiUpdate: boolean;
}

/**
 * Compile-time exhaustive metadata map for every key in {@link AppConfig}.
 *
 * Keeping this keyed by `keyof AppConfig` ensures TypeScript fails to compile
 * whenever a new option is added without classifying its `reloadMode`, validation
 * bounds, and UI metadata.
 */
export const CONFIG_FIELD_METADATA: Record<keyof AppConfig, ConfigFieldMetadata> = {
  outdoor_temperature_sensor: {
    key: 'outdoor_temperature_sensor',
    reloadMode: 'structural',
    section: 'sensors',
    label: 'Outdoor temperature sensor',
    description: 'Sensor to get the outdoor temperature from (can be a virtual sensor from a weather integration).',
    inputType: 'sensor',
    required: true,
    optionalDeviceClass: 'temperature',
    entityPrefix: 'sensor.',
  },
  outdoor_relative_humidity_sensor: {
    key: 'outdoor_relative_humidity_sensor',
    reloadMode: 'structural',
    section: 'sensors',
    label: 'Outdoor relative humidity sensor',
    description: 'Sensor to get the outdoor relative humidity from (can be a virtual sensor from a weather integration).',
    inputType: 'sensor',
    required: true,
    optionalDeviceClass: 'humidity',
    entityPrefix: 'sensor.',
  },
  weather_sensor: {
    key: 'weather_sensor',
    reloadMode: 'structural',
    section: 'sensors',
    label: 'Weather sensor (optional)',
    description: 'Weather entity used to evaluate bad-weather ventilation penalties.',
    inputType: 'weather',
    required: false,
    entityPrefix: 'weather.',
  },
  outdoor_air_quality_index_sensor: {
    key: 'outdoor_air_quality_index_sensor',
    reloadMode: 'structural',
    section: 'sensors',
    label: 'Outdoor air quality index sensor (optional)',
    description: 'Sensor providing the current outdoor air quality index.',
    inputType: 'sensor',
    required: false,
    optionalDeviceClass: 'aqi',
    entityPrefix: 'sensor.',
  },
  next_alarm_sensor: {
    key: 'next_alarm_sensor',
    reloadMode: 'structural',
    section: 'sensors',
    label: 'Next alarm sensor (optional)',
    description: 'Timestamp sensor providing the next wake-up alarm time, used to preheat rooms before waking up.',
    inputType: 'sensor',
    required: false,
    optionalDeviceClass: 'timestamp',
    entityPrefix: 'sensor.',
  },
  indoor_target_temperature: {
    key: 'indoor_target_temperature',
    reloadMode: 'reactive',
    section: 'thermal',
    label: 'Indoor target temperature',
    description: 'Fallback indoor target temperature when no thermostat or room override specifies one.',
    inputType: 'integer',
    required: true,
    min: 0,
    max: 50,
    step: 1,
    unit: '°C',
  },
  thermal_resistance: {
    key: 'thermal_resistance',
    reloadMode: 'reactive',
    section: 'thermal',
    label: 'Thermal resistance (R_si)',
    description: 'Interior surface thermal resistance of exterior walls.',
    inputType: 'number',
    required: true,
    min: 0,
    max: 1,
    step: 0.01,
    unit: 'm²K/W',
  },
  thermal_transmittance: {
    key: 'thermal_transmittance',
    reloadMode: 'reactive',
    section: 'thermal',
    label: 'Thermal transmittance (U-value)',
    description: 'Default thermal transmittance of exterior walls unless overridden per room.',
    inputType: 'number',
    required: true,
    min: 0,
    max: 5,
    step: 0.1,
    unit: 'W/(m²K)',
  },
  carbon_dioxide_problem_threshold: {
    key: 'carbon_dioxide_problem_threshold',
    reloadMode: 'reactive',
    section: 'thresholds',
    label: 'CO₂ problem threshold',
    description: 'Carbon dioxide concentration where ventilation necessity starts increasing.',
    inputType: 'integer',
    required: true,
    min: 500,
    max: 1000,
    step: 10,
    unit: 'ppm',
  },
  carbon_dioxide_critical_threshold: {
    key: 'carbon_dioxide_critical_threshold',
    reloadMode: 'reactive',
    section: 'thresholds',
    label: 'CO₂ critical threshold',
    description: 'Carbon dioxide concentration corresponding to maximum ventilation necessity.',
    inputType: 'integer',
    required: true,
    min: 1000,
    max: 2000,
    step: 10,
    unit: 'ppm',
  },
  relative_humidity_problem_threshold: {
    key: 'relative_humidity_problem_threshold',
    reloadMode: 'reactive',
    section: 'thresholds',
    label: 'Relative humidity problem threshold',
    description: 'Relative humidity where ventilation necessity starts increasing.',
    inputType: 'integer',
    required: true,
    min: 50,
    max: 70,
    step: 1,
    unit: '%',
  },
  relative_humidity_critical_threshold: {
    key: 'relative_humidity_critical_threshold',
    reloadMode: 'reactive',
    section: 'thresholds',
    label: 'Relative humidity critical threshold',
    description: 'Relative humidity corresponding to maximum ventilation necessity.',
    inputType: 'integer',
    required: true,
    min: 70,
    max: 90,
    step: 1,
    unit: '%',
  },
  minimum_ventilation_duration: {
    key: 'minimum_ventilation_duration',
    reloadMode: 'reactive',
    section: 'thresholds',
    label: 'Minimum ventilation duration',
    description: 'Minimum open-window duration required for a ventilation interval to count as proper ventilation.',
    inputType: 'integer',
    required: true,
    min: 1,
    max: 60,
    step: 1,
    unit: 'min',
  },
  ventilation_recency_inhibition_hours: {
    key: 'ventilation_recency_inhibition_hours',
    reloadMode: 'reactive',
    section: 'thresholds',
    label: 'Ventilation recency inhibition',
    description: 'Hours after proper ventilation during which recency inhibition rises from -1 to 0.',
    inputType: 'integer',
    required: true,
    min: 0,
    max: 24,
    step: 1,
    unit: 'h',
  },
  ventilation_enforcement_hours: {
    key: 'ventilation_enforcement_hours',
    reloadMode: 'reactive',
    section: 'thresholds',
    label: 'Ventilation enforcement interval',
    description: 'Hours after proper ventilation at which staleness urgency reaches +1.',
    inputType: 'integer',
    required: true,
    min: 1,
    max: 168,
    step: 1,
    unit: 'h',
  },
  exclude_rooms: {
    key: 'exclude_rooms',
    reloadMode: 'structural',
    section: 'rooms',
    label: 'Excluded rooms',
    description: 'Home Assistant area IDs excluded from ventilation monitoring and recommendations.',
    inputType: 'room-list',
    required: true,
  },
  rooms_unaffected_by_bad_weather: {
    key: 'rooms_unaffected_by_bad_weather',
    reloadMode: 'reactive',
    section: 'rooms',
    label: 'Rooms unaffected by bad weather',
    description: 'Areas where bad outdoor weather does not suppress ventilation recommendations.',
    inputType: 'room-list',
    required: true,
  },
  room_overrides: {
    key: 'room_overrides',
    reloadMode: 'reactive',
    section: 'rooms',
    label: 'Per-room overrides',
    description: 'Optional room-specific thermal transmittance and target temperature overrides.',
    inputType: 'room-overrides',
    required: true,
  },
  notification_script: {
    key: 'notification_script',
    reloadMode: 'api',
    section: 'notifications',
    label: 'Notification script (optional)',
    description:
      'Home Assistant script entity called for voice announcements. Leave empty to disable voice announcements. Parameter names cannot be enforced automatically; ensure your script accepts the fields shown below.',
    inputType: 'script',
    required: false,
    entityPrefix: 'script.',
    codeHintSummary: 'Expected script parameters',
    codeHint: [
      'fields:',
      '  send_push:',
      '    description: Whether to send a push notification (always false from HAIC)',
      '    selector:',
      '      boolean: {}',
      '  send_voice_announcement:',
      '    description: Whether to send a voice announcement (always true from HAIC)',
      '    selector:',
      '      boolean: {}',
      '  voice_announcement_message:',
      '    description: Announcement text spoken on the target media player',
      '    selector:',
      '      text: {}',
      '  voice_announcement_target:',
      '    description: Target object such as { entity_id: "media_player.example" }',
      '    selector:',
      '      object: {}',
    ].join('\n'),
  },
  notification_schedule: {
    key: 'notification_schedule',
    reloadMode: 'structural',
    section: 'notifications',
    label: 'Notification schedule (optional)',
    description:
      'Home Assistant schedule during which notification lights are allowed to turn on. Outside active schedule periods, notification lights are turned off. Leave empty to allow notification lights at all times.',
    inputType: 'schedule',
    required: false,
    entityPrefix: 'schedule.',
  },
  notification_cooldown: {
    key: 'notification_cooldown',
    reloadMode: 'api',
    section: 'notifications',
    label: 'Notification cooldown',
    description: 'Minimum number of minutes between two voice announcements in the same room. Set to 0 to disable cooldown.',
    inputType: 'integer',
    required: true,
    min: 0,
    max: 1440,
    step: 1,
    unit: 'min',
  },
  announcement_triggers: {
    key: 'announcement_triggers',
    reloadMode: 'structural',
    section: 'notifications',
    label: 'Announcement triggers',
    description:
      'Ventilation necessity triggers that fire voice announcements after holding past their threshold for the configured debounce duration.',
    inputType: 'announcement-triggers',
    required: true,
  },
  api_minimum_queue_delay: {
    key: 'api_minimum_queue_delay',
    reloadMode: 'api',
    section: 'advanced',
    label: 'API minimum queue delay',
    description: 'Minimum delay in milliseconds between consecutive Home Assistant API requests.',
    inputType: 'integer',
    required: true,
    min: 0,
    max: 5000,
    step: 50,
    unit: 'ms',
  },
};

/**
 * Validate a numeric value against schema bounds and optional integer constraint.
 *
 * @param rawValue - Candidate value from the configuration payload.
 * @param minimum - Inclusive lower bound.
 * @param maximum - Inclusive upper bound.
 * @param requireInteger - Whether the number must be an integer (`int(...)` in Supervisor schema).
 * @returns An error message string if invalid, or `null` if valid.
 */
function validateNumericRange(
  rawValue: unknown,
  minimum: number,
  maximum: number,
  requireInteger: boolean,
): string | null {
  if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
    return 'Must be a valid number.';
  }

  if (requireInteger && !Number.isInteger(rawValue)) {
    return 'Must be a whole integer.';
  }

  if (rawValue < minimum || rawValue > maximum) {
    return `Must be between ${minimum} and ${maximum}.`;
  }

  return null;
}

/**
 * Validate an array of room/area identifier strings.
 *
 * @param rawValue - Candidate array value.
 * @returns Deduplicated, trimmed string array or an error message.
 */
function validateRoomIdArray(rawValue: unknown): {valid: true; values: string[]} | {valid: false; error: string} {
  if (!Array.isArray(rawValue)) {
    return {valid: false, error: 'Must be an array of area IDs.'};
  }

  const normalizedIdentifiers: string[] = [];
  const seenIdentifiers = new Set<string>();

  for (let index = 0; index < rawValue.length; index++) {
    const entry = rawValue[index];

    if (typeof entry !== 'string' || entry.trim().length === 0) {
      return {valid: false, error: `Entry at index ${index} must be a non-empty string.`};
    }

    const trimmedIdentifier = entry.trim();

    if (!seenIdentifiers.has(trimmedIdentifier)) {
      seenIdentifiers.add(trimmedIdentifier);
      normalizedIdentifiers.push(trimmedIdentifier);
    }
  }

  return {valid: true, values: normalizedIdentifiers};
}

/**
 * Validate an optional nullable Home Assistant entity ID against a required domain prefix.
 *
 * Empty strings or whitespace-only values are normalized to `null`.
 *
 * @param rawValue - Candidate value from the configuration payload.
 * @param entityPrefix - Required Home Assistant entity ID prefix (e.g. `'script.'`).
 * @param entityKindLabel - Human-readable entity kind for error messages (e.g. `'script'`).
 * @returns Normalized entity ID (`null` or trimmed string) or a validation error message.
 */
function validateOptionalEntityId(
  rawValue: unknown,
  entityPrefix: 'sensor.' | 'weather.' | 'script.' | 'schedule.',
  entityKindLabel: string,
): {valid: true; value: null | string} | {valid: false; error: string} {
  if (rawValue === null || typeof rawValue === 'undefined') {
    return {valid: true, value: null};
  }

  if (typeof rawValue !== 'string') {
    return {valid: false, error: `Must be a ${entityKindLabel} entity ID or null.`};
  }

  const trimmedValue = rawValue.trim();

  if (trimmedValue.length === 0) {
    return {valid: true, value: null};
  }

  if (!trimmedValue.startsWith(entityPrefix) || trimmedValue.length <= entityPrefix.length) {
    return {valid: false, error: `Must start with "${entityPrefix}" when specified.`};
  }

  return {valid: true, value: trimmedValue};
}

/**
 * Validate and normalize an untrusted candidate object into a schema-compliant {@link AppConfig}.
 *
 * Mirrors the exact constraints defined in `config.yaml`'s `schema` section so invalid
 * payloads are caught before persisting to Home Assistant Supervisor or `config.json`.
 *
 * @param candidate - Unknown JSON payload to validate.
 * @returns Discriminated validation result containing either the normalized config or field-level errors.
 */
export function validateAppConfig(candidate: unknown): AppConfigValidationResult {
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return {
      valid: false,
      errors: {_root: 'Configuration payload must be a JSON object.'},
    };
  }

  const candidateRecord = candidate as Record<string, unknown>;
  const validationErrors: Record<string, string> = {};
  const allowedKeys = new Set<string>(Object.keys(CONFIG_FIELD_METADATA));

  // Reject unexpected keys so typos or legacy fields do not silently pass through.
  for (const candidateKey of Object.keys(candidateRecord)) {
    if (!allowedKeys.has(candidateKey)) {
      validationErrors[candidateKey] = `Unknown configuration key "${candidateKey}".`;
    }
  }

  // Validate required sensor.* fields.
  const requiredSensorKeys = ['outdoor_temperature_sensor', 'outdoor_relative_humidity_sensor'] as const;
  for (const sensorKey of requiredSensorKeys) {
    const rawValue = candidateRecord[sensorKey];

    if (typeof rawValue !== 'string' || !/^sensor\..+/.test(rawValue.trim())) {
      validationErrors[sensorKey] = 'Must be a valid sensor entity ID starting with "sensor.".';
    }
  }

  // Validate optional nullable entity IDs (`match(^<domain>\..*)?`).
  const weatherSensorResult = validateOptionalEntityId(candidateRecord.weather_sensor, 'weather.', 'weather');
  if (!weatherSensorResult.valid) {
    validationErrors.weather_sensor = weatherSensorResult.error;
  }

  const airQualitySensorResult = validateOptionalEntityId(
    candidateRecord.outdoor_air_quality_index_sensor,
    'sensor.',
    'sensor',
  );
  if (!airQualitySensorResult.valid) {
    validationErrors.outdoor_air_quality_index_sensor = airQualitySensorResult.error;
  }

  const nextAlarmSensorResult = validateOptionalEntityId(
    candidateRecord.next_alarm_sensor,
    'sensor.',
    'sensor',
  );
  if (!nextAlarmSensorResult.valid) {
    validationErrors.next_alarm_sensor = nextAlarmSensorResult.error;
  }

  const notificationScriptResult = validateOptionalEntityId(
    candidateRecord.notification_script,
    'script.',
    'script',
  );
  if (!notificationScriptResult.valid) {
    validationErrors.notification_script = notificationScriptResult.error;
  }

  const notificationScheduleResult = validateOptionalEntityId(
    candidateRecord.notification_schedule,
    'schedule.',
    'schedule',
  );
  if (!notificationScheduleResult.valid) {
    validationErrors.notification_schedule = notificationScheduleResult.error;
  }

  // Validate numeric fields using the bounds in CONFIG_FIELD_METADATA.
  const numericFieldKeys = [
    'indoor_target_temperature',
    'thermal_resistance',
    'thermal_transmittance',
    'carbon_dioxide_problem_threshold',
    'carbon_dioxide_critical_threshold',
    'relative_humidity_problem_threshold',
    'relative_humidity_critical_threshold',
    'minimum_ventilation_duration',
    'ventilation_recency_inhibition_hours',
    'ventilation_enforcement_hours',
    'notification_cooldown',
    'api_minimum_queue_delay',
  ] as const;

  for (const numericKey of numericFieldKeys) {
    const fieldMetadata = CONFIG_FIELD_METADATA[numericKey];
    const numericError = validateNumericRange(
      candidateRecord[numericKey],
      fieldMetadata.min!,
      fieldMetadata.max!,
      fieldMetadata.inputType === 'integer',
    );

    if (numericError !== null) {
      validationErrors[numericKey] = numericError;
    }
  }

  if (
    !validationErrors.ventilation_recency_inhibition_hours &&
    !validationErrors.ventilation_enforcement_hours &&
    (candidateRecord.ventilation_recency_inhibition_hours as number) >=
      (candidateRecord.ventilation_enforcement_hours as number)
  ) {
    validationErrors.ventilation_recency_inhibition_hours =
      'Must be less than ventilation enforcement hours.';
  }

  // Validate room ID lists.
  const excludeRoomsResult = validateRoomIdArray(candidateRecord.exclude_rooms);
  if (!excludeRoomsResult.valid) {
    validationErrors.exclude_rooms = excludeRoomsResult.error;
  }

  const unaffectedRoomsResult = validateRoomIdArray(candidateRecord.rooms_unaffected_by_bad_weather);
  if (!unaffectedRoomsResult.valid) {
    validationErrors.rooms_unaffected_by_bad_weather = unaffectedRoomsResult.error;
  }

  // Validate room_overrides entries.
  const normalizedRoomOverrides: RoomOverrideConfig[] = [];
  if (!Array.isArray(candidateRecord.room_overrides)) {
    validationErrors.room_overrides = 'Must be an array of room override objects.';
  } else {
    const seenOverrideRoomIds = new Set<string>();

    for (let index = 0; index < candidateRecord.room_overrides.length; index++) {
      const rawOverride = candidateRecord.room_overrides[index];

      if (typeof rawOverride !== 'object' || rawOverride === null || Array.isArray(rawOverride)) {
        validationErrors[`room_overrides.${index}`] = 'Room override entry must be an object.';
        continue;
      }

      const overrideRecord = rawOverride as Record<string, unknown>;
      const overrideKeys = Object.keys(overrideRecord);

      for (const overrideKey of overrideKeys) {
        if (!['id', 'thermal_transmittance', 'indoor_target_temperature'].includes(overrideKey)) {
          validationErrors[`room_overrides.${index}.${overrideKey}`] = `Unknown room override key "${overrideKey}".`;
        }
      }

      if (typeof overrideRecord.id !== 'string' || overrideRecord.id.trim().length === 0) {
        validationErrors[`room_overrides.${index}.id`] = 'Room override id must be a non-empty string.';
        continue;
      }

      const trimmedRoomId = overrideRecord.id.trim();

      if (seenOverrideRoomIds.has(trimmedRoomId)) {
        validationErrors[`room_overrides.${index}.id`] = `Duplicate room override for "${trimmedRoomId}".`;
        continue;
      }
      seenOverrideRoomIds.add(trimmedRoomId);

      const normalizedOverride: RoomOverrideConfig = {id: trimmedRoomId};

      if (typeof overrideRecord.thermal_transmittance !== 'undefined' && overrideRecord.thermal_transmittance !== null) {
        const transmittanceError = validateNumericRange(overrideRecord.thermal_transmittance, 0, 5, false);

        if (transmittanceError !== null) {
          validationErrors[`room_overrides.${index}.thermal_transmittance`] = transmittanceError;
        } else {
          normalizedOverride.thermal_transmittance = overrideRecord.thermal_transmittance as number;
        }
      }

      if (typeof overrideRecord.indoor_target_temperature !== 'undefined' && overrideRecord.indoor_target_temperature !== null) {
        const targetTemperatureError = validateNumericRange(overrideRecord.indoor_target_temperature, 0, 50, true);

        if (targetTemperatureError !== null) {
          validationErrors[`room_overrides.${index}.indoor_target_temperature`] = targetTemperatureError;
        } else {
          normalizedOverride.indoor_target_temperature = overrideRecord.indoor_target_temperature as number;
        }
      }

      // Only retain overrides that actually specify at least one overridden property.
      if (
        typeof normalizedOverride.thermal_transmittance !== 'undefined' ||
        typeof normalizedOverride.indoor_target_temperature !== 'undefined'
      ) {
        normalizedRoomOverrides.push(normalizedOverride);
      }
    }
  }

  // Validate announcement_triggers entries.
  const normalizedAnnouncementTriggers: AnnouncementTriggerConfig[] = [];
  if (!Array.isArray(candidateRecord.announcement_triggers)) {
    validationErrors.announcement_triggers = 'Must be an array of announcement trigger objects.';
  } else {
    const allowedTriggerKeys = new Set(['id', 'operator', 'threshold', 'debounce_seconds', 'message']);
    const allowedOperators = new Set<AnnouncementTriggerOperator>([
      'equal_or_greater_than',
      'equal_or_lower_than',
    ]);
    const seenTriggerIds = new Set<string>();

    for (let triggerIndex = 0; triggerIndex < candidateRecord.announcement_triggers.length; triggerIndex++) {
      const rawTrigger = candidateRecord.announcement_triggers[triggerIndex];

      if (typeof rawTrigger !== 'object' || rawTrigger === null || Array.isArray(rawTrigger)) {
        validationErrors[`announcement_triggers.${triggerIndex}`] = 'Announcement trigger entry must be an object.';
        continue;
      }

      const triggerRecord = rawTrigger as Record<string, unknown>;

      for (const triggerKey of Object.keys(triggerRecord)) {
        if (!allowedTriggerKeys.has(triggerKey)) {
          validationErrors[`announcement_triggers.${triggerIndex}.${triggerKey}`] =
            `Unknown announcement trigger key "${triggerKey}".`;
        }
      }

      let normalizedTriggerId = '';
      if (typeof triggerRecord.id !== 'string' || !/^[a-z0-9][a-z0-9_]*$/.test(triggerRecord.id.trim())) {
        validationErrors[`announcement_triggers.${triggerIndex}.id`] =
          'Trigger id must be lowercase alphanumeric/underscore and start with a letter or digit.';
      } else {
        normalizedTriggerId = triggerRecord.id.trim();
        if (seenTriggerIds.has(normalizedTriggerId)) {
          validationErrors[`announcement_triggers.${triggerIndex}.id`] =
            `Duplicate announcement trigger id "${normalizedTriggerId}".`;
        } else {
          seenTriggerIds.add(normalizedTriggerId);
        }
      }

      let normalizedOperator: AnnouncementTriggerOperator = 'equal_or_greater_than';
      if (
        typeof triggerRecord.operator !== 'string' ||
        !allowedOperators.has(triggerRecord.operator as AnnouncementTriggerOperator)
      ) {
        validationErrors[`announcement_triggers.${triggerIndex}.operator`] =
          'Operator must be "equal_or_greater_than" or "equal_or_lower_than".';
      } else {
        normalizedOperator = triggerRecord.operator as AnnouncementTriggerOperator;
      }

      const thresholdError = validateNumericRange(triggerRecord.threshold, -1, 1, false);
      if (thresholdError !== null) {
        validationErrors[`announcement_triggers.${triggerIndex}.threshold`] = thresholdError;
      }

      const debounceSecondsError = validateNumericRange(triggerRecord.debounce_seconds, 0, 3600, true);
      if (debounceSecondsError !== null) {
        validationErrors[`announcement_triggers.${triggerIndex}.debounce_seconds`] = debounceSecondsError;
      }

      let normalizedMessage = '';
      if (typeof triggerRecord.message !== 'string' || triggerRecord.message.trim().length === 0) {
        validationErrors[`announcement_triggers.${triggerIndex}.message`] =
          'Announcement message must be a non-empty string.';
      } else {
        normalizedMessage = triggerRecord.message.trim();
      }

      if (
        normalizedTriggerId.length > 0 &&
        thresholdError === null &&
        debounceSecondsError === null &&
        normalizedMessage.length > 0 &&
        typeof triggerRecord.operator === 'string' &&
        allowedOperators.has(triggerRecord.operator as AnnouncementTriggerOperator)
      ) {
        normalizedAnnouncementTriggers.push({
          id: normalizedTriggerId,
          operator: normalizedOperator,
          threshold: triggerRecord.threshold as number,
          debounce_seconds: triggerRecord.debounce_seconds as number,
          message: normalizedMessage,
        });
      }
    }
  }

  if (Object.keys(validationErrors).length > 0) {
    return {
      valid: false,
      errors: validationErrors,
    };
  }

  return {
    valid: true,
    config: {
      outdoor_temperature_sensor: (candidateRecord.outdoor_temperature_sensor as string).trim(),
      outdoor_relative_humidity_sensor: (candidateRecord.outdoor_relative_humidity_sensor as string).trim(),
      weather_sensor: (weatherSensorResult as {valid: true; value: null | string}).value,
      outdoor_air_quality_index_sensor: (airQualitySensorResult as {valid: true; value: null | string}).value,
      next_alarm_sensor: (nextAlarmSensorResult as {valid: true; value: null | string}).value,
      indoor_target_temperature: candidateRecord.indoor_target_temperature as number,
      thermal_resistance: candidateRecord.thermal_resistance as number,
      thermal_transmittance: candidateRecord.thermal_transmittance as number,
      carbon_dioxide_problem_threshold: candidateRecord.carbon_dioxide_problem_threshold as number,
      carbon_dioxide_critical_threshold: candidateRecord.carbon_dioxide_critical_threshold as number,
      relative_humidity_problem_threshold: candidateRecord.relative_humidity_problem_threshold as number,
      relative_humidity_critical_threshold: candidateRecord.relative_humidity_critical_threshold as number,
      minimum_ventilation_duration: candidateRecord.minimum_ventilation_duration as number,
      ventilation_recency_inhibition_hours: candidateRecord.ventilation_recency_inhibition_hours as number,
      ventilation_enforcement_hours: candidateRecord.ventilation_enforcement_hours as number,
      exclude_rooms: (excludeRoomsResult as {valid: true; values: string[]}).values,
      rooms_unaffected_by_bad_weather: (unaffectedRoomsResult as {valid: true; values: string[]}).values,
      room_overrides: normalizedRoomOverrides,
      notification_script: (notificationScriptResult as {valid: true; value: null | string}).value,
      notification_schedule: (notificationScheduleResult as {valid: true; value: null | string}).value,
      notification_cooldown: candidateRecord.notification_cooldown as number,
      announcement_triggers: normalizedAnnouncementTriggers,
      api_minimum_queue_delay: candidateRecord.api_minimum_queue_delay as number,
    },
  };
}

/**
 * Produce a canonical string representation of a config field value for order-independent comparison.
 *
 * @param key - Configuration key being serialized.
 * @param value - Value for that key.
 * @returns Canonical JSON string.
 */
function serializeCanonicalFieldValue(key: keyof AppConfig, value: AppConfig[keyof AppConfig]): string {
  if (key === 'exclude_rooms' || key === 'rooms_unaffected_by_bad_weather') {
    const sortedValues = [...(value as string[])].sort();
    return JSON.stringify(sortedValues);
  }

  if (key === 'room_overrides') {
    const normalizedOverrides = [...(value as RoomOverrideConfig[])]
      .map((override) => ({
        id: override.id,
        ...(typeof override.indoor_target_temperature === 'number'
          ? {indoor_target_temperature: override.indoor_target_temperature}
          : {}),
        ...(typeof override.thermal_transmittance === 'number'
          ? {thermal_transmittance: override.thermal_transmittance}
          : {}),
      }))
      .sort((firstOverride, secondOverride) => firstOverride.id.localeCompare(secondOverride.id));

    return JSON.stringify(normalizedOverrides);
  }

  if (key === 'announcement_triggers') {
    const normalizedTriggers = [...(value as AnnouncementTriggerConfig[])]
      .map((triggerConfiguration) => ({
        id: triggerConfiguration.id,
        operator: triggerConfiguration.operator,
        threshold: triggerConfiguration.threshold,
        debounce_seconds: triggerConfiguration.debounce_seconds,
        message: triggerConfiguration.message,
      }))
      .sort((firstTrigger, secondTrigger) => firstTrigger.id.localeCompare(secondTrigger.id));

    return JSON.stringify(normalizedTriggers);
  }

  return JSON.stringify(value);
}

/**
 * Compute the set of changed keys and required reload modes between two {@link AppConfig} objects.
 *
 * @param previousConfig - Currently active configuration.
 * @param nextConfig - Candidate new configuration.
 * @returns Diff summary indicating which reload mechanisms must run.
 */
export function diffAppConfig(previousConfig: AppConfig, nextConfig: AppConfig): AppConfigDiff {
  const changedKeys: (keyof AppConfig)[] = [];
  let requiresStructuralReload = false;
  let requiresReactiveUpdate = false;
  let requiresApiUpdate = false;

  for (const configKey of Object.keys(CONFIG_FIELD_METADATA) as (keyof AppConfig)[]) {
    const previousSerialized = serializeCanonicalFieldValue(configKey, previousConfig[configKey]);
    const nextSerialized = serializeCanonicalFieldValue(configKey, nextConfig[configKey]);

    if (previousSerialized !== nextSerialized) {
      changedKeys.push(configKey);

      const reloadMode = CONFIG_FIELD_METADATA[configKey].reloadMode;

      if (reloadMode === 'structural') {
        requiresStructuralReload = true;
      } else if (reloadMode === 'reactive') {
        requiresReactiveUpdate = true;
      } else if (reloadMode === 'api') {
        requiresApiUpdate = true;
      }
    }
  }

  return {
    changedKeys,
    requiresStructuralReload,
    requiresReactiveUpdate,
    requiresApiUpdate,
  };
}

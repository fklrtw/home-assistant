/**
 * Comparison operator applied between an area's ventilation necessity value and a trigger threshold.
 * - `'equal_or_greater_than'`: Fires when `ventilationNecessity >= threshold`.
 * - `'equal_or_lower_than'`: Fires when `ventilationNecessity <= threshold`.
 */
export type AnnouncementTriggerOperator = 'equal_or_greater_than' | 'equal_or_lower_than';

/**
 * Configuration entry for a single voice announcement trigger created per monitored area,
 * matching the `announcement_triggers` schema in `config.yaml`.
 */
export interface AnnouncementTriggerConfig {
  /**
   * Lowercase snake_case identifier suffix used to build the Home Assistant entity ID
   * (`haic_<area_id>_<id>`).
   */
  id: string;

  /**
   * Comparison operator evaluated against the area's ventilation necessity sensor value.
   */
  operator: AnnouncementTriggerOperator;

  /**
   * Ventilation necessity threshold in `[-1, 1]` at which the trigger activates.
   */
  threshold: number;

  /**
   * Continuous duration in seconds (`0` to `3600`) that the condition must hold before firing.
   */
  debounce_seconds: number;

  /**
   * Spoken announcement text dispatched to the area's announcement target.
   */
  message: string;
}

/**
 * Per-room configuration override entry matching the `room_overrides` schema in `config.yaml`.
 */
export interface RoomOverrideConfig {
  /**
   * Home Assistant area identifier of the room to override.
   */
  id: string;

  /**
   * Optional thermal transmittance override in W/(m²K) for this room's outer walls.
   */
  thermal_transmittance?: number;

  /**
   * Optional indoor target temperature override in °C for this room.
   */
  indoor_target_temperature?: number;
}

/**
 * Strongly typed representation of the application configuration stored in
 * Home Assistant `options.json` / local `config.json` and validated against `config.yaml`.
 */
export interface AppConfig {
  outdoor_temperature_sensor: string;
  outdoor_relative_humidity_sensor: string;
  weather_sensor: null | string;
  outdoor_air_quality_index_sensor: null | string;

  /**
   * Optional Home Assistant timestamp sensor entity ID providing the next wake-up alarm time
   * for room preheating. When `null`, alarm-based preheating is disabled.
   */
  next_alarm_sensor: null | string;

  indoor_target_temperature: number;
  thermal_resistance: number;
  thermal_transmittance: number;

  carbon_dioxide_problem_threshold: number;
  carbon_dioxide_critical_threshold: number;
  relative_humidity_problem_threshold: number;
  relative_humidity_critical_threshold: number;

  /**
   * Minimum duration in minutes (`> duration`) required for an open-window interval to count as proper ventilation.
   */
  minimum_ventilation_duration: number;

  /**
   * Duration in hours after proper ventilation during which recency inhibition rises from `-1` to `0`.
   */
  ventilation_recency_inhibition_hours: number;

  /**
   * Duration in hours after proper ventilation at which staleness urgency reaches `+1`.
   */
  ventilation_enforcement_hours: number;

  exclude_rooms: string[];
  rooms_unaffected_by_bad_weather: string[];
  room_overrides: RoomOverrideConfig[];

  /**
   * Optional Home Assistant script entity ID (e.g. `script.notification_send`) invoked for voice announcements.
   * When `null`, voice announcements are disabled.
   */
  notification_script: null | string;

  /**
   * Optional Home Assistant schedule entity ID (e.g. `schedule.voice_announcements`) during which
   * notification lights are allowed to turn on. When `null`, notification lights are allowed at all times.
   */
  notification_schedule: null | string;

  /**
   * Minimum number of minutes between two voice announcements in the same room.
   * Set to `0` to disable cooldown.
   */
  notification_cooldown: number;

  /**
   * Global list of ventilation necessity triggers that dispatch voice announcements per room.
   */
  announcement_triggers: AnnouncementTriggerConfig[];

  api_minimum_queue_delay: number;
}

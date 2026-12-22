/**
 * Home Assistant area registry record returned by `config/area_registry/list`.
 */
export interface HassArea {
  aliases: string[];
  area_id: string;
  floor_id: string;
  humidity_entity_id: string | null;
  icon: string;
  labels: string[];
  name: string;
  picture: null | string;
  temperature_entity_id: string | null;
  created_at: number;
  modified_at: number;
}

/**
 * Home Assistant device registry record returned by `config/device_registry/list`.
 */
export interface HassDevice {
  area_id: null | string;
  configuration_url: null | string;
  config_entries: string[];
  config_entries_subentries: Record<string, (null | string)[]>;
  config_entry_id: string;
  config_subentry_id: null | string;
  connections: [string, string][];
  created_at: number;
  disabled_by: null | string;
  entry_type: string;
  hw_version: null | string;
  id: string;
  identifiers: [string, string][];
  labels: string[];
  manufacturer: string;
  model: string;
  model_id: null | string;
  modified_at: number;
  name_by_user: null | string;
  name: string;
  next_name_part: null | string;
  parent_device_id: null | string;
  primary_config_entry: string;
  serial_number: null | string;
  sw_version: null | string;
  via_device_id: null | string;
}

/**
 * Home Assistant entity registry record returned by `config/entity_registry/list`.
 */
export interface HassEntity {
  area_id: null | string;
  categories: {};
  config_entry_id: null | string;
  config_subentry_id: null;
  created_at: number;
  device_id: null | string;
  disabled_by: null | string;
  entity_category: null | string;
  entity_id: string;
  has_entity_name: boolean;
  hidden_by: null | string;
  icon: null | string;
  id: string;
  labels: string[];
  modified_at: number;
  name: null | string;
  next_name_part: null | string;
  options: {
    conversation: {
      should_expose: boolean;
    };
    'cloud.google_assistant': {
      should_expose: boolean;
    };
  };
  original_name: null | string;
  platform: null | string;
  translation_key: null | string;
  unique_id: null | string;
}

/**
 * Home Assistant state object returned by `/api/states` and WebSocket state events.
 */
export interface HassState {
  entity_id: string;
  state: null | string;
  attributes: {
    device_class?: null | string | undefined;
    friendly_name?: null | string | undefined;
    icon?: null | string | undefined;
    state_class?: null | string | undefined;
    temperature?: number | undefined;
    unit_of_measurement?: null | string | undefined;
    [key: string]: unknown;
  };
  last_changed?: string | undefined;
  last_reported?: string | undefined;
  last_updated?: string | undefined;
  context?: {
    id: string;
    parent_id: null | string;
    user_id: null | string;
  };
}

/**
 * Home Assistant `state_changed` WebSocket event payload.
 */
export interface HassStateChangedEvent {
  event_type: 'state_changed';
  data: {
    entity_id: string;
    old_state: HassState;
    new_state: HassState;
  };
  origin: string;
  time_fired: string;
  context: {
    id: string;
    parent_id: null;
    user_id: null;
  };
}

/**
 * Payload of Home Assistant's `entity_registry_updated` event.
 */
export interface HassEntityRegistryUpdatedEventData {
  /**
   * Registry mutation kind emitted by Home Assistant (`create`, `update`, or `remove`).
   */
  action?: 'create' | 'update' | 'remove' | string | undefined;

  /**
   * Current Home Assistant entity identifier affected by the registry change.
   */
  entity_id?: string | undefined;

  /**
   * Previous Home Assistant entity identifier when the entity was renamed.
   */
  old_entity_id?: string | undefined;

  /**
   * Map of changed registry fields to their previous values (present when `action === 'update'`).
   */
  changes?: Record<string, unknown> | undefined;
}

/**
 * Generic wrapper returned by Home Assistant WebSocket service responses with `return_response: true`.
 */
export interface HassMessage<RESPONSE_TYPE> {
  context: {
    id: string,
    parent_id: null,
    user_id: null | string;
  },
  response: RESPONSE_TYPE,
}

/**
 * Zero-padded two-digit hour string (`'00'`–`'23'`) used in Home Assistant schedule definitions.
 */
export type Hour =
  '00'
  | '01'
  | '02'
  | '03'
  | '04'
  | '05'
  | '06'
  | '07'
  | '08'
  | '09'
  | '10'
  | '11'
  | '12'
  | '13'
  | '14'
  | '15'
  | '16'
  | '17'
  | '18'
  | '19'
  | '20'
  | '21'
  | '22'
  | '23';

/**
 * Quarter-hour minute string (`'00'`, `'15'`, `'30'`, `'45'`) used in Home Assistant schedule definitions.
 */
export type Minute = '00' | '15' | '30' | '45';

/**
 * Formatted schedule boundary time string (`HH:mm:00`).
 */
export type Time = `${Hour}:${Minute}:00`;

/**
 * Single active time window inside a Home Assistant schedule day definition.
 */
export interface HassSchedulePeriod {
  from: Time;
  to: Time;
}

/**
 * Weekly schedule definition keyed by lowercase English weekday names.
 */
export interface HassScheduleDefinition {
  monday: HassSchedulePeriod[];
  tuesday: HassSchedulePeriod[];
  wednesday: HassSchedulePeriod[];
  thursday: HassSchedulePeriod[];
  friday: HassSchedulePeriod[];
  saturday: HassSchedulePeriod[];
  sunday: HassSchedulePeriod[];
}

/**
 * Response map returned by Home Assistant's `schedule.get_schedule` service.
 */
export type HassMessageScheduleResponse = Record<string, HassScheduleDefinition>;

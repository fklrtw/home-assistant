export {sendVoiceAnnouncement} from './announcements.js';
export {API, type ActionTarget, type ApiOptions} from './classes/api.js';
export {Area} from './classes/area.js';
export {
  ConfigStore,
  ConfigValidationError,
  SupervisorPersistenceError,
  type ConfigStoreOptions,
  type ConfigValidationResult,
} from './classes/config-store.js';
export {isDestroyable, type Destroyable} from './classes/destroyable.js';
export {
  createAreaDiscovery,
  createHomeDiscovery,
  EntityIndex,
  stitchHassSnapshot,
  type AreaDiscovery,
  type DiscoveredDevice,
  type DiscoveredEntity,
  type EntityQuery,
  type HassSnapshot,
  type HomeDiscovery,
  type StitchedSnapshot,
  type StitchSnapshotOptions,
} from './classes/discovery.js';
export {
  defineHomeFeature,
  type HomeFeature,
  type HomeFeatureHandle,
} from './classes/home-feature.js';
export {
  HomeManager,
  type AvailableAreaOption,
  type AvailableSensorOption,
  type ConfigUpdateResult,
  type HomeManagerConfigDiff,
  type HomeManagerOptions,
  type ManagedHomeRuntime,
} from './classes/home-manager.js';
export {Home, type HomeOptions} from './classes/home.js';
export {
  Entity,
  type AttributesResolver,
  type BaseAttributeType,
  type DeviceClass,
  type EntityArea,
  type EntityOptions,
  type EntityState,
  type HassDomain,
  type IconResolver,
  type StateClass,
  type UnitOfMeasurement,
  type ValueType,
} from './classes/entity.js';
export {Registry, type EntityUpdateEvent, type RegistryOptions} from './classes/registry.js';
export {
  isUntracked,
  restoreUntrackedScope,
  runUntracked,
  suspendUntrackedScope,
} from './classes/tracking-scope.js';

export {
  ComputedEntity,
  type ComputedEntityOptions,
  type ValueComputation,
} from './classes/entities/computed.js';
export {ConfigEntity} from './classes/entities/config-entity.js';
export {EdgeTrigger, type EdgeTriggerDefinition} from './classes/entities/edge-trigger.js';
export {
  EffectEntity,
  type EffectCleanup,
  type EffectEntityOptions,
  type EffectFunction,
} from './classes/entities/effect-entity.js';
export {Light, type EightBit, type LightAttributes, type RGBColor} from './classes/entities/light.js';
export {
  Schedule,
  type ISOWeekday,
  type ScheduleAttributes,
  type SchedulePeriod,
} from './classes/entities/schedule.js';
export {TimeSensor} from './classes/entities/time.js';
export {Trigger} from './classes/entities/trigger.js';

export {booleanCoercion} from './classes/entities/coercions/boolean.js';
export {dateTimeCoercion} from './classes/entities/coercions/date-time.js';
export {numberCoercion} from './classes/entities/coercions/number.js';
export type {ValueCoercion} from './classes/entities/coercions/types.js';

export {Thermostat, type ThermostatAttributeType} from './classes/entities/sensors/thermostat.js';
export {WeatherCondition, WeatherSensor} from './classes/entities/sensors/weather.js';
export {WindowSensor} from './classes/entities/sensors/window.js';

export {currentEntityContext, runInEntityContext, type EntityContext} from './signals/context.js';
export {
  createFacade,
  entityOf,
  isSignal,
  type ConfigSignal,
  type EffectRef,
  type Signal,
} from './signals/facade.js';
export {
  computed,
  configSignal,
  effect,
  haEntity,
  presetIdentity,
  trigger,
  type EntityIdentityOptions,
} from './signals/factories.js';
export {untracked} from './signals/untracked.js';
export {
  airQualityIndexSensor,
  announcementTargetEntity,
  carbonDioxideSensor,
  nextAlarmSensor,
  preheatOffsetSensor,
  relativeHumiditySensor,
  temperatureSensor,
  type SensorPresetOptions,
} from './signals/presets/sensors.js';
export {
  light,
  schedule,
  thermostat,
  timeSensor,
  weatherSensor,
  windowSensor,
  type LightSignal,
  type ScheduleSignal,
  type ThermostatSignal,
  type TimeSignal,
  type WeatherSignal,
} from './signals/presets/specialized.js';

export type {
  HassArea,
  HassDevice,
  HassEntity,
  HassEntityRegistryUpdatedEventData,
  HassMessage,
  HassMessageScheduleResponse,
  HassScheduleDefinition,
  HassSchedulePeriod,
  HassState,
  HassStateChangedEvent,
  Hour,
  Minute,
  Time,
} from './hass-types.js';

export {createSafeReplacer} from './serialization.js';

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
} from './util.js';

import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import {type ActionTarget, type API, Entity, type HassScheduleDefinition, Registry} from '@fklrtw/has';
import {
  computeVentilationNotificationLightState,
  entityOf,
  haEntity,
  light as createLight,
  notificationLightControl,
  runInEntityContext,
  schedule as createSchedule,
} from '../../../signals/index.js';
import type {IndoorClimateArea, IndoorClimateHome} from '../../../features/indoor-climate.js';

/**
 * Recorded Home Assistant `callService` invocation from the mock API.
 */
interface RecordedServiceCall {
  domain: string;
  service: string;
  data: object | undefined;
  target: ActionTarget | undefined;
}

/**
 * Create a lightweight mock API, silent logger, registry, and mock area
 * for unit testing {@link NotificationLightControl} without Home Assistant.
 *
 * @param initialNecessity - Initial ventilation necessity value, or `null`.
 * @param withNotificationSchedule - Whether to attach a mock `Schedule` to `mockArea.home.notificationSchedule`.
 * @returns Test context with mock entities, registry, and recorded service calls.
 */
function createTestContext(
  initialNecessity: number | null = null,
  withNotificationSchedule: boolean = false,
) {
  const serviceCalls: RecordedServiceCall[] = [];
  const sentEntityStates: Entity[] = [];

  const mockApi = {
    async callService(
      domain: string,
      service: string,
      data?: object,
      target?: ActionTarget,
    ) {
      serviceCalls.push({domain, service, data, target});
    },
    async getScheduleDefinition(): Promise<HassScheduleDefinition> {
      return {
        monday: [],
        tuesday: [],
        wednesday: [],
        thursday: [],
        friday: [],
        saturday: [],
        sunday: [],
      };
    },
    async sendEntityState(entity: Entity) {
      sentEntityStates.push(entity);
    },
  } as unknown as API;

  const logger = pino({level: 'silent'});
  const registry = new Registry(mockApi, logger);

  const ventilationNecessitySensor = runInEntityContext({registry, logger}, () =>
    haEntity<number>('#necessity', {friendlyName: 'Necessity'}));
  if (initialNecessity !== null) {
    entityOf(ventilationNecessitySensor).value = initialNecessity;
  }

  const windowSensor = new Entity<boolean>(
    'binary_sensor.living_room_window',
    'Living Room Window',
    registry,
    logger,
  );
  windowSensor.value = false;

  const notificationLight = runInEntityContext({registry, logger}, () =>
    createLight('light.living_room_notification', {friendlyName: 'Living Room Notification'}));

  const notificationSchedule = withNotificationSchedule
    ? runInEntityContext({registry, logger}, () =>
      createSchedule('schedule.voice_announcements', {friendlyName: 'Notification schedule'}))
    : null;

  const mockHome = {
    notificationSchedule,
  } as unknown as IndoorClimateHome;

  const mockArea = {
    id: 'living_room',
    name: 'Living Room',
    home: mockHome,
    notificationLight,
    ventilationNecessitySensor,
    get isVentilating() {
      return Boolean(windowSensor.value);
    },
  } as unknown as IndoorClimateArea;

  return {
    logger,
    mockArea,
    notificationLight,
    notificationSchedule,
    registry,
    sentEntityStates,
    serviceCalls,
    ventilationNecessitySensor,
    windowSensor,
  };
}

/**
 * Wait for microtasks / async light service calls triggered by `action()`
 * to settle before asserting on mock API calls.
 */
async function flushMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

describe('NotificationLightControl', () => {
  const activeRegistries: Registry[] = [];

  afterEach(() => {
    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('initializes dependencies on startup and applies the initial light state', async () => {
    const {
      logger,
      mockArea,
      registry,
      serviceCalls,
    } = createTestContext(0.75);
    activeRegistries.push(registry);

    runInEntityContext({registry, logger, area: mockArea}, () =>
      notificationLightControl({
        ventilationNecessity: mockArea.ventilationNecessitySensor,
        isVentilating: () => mockArea.isVentilating,
        notificationSchedule: mockArea.home?.notificationSchedule ?? null,
        notificationLight: mockArea.notificationLight,
      }, {
        id: '#haic_living_room_notification_light_control',
        friendlyName: 'Living Room notification light control',
        minimumLatency: 0,
      }));

    registry.initializeComputedEntities();
    await flushMicrotasks();

    assert.equal(serviceCalls.length, 1);
    assert.equal(serviceCalls[0]!.domain, 'light');
    assert.equal(serviceCalls[0]!.service, 'turn_on');
    assert.deepEqual(serviceCalls[0]!.target, {entity_id: 'light.living_room_notification'});
  });

  it('reacts to upstream entity updates and switches between turn_on and turn_off', async () => {
    const {
      logger,
      mockArea,
      registry,
      serviceCalls,
      ventilationNecessitySensor,
    } = createTestContext(0.1);
    activeRegistries.push(registry);

    runInEntityContext({registry, logger, area: mockArea}, () =>
      notificationLightControl({
        ventilationNecessity: mockArea.ventilationNecessitySensor,
        isVentilating: () => mockArea.isVentilating,
        notificationSchedule: mockArea.home?.notificationSchedule ?? null,
        notificationLight: mockArea.notificationLight,
      }, {
        id: '#haic_living_room_notification_light_control',
        friendlyName: 'Living Room notification light control',
        minimumLatency: 0,
      }));

    registry.initializeComputedEntities();
    await flushMicrotasks();

    assert.equal(serviceCalls.length, 1);
    assert.equal(serviceCalls[0]!.service, 'turn_off');

    entityOf(ventilationNecessitySensor).value = 1.0;
    await flushMicrotasks();

    assert.equal(serviceCalls.length, 2);
    assert.equal(serviceCalls[1]!.service, 'turn_on');
    assert.deepEqual(serviceCalls[1]!.data, {
      brightness: 255,
      rgb_color: [255, 0, 0],
      transition: 1,
    });

    entityOf(ventilationNecessitySensor).value = 0.0;
    await flushMicrotasks();

    assert.equal(serviceCalls.length, 3);
    assert.equal(serviceCalls[2]!.service, 'turn_off');
  });

  it('deduplicates service calls when the computed target state is unchanged', async () => {
    const {
      logger,
      mockArea,
      registry,
      serviceCalls,
      ventilationNecessitySensor,
    } = createTestContext(0.05);
    activeRegistries.push(registry);

    runInEntityContext({registry, logger, area: mockArea}, () =>
      notificationLightControl({
        ventilationNecessity: mockArea.ventilationNecessitySensor,
        isVentilating: () => mockArea.isVentilating,
        notificationSchedule: mockArea.home?.notificationSchedule ?? null,
        notificationLight: mockArea.notificationLight,
      }, {
        id: '#haic_living_room_notification_light_control',
        friendlyName: 'Living Room notification light control',
        minimumLatency: 0,
      }));

    registry.initializeComputedEntities();
    await flushMicrotasks();

    assert.equal(serviceCalls.length, 1);
    assert.equal(serviceCalls[0]!.service, 'turn_off');

    // Still inside dead zone -> same {on: false} state -> no duplicate service call.
    entityOf(ventilationNecessitySensor).value = 0.2;
    await flushMicrotasks();

    assert.equal(serviceCalls.length, 1);
  });

  it('coalesces updates arriving within minimumLatency and applies them once elapsed', async () => {
    const {
      logger,
      mockArea,
      registry,
      serviceCalls,
      ventilationNecessitySensor,
    } = createTestContext(0.5);
    activeRegistries.push(registry);

    runInEntityContext({registry, logger, area: mockArea}, () =>
      notificationLightControl({
        ventilationNecessity: mockArea.ventilationNecessitySensor,
        isVentilating: () => mockArea.isVentilating,
        notificationSchedule: mockArea.home?.notificationSchedule ?? null,
        notificationLight: mockArea.notificationLight,
      }, {
        id: '#haic_living_room_notification_light_control',
        friendlyName: 'Living Room notification light control',
        minimumLatency: 80,
      }));

    registry.initializeComputedEntities();
    await flushMicrotasks();
    assert.equal(serviceCalls.length, 1);

    // Burst of updates within 80ms does not run immediately; a single trailing update is scheduled.
    entityOf(ventilationNecessitySensor).value = 0.9;
    entityOf(ventilationNecessitySensor).value = 1.0;
    await flushMicrotasks();
    assert.equal(serviceCalls.length, 1);

    // Once minimumLatency elapses, the single deferred trailing update applies the latest value (1.0).
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 110);
    });
    await flushMicrotasks();
    assert.equal(serviceCalls.length, 2);
    assert.equal(serviceCalls[1]!.service, 'turn_on');
    assert.equal((serviceCalls[1]!.data as {brightness?: number} | undefined)?.brightness, 255);
  });

  it('does not call any service when ventilation necessity is null', async () => {
    const {
      logger,
      mockArea,
      registry,
      serviceCalls,
    } = createTestContext(null);
    activeRegistries.push(registry);

    runInEntityContext({registry, logger, area: mockArea}, () =>
      notificationLightControl({
        ventilationNecessity: mockArea.ventilationNecessitySensor,
        isVentilating: () => mockArea.isVentilating,
        notificationSchedule: mockArea.home?.notificationSchedule ?? null,
        notificationLight: mockArea.notificationLight,
      }, {
        id: '#haic_living_room_notification_light_control',
        friendlyName: 'Living Room notification light control',
        minimumLatency: 0,
      }));

    registry.initializeComputedEntities();
    await flushMicrotasks();

    assert.equal(serviceCalls.length, 0);
  });

  it('keeps notification light off when notificationSchedule is false and reacts to schedule transitions', async () => {
    const {
      logger,
      mockArea,
      notificationSchedule,
      registry,
      serviceCalls,
    } = createTestContext(0.9, true);
    activeRegistries.push(registry);

    entityOf(notificationSchedule!).value = false;

    runInEntityContext({registry, logger, area: mockArea}, () =>
      notificationLightControl({
        ventilationNecessity: mockArea.ventilationNecessitySensor,
        isVentilating: () => mockArea.isVentilating,
        notificationSchedule: mockArea.home?.notificationSchedule ?? null,
        notificationLight: mockArea.notificationLight,
      }, {
        id: '#haic_living_room_notification_light_control',
        friendlyName: 'Living Room notification light control',
        minimumLatency: 0,
      }));

    registry.initializeComputedEntities();
    await flushMicrotasks();

    assert.equal(serviceCalls.length, 1);
    assert.equal(serviceCalls[0]!.service, 'turn_off');

    // Transition schedule to active -> light should turn on immediately.
    entityOf(notificationSchedule!).value = true;
    await flushMicrotasks();

    assert.equal(serviceCalls.length, 2);
    assert.equal(serviceCalls[1]!.service, 'turn_on');

    // Transition schedule back to inactive -> light should turn off.
    entityOf(notificationSchedule!).value = false;
    await flushMicrotasks();

    assert.equal(serviceCalls.length, 3);
    assert.equal(serviceCalls[2]!.service, 'turn_off');
  });

  it('does not call any light service when notificationSchedule is uninitialized (null)', async () => {
    const {
      logger,
      mockArea,
      registry,
      serviceCalls,
    } = createTestContext(0.9, true);
    activeRegistries.push(registry);

    runInEntityContext({registry, logger, area: mockArea}, () =>
      notificationLightControl({
        ventilationNecessity: mockArea.ventilationNecessitySensor,
        isVentilating: () => mockArea.isVentilating,
        notificationSchedule: mockArea.home?.notificationSchedule ?? null,
        notificationLight: mockArea.notificationLight,
      }, {
        id: '#haic_living_room_notification_light_control',
        friendlyName: 'Living Room notification light control',
        minimumLatency: 0,
      }));

    registry.initializeComputedEntities();
    await flushMicrotasks();

    assert.equal(serviceCalls.length, 0);
  });
});

describe('computeVentilationNotificationLightState', () => {
  it('returns {on: false} when notificationsAllowed is false', () => {
    assert.deepEqual(computeVentilationNotificationLightState(1.0, true, 1, false), {on: false});
    assert.deepEqual(computeVentilationNotificationLightState(-1.0, true, 1, false), {on: false});
    assert.deepEqual(computeVentilationNotificationLightState(null, false, 1, false), {on: false});
  });

  it('returns null when ventilation necessity is null', () => {
    assert.equal(computeVentilationNotificationLightState(null, false), null);
    assert.equal(computeVentilationNotificationLightState(null, true), null);
  });

  it('turns off inside the dead zone (-0.25, 0.25)', () => {
    assert.deepEqual(computeVentilationNotificationLightState(0, false), {on: false});
    assert.deepEqual(computeVentilationNotificationLightState(0.24, false), {on: false});
    assert.deepEqual(computeVentilationNotificationLightState(-0.24, true), {on: false});
  });

  it('maps positive values >= 0.25 to a yellow-to-red gradient with scaled brightness', () => {
    const lowPositive = computeVentilationNotificationLightState(0.25, false);
    const mediumPositive = computeVentilationNotificationLightState(0.625, false);
    const maxPositive = computeVentilationNotificationLightState(1.0, false);

    assert.ok(lowPositive && lowPositive.on);
    assert.ok(mediumPositive && mediumPositive.on);
    assert.ok(maxPositive && maxPositive.on);

    assert.equal(lowPositive.brightness, 51);
    assert.equal(mediumPositive.brightness, 153);
    assert.equal(maxPositive.brightness, 255);

    assert.deepEqual(lowPositive.rgbColor, [255, 255, 0]);
    assert.deepEqual(maxPositive.rgbColor, [255, 0, 0]);
    assert.ok(mediumPositive.rgbColor![1] < 255 && mediumPositive.rgbColor![1] > 0);
  });

  it('turns off for negative values when no window is open, and shows cyan-to-blue when ventilating', () => {
    assert.deepEqual(computeVentilationNotificationLightState(-0.25, false), {on: false});
    assert.deepEqual(computeVentilationNotificationLightState(-1.0, false), {on: false});

    const lowNegative = computeVentilationNotificationLightState(-0.25, true);
    const maxNegative = computeVentilationNotificationLightState(-1.0, true);

    assert.ok(lowNegative && lowNegative.on);
    assert.ok(maxNegative && maxNegative.on);

    assert.equal(lowNegative.brightness, 51);
    assert.equal(maxNegative.brightness, 255);

    assert.deepEqual(lowNegative.rgbColor, [0, 255, 255]);
    assert.deepEqual(maxNegative.rgbColor, [0, 0, 255]);
  });
});

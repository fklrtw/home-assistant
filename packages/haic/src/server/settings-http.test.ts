import assert from 'node:assert/strict';
import * as http from 'node:http';
import type {AddressInfo} from 'node:net';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import {
  ConfigValidationError,
  createFacade,
  type Entity,
  SupervisorPersistenceError,
  type ValueType,
} from '@fklrtw/has';
import {isIngressProxyAddress} from '@fklrtw/haui';
import type {IndoorClimateHome} from '../features/indoor-climate.js';
import type {HaicHomeManager} from '../classes/home-manager.js';
import type {AppConfig} from '../config.js';
import {createHttpRequestHandler, type HttpRequestHandlerOptions} from './http-server.js';

/**
 * Wrap a minimal `{id, untrackedValue}` object in a real {@link Signal} facade so
 * `entityOf(signal).untrackedValue` works in HTTP route tests.
 */
function createSignalStub<
  VALUE_TYPE extends ValueType,
  EXTENSIONS extends Record<string, unknown> = Record<never, never>,
>(id: string, untrackedValue: VALUE_TYPE | null, extensions?: EXTENSIONS) {
  return createFacade({id, untrackedValue} as unknown as Entity<VALUE_TYPE>, extensions);
}

/**
 * Create a baseline valid {@link AppConfig} fixture for Settings HTTP tests.
 *
 * @returns Valid configuration object.
 */
function createValidConfigFixture(): AppConfig {
  return {
    outdoor_temperature_sensor: 'sensor.outdoor_temperature',
    outdoor_relative_humidity_sensor: 'sensor.outdoor_humidity',
    weather_sensor: 'weather.home',
    outdoor_air_quality_index_sensor: null,
    next_alarm_sensor: null,
    indoor_target_temperature: 20,
    thermal_resistance: 0.13,
    thermal_transmittance: 1.8,
    carbon_dioxide_problem_threshold: 750,
    carbon_dioxide_critical_threshold: 2000,
    relative_humidity_problem_threshold: 60,
    relative_humidity_critical_threshold: 75,
    minimum_ventilation_duration: 5,
    ventilation_recency_inhibition_hours: 6,
    ventilation_enforcement_hours: 24,
    exclude_rooms: ['hallway'],
    rooms_unaffected_by_bad_weather: ['bathroom'],
    room_overrides: [],
    notification_script: null,
    notification_schedule: null,
    notification_cooldown: 15,
    announcement_triggers: [
      {
        id: 'ventilation_necessity_alert',
        operator: 'equal_or_greater_than',
        threshold: 0.75,
        debounce_seconds: 300,
        message: 'Bitte unbedingt lüften',
      },
    ],
    api_minimum_queue_delay: 500,
  };
}

/**
 * Start an ephemeral HTTP server bound to loopback for Settings UI tests.
 *
 * @param getHome - Accessor returning the active mock or real {@link Home}.
 * @param options - Optional handler options (`homeManager`, `restrictToIngressProxy`).
 * @returns Running server instance and base URL.
 */
async function startSettingsTestServer(
  getHome: () => IndoorClimateHome | undefined,
  options: HttpRequestHandlerOptions = {},
): Promise<{server: http.Server; baseUrl: string}> {
  const silentLogger = pino({level: 'silent'});
  const server = http.createServer(createHttpRequestHandler(getHome, silentLogger, options));

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address() as AddressInfo;
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
}

describe('Settings UI and /api/settings HTTP endpoints', () => {
  const activeServers: http.Server[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const server = activeServers.pop()!;
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }
  });

  it('recognizes Supervisor Ingress proxy IPv4 and IPv4-mapped IPv6 addresses', () => {
    assert.equal(isIngressProxyAddress('172.30.32.2'), true);
    assert.equal(isIngressProxyAddress('::ffff:172.30.32.2'), true);
    assert.equal(isIngressProxyAddress('127.0.0.1'), false);
    assert.equal(isIngressProxyAddress(undefined), false);
  });

  it('serves Insights HTML at / and /insights, and Settings HTML at /settings with X-Ingress-Path prefixing', async () => {
    const {server, baseUrl} = await startSettingsTestServer(() => undefined);
    activeServers.push(server);

    for (const insightsPath of ['/', '/insights']) {
      const insightsResponse = await fetch(`${baseUrl}${insightsPath}`);
      assert.equal(insightsResponse.status, 200);
      assert.match(insightsResponse.headers.get('content-type') ?? '', /^text\/html/);
      const insightsHtml = await insightsResponse.text();
      assert.ok(insightsHtml.includes('<title>HAIC — Insights</title>'));
      assert.ok(insightsHtml.includes('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />'));
      assert.ok(insightsHtml.includes('/api/insights/live'));
      assert.ok(insightsHtml.includes('/api/insights/history'));
      assert.ok(insightsHtml.includes('/registry/dependency-graph/echarts.min.js'));
    }

    const ingressInsightsResponse = await fetch(`${baseUrl}/`, {
      headers: {'X-Ingress-Path': '/api/hassio_ingress/secret_token/'},
    });
    assert.equal(ingressInsightsResponse.status, 200);
    const ingressInsightsHtml = await ingressInsightsResponse.text();
    assert.ok(
      ingressInsightsHtml.includes(
        '<link rel="icon" type="image/svg+xml" href="/api/hassio_ingress/secret_token/favicon.svg" />',
      ),
    );
    assert.ok(
      ingressInsightsHtml.includes(
        'src="/api/hassio_ingress/secret_token/registry/dependency-graph/echarts.min.js"',
      ),
    );

    const settingsResponse = await fetch(`${baseUrl}/settings`);
    assert.equal(settingsResponse.status, 200);
    const settingsHtml = await settingsResponse.text();
    assert.ok(settingsHtml.includes('/api/settings'));
    assert.ok(settingsHtml.includes('section-notifications'));
    assert.ok(settingsHtml.includes('announcement-triggers-table-body'));
    assert.ok(settingsHtml.includes('add-announcement-trigger'));

    const ingressResponse = await fetch(`${baseUrl}/settings`, {
      headers: {'X-Ingress-Path': '/api/hassio_ingress/secret_token/'},
    });
    assert.equal(ingressResponse.status, 200);
    const ingressHtml = await ingressResponse.text();
    assert.ok(
      ingressHtml.includes(
        '<link rel="icon" type="image/svg+xml" href="/api/hassio_ingress/secret_token/favicon.svg" />',
      ),
    );
    assert.ok(ingressHtml.includes('/api/hassio_ingress/secret_token/api/settings'));
    assert.ok(ingressHtml.includes('/api/hassio_ingress/secret_token/registry/dependency-graph'));
  });

  it('serves the aq_indoor SVG favicon at /favicon.svg and /favicon.ico', async () => {
    const {server, baseUrl} = await startSettingsTestServer(() => undefined);
    activeServers.push(server);

    for (const faviconPath of ['/favicon.svg', '/favicon.ico']) {
      const faviconResponse = await fetch(`${baseUrl}${faviconPath}`);
      assert.equal(faviconResponse.status, 200);
      assert.match(faviconResponse.headers.get('content-type') ?? '', /^image\/svg\+xml/);
      assert.equal(faviconResponse.headers.get('cache-control'), 'public, max-age=86400');

      const faviconSvgBody = await faviconResponse.text();
      assert.ok(faviconSvgBody.includes('viewBox="0 -960 960 960"'));
      assert.ok(faviconSvgBody.includes('#e3e3e3'));
      assert.ok(faviconSvgBody.includes('M550-280q20 0 39-8t33-22l39-39'));
    }
  });

  it('enforces Ingress proxy IP restriction when restrictToIngressProxy is true while keeping /health open', async () => {
    const {server, baseUrl} = await startSettingsTestServer(() => undefined, {
      restrictToIngressProxy: true,
    });
    activeServers.push(server);

    const healthResponse = await fetch(`${baseUrl}/health`);
    assert.equal(healthResponse.status, 200);

    const blockedRootResponse = await fetch(`${baseUrl}/`);
    assert.equal(blockedRootResponse.status, 403);

    const blockedApiResponse = await fetch(`${baseUrl}/api/settings`);
    assert.equal(blockedApiResponse.status, 403);
  });

  it('serves GET /api/settings and handles valid, validation-error, and Supervisor-error PUT /api/settings', async () => {
    const activeConfig = createValidConfigFixture();
    let mode: 'success' | 'validation_error' | 'supervisor_error' = 'success';

    const mockHomeManager = {
      isContainerMode: true,
      getConfig: () => activeConfig,
      async getAvailableHomeAssistantOptions() {
        return {
          areas: [{id: 'living_room', name: 'Living Room'}],
          sensors: [
            {
              id: 'sensor.outdoor_temperature',
              name: 'Outdoor Temperature',
              domain: 'sensor',
              deviceClass: 'temperature',
            },
          ],
        };
      },
      async updateConfig(candidateConfig: unknown) {
        if (mode === 'validation_error') {
          throw new ConfigValidationError('Validation failed', {indoor_target_temperature: 'Must be 0..50'});
        }
        if (mode === 'supervisor_error') {
          throw new SupervisorPersistenceError('Supervisor unavailable', 503);
        }
        return {
          config: candidateConfig as AppConfig,
          reloadMode: 'reactive' as const,
          changedKeys: ['indoor_target_temperature' as const],
          updatedConfigEntities: ['#config_room_living_room_indoor_target_temperature'],
        };
      },
    } as unknown as HaicHomeManager;

    const mockHome = {} as IndoorClimateHome;
    const {server, baseUrl} = await startSettingsTestServer(() => mockHome, {
      homeManager: mockHomeManager,
    });
    activeServers.push(server);

    const getResponse = await fetch(`${baseUrl}/api/settings`);
    assert.equal(getResponse.status, 200);
    const getPayload = (await getResponse.json()) as {
      config: AppConfig;
      metadata: Record<string, {codeHint?: string; optionalDeviceClass?: string; reloadMode?: string; section: string; unit?: string}>;
      areas: Array<{id: string; name: string}>;
      sensors: Array<{id: string}>;
      inAppContainer: boolean;
    };
    assert.equal(getPayload.config.indoor_target_temperature, 20);
    assert.equal(getPayload.areas.length, 1);
    assert.equal(getPayload.sensors.length, 1);
    assert.equal(getPayload.inAppContainer, true);
    assert.equal(getPayload.metadata.next_alarm_sensor?.section, 'sensors');
    assert.equal(getPayload.metadata.next_alarm_sensor?.optionalDeviceClass, 'timestamp');
    assert.equal(getPayload.metadata.notification_script?.section, 'notifications');
    assert.ok(getPayload.metadata.notification_script?.codeHint?.includes('voice_announcement_message'));
    assert.equal(getPayload.metadata.notification_schedule?.section, 'notifications');
    assert.equal(getPayload.metadata.notification_cooldown?.section, 'notifications');
    assert.equal(getPayload.metadata.notification_cooldown?.unit, 'min');
    assert.equal(getPayload.metadata.announcement_triggers?.section, 'notifications');
    assert.equal(getPayload.metadata.announcement_triggers?.reloadMode, 'structural');

    mode = 'success';
    const putSuccessResponse = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({...activeConfig, indoor_target_temperature: 21}),
    });
    assert.equal(putSuccessResponse.status, 200);
    const putSuccessPayload = (await putSuccessResponse.json()) as {reloadMode: string};
    assert.equal(putSuccessPayload.reloadMode, 'reactive');

    mode = 'validation_error';
    const putValidationResponse = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({...activeConfig, indoor_target_temperature: 99}),
    });
    assert.equal(putValidationResponse.status, 400);
    const putValidationPayload = (await putValidationResponse.json()) as {fieldErrors: Record<string, string>};
    assert.ok(putValidationPayload.fieldErrors.indoor_target_temperature);

    mode = 'supervisor_error';
    const putSupervisorResponse = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(activeConfig),
    });
    assert.equal(putSupervisorResponse.status, 502);
  });

  it('serves /api/insights/live and /api/insights/history with validation and Home initialization checks', async () => {
    let activeHome: IndoorClimateHome | undefined = undefined;
    const {server, baseUrl} = await startSettingsTestServer(() => activeHome);
    activeServers.push(server);

    const uninitializedLiveResponse = await fetch(`${baseUrl}/api/insights/live`);
    assert.equal(uninitializedLiveResponse.status, 503);

    const uninitializedHistoryResponse = await fetch(`${baseUrl}/api/insights/history?areaId=office`);
    assert.equal(uninitializedHistoryResponse.status, 503);

    const officeBadWeatherSensor = createSignalStub(
      'haic_office_ventilation_necessity_due_to_bad_weather',
      0,
    );
    const officeArea = {
      id: 'office',
      name: 'Office',
      ventilationNecessitySensor: createSignalStub('haic_office_ventilation_necessity', 0.42, {
        sensors: [officeBadWeatherSensor],
        badWeatherSensor: officeBadWeatherSensor,
      }),
      moldRiskSensor: null,
      temperatureSensor: null,
      targetTemperatureSensor: createSignalStub('haic_office_target_temperature', 20),
      relativeHumiditySensor: null,
      absoluteHumiditySensor: null,
      dewPointTemperatureSensor: null,
      outerWallsInnerSurfaceTemperatureSensor: null,
      carbonDioxideSensor: null,
      windowSensors: [],
      heatingSchedule: null,
      preheatOffsetSensor: null,
      temperatureControl: {
        mainThermostat: null,
        targetPreset: 'eco',
        activeReason: 'inactive',
        manualOverrideEndsAt: null,
      },
      getLastAggregatedVentilationEvent: () => null,
      getLastVentilationIntervalMatching: () => null,
      getVentilationIntervals: () => [],
    };

    let interactiveHistoryCallCount = 0;
    activeHome = {
      appConfig: createValidConfigFixture(),
      api: {
        sendInteractiveRequest: async () => {
          interactiveHistoryCallCount += 1;
          return [
            [
              {
                entity_id: 'sensor.haic_office_ventilation_necessity',
                state: '0.42',
                last_changed: '2026-12-09T12:00:00.000+01:00',
              },
            ],
          ];
        },
      },
      outdoorTemperatureSensor: createSignalStub('sensor.outdoor_temperature', 6.5),
      outdoorRelativeHumiditySensor: createSignalStub('sensor.outdoor_humidity', 80),
      outdoorAbsoluteHumiditySensor: createSignalStub('haic_outdoor_absolute_humidity', 6.0),
      outdoorDewPointTemperatureSensor: createSignalStub('haic_outdoor_dew_point_temperature', 3.2),
      weatherSensor: createSignalStub('weather.home', 'cloudy'),
      outdoorAirQualitySensor: null,
      nextAlarmSensor: null,
      areas: new Map([['office', officeArea]]),
    } as unknown as IndoorClimateHome;
    (officeArea as unknown as {home: IndoorClimateHome}).home = activeHome;

    const liveResponse = await fetch(`${baseUrl}/api/insights/live`);
    assert.equal(liveResponse.status, 200);
    const livePayload = (await liveResponse.json()) as {areas: Array<{areaId: string; ventilationNecessity: number}>};
    assert.equal(livePayload.areas.length, 1);
    assert.equal(livePayload.areas[0]!.areaId, 'office');
    assert.equal(livePayload.areas[0]!.ventilationNecessity, 0.42);

    const missingAreaResponse = await fetch(`${baseUrl}/api/insights/history`);
    assert.equal(missingAreaResponse.status, 400);

    const invalidHoursResponse = await fetch(`${baseUrl}/api/insights/history?areaId=office&hours=12`);
    assert.equal(invalidHoursResponse.status, 400);

    const unknownAreaResponse = await fetch(`${baseUrl}/api/insights/history?areaId=attic&hours=24`);
    assert.equal(unknownAreaResponse.status, 404);

    const historyResponse = await fetch(`${baseUrl}/api/insights/history?areaId=office&hours=72`);
    assert.equal(historyResponse.status, 200);
    const historyPayload = (await historyResponse.json()) as {
      areaId: string;
      hours: number;
      timeline: {ventilationNecessity: [number, number][]};
    };
    assert.equal(historyPayload.areaId, 'office');
    assert.equal(historyPayload.hours, 72);
    assert.equal(historyPayload.timeline.ventilationNecessity.length, 1);
    assert.equal(interactiveHistoryCallCount, 1);

    // Second request within the 30s TTL should be served from cache without calling HA again.
    const cachedHistoryResponse = await fetch(`${baseUrl}/api/insights/history?areaId=office&hours=72`);
    assert.equal(cachedHistoryResponse.status, 200);
    assert.equal(interactiveHistoryCallCount, 1);
  });

  it('returns HTTP 500 immediately when an unhandled error is thrown inside a route', async () => {
    const {server, baseUrl} = await startSettingsTestServer(() => {
      throw new Error('Unexpected boom');
    });
    activeServers.push(server);

    const errorResponse = await fetch(`${baseUrl}/api/insights/live`);
    assert.equal(errorResponse.status, 500);
    const errorPayload = (await errorResponse.json()) as {error: string};
    assert.deepEqual(errorPayload, {error: 'Internal Server Error'});
  });
});

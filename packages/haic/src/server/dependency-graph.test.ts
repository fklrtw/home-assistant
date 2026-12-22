import assert from 'node:assert/strict';
import * as http from 'node:http';
import type {AddressInfo} from 'node:net';
import {afterEach, describe, it} from 'node:test';
import {type API, ComputedEntity, Entity, Registry} from '@fklrtw/has';
import type {DependencyGraphData} from '@fklrtw/haui';
import pino from 'pino';
import type {IndoorClimateHome} from '../features/indoor-climate.js';
import {createHttpRequestHandler} from './http-server.js';

/**
 * Create a {@link Registry} instance backed by a silent logger and a minimal mock API
 * so HTTP dependency graph endpoints can be tested in isolation.
 */
function createTestRegistry(): Registry {
  const mockApi = {
    async sendEntityState() {
      // No-op for unit tests
    },
    async getScheduleDefinition() {
      return {};
    },
  } as unknown as API;
  const silentLogger = pino({level: 'silent'});

  return new Registry(mockApi, silentLogger);
}

/**
 * Start an ephemeral HTTP server on `127.0.0.1` port `0` using
 * {@link createHttpRequestHandler} and return its base URL along with a close helper.
 *
 * @param getHome - Accessor returning the active {@link Home} instance or `undefined`.
 * @returns Running server handle and base URL string.
 */
async function startTestHttpServer(getHome: () => IndoorClimateHome | undefined): Promise<{
  baseUrl: string;
  server: http.Server;
}> {
  const silentLogger = pino({level: 'silent'});
  const requestHandler = createHttpRequestHandler(getHome, silentLogger);
  const server = http.createServer(requestHandler);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });

  const serverAddress = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${serverAddress.port}`,
    server,
  };
}

describe('HTTP server dependency graph endpoints', () => {
  const activeRegistries: Registry[] = [];
  const activeServers: http.Server[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const runningServer = activeServers.pop()!;
      await new Promise<void>((resolve, reject) => {
        runningServer.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }

    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('serves /health, HTML UI, local ECharts bundle, 503 when uninitialized, and 400 for unknown paths', async () => {
    const {baseUrl, server} = await startTestHttpServer(() => undefined);
    activeServers.push(server);

    const healthResponse = await fetch(`${baseUrl}/health`);
    assert.equal(healthResponse.status, 200);
    assert.equal(await healthResponse.text(), 'Hi!\n');

    const htmlResponse = await fetch(`${baseUrl}/registry/dependency-graph`);
    assert.equal(htmlResponse.status, 200);
    assert.match(htmlResponse.headers.get('content-type') ?? '', /^text\/html/);
    const htmlBody = await htmlResponse.text();
    assert.ok(htmlBody.includes('/registry/dependency-graph/echarts.min.js'));

    const echartsResponse = await fetch(`${baseUrl}/registry/dependency-graph/echarts.min.js`);
    assert.equal(echartsResponse.status, 200);
    assert.match(echartsResponse.headers.get('content-type') ?? '', /^application\/javascript/);
    const echartsBody = await echartsResponse.text();
    assert.ok(echartsBody.length > 10_000);
    assert.ok(echartsBody.includes('echarts'));

    const uninitializedDataResponse = await fetch(`${baseUrl}/registry/dependency-graph/data`);
    assert.equal(uninitializedDataResponse.status, 503);

    const uninitializedEventsResponse = await fetch(`${baseUrl}/registry/dependency-graph/events`);
    assert.equal(uninitializedEventsResponse.status, 503);

    const unknownRouteResponse = await fetch(`${baseUrl}/non-existent-route`);
    assert.equal(unknownRouteResponse.status, 400);
  });

  it('serves serialized graph JSON and registry maps once Home is initialized', async () => {
    const registry = createTestRegistry();
    const silentLogger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const outdoorSensor = new Entity<number>('sensor.outdoor_humidity', 'Outdoor Humidity', registry, silentLogger);
    outdoorSensor.value = 64;

    const computedSensor = new ComputedEntity<number>(
      'haic_outdoor_humidity_doubled',
      'Outdoor Humidity Doubled',
      registry,
      () => (outdoorSensor.value ?? 0) * 2,
      {minimumLatency: 0},
      silentLogger,
    );
    computedSensor.update();

    const mockHome = {registry} as unknown as IndoorClimateHome;
    const {baseUrl, server} = await startTestHttpServer(() => mockHome);
    activeServers.push(server);

    const dataResponse = await fetch(`${baseUrl}/registry/dependency-graph/data`);
    assert.equal(dataResponse.status, 200);
    assert.match(dataResponse.headers.get('content-type') ?? '', /^application\/json/);

    const graphPayload = (await dataResponse.json()) as DependencyGraphData;
    assert.equal(graphPayload.nodeCount, 2);
    assert.equal(graphPayload.edgeCount, 1);
    assert.deepEqual(graphPayload.links, [
      {source: 'sensor.outdoor_humidity', target: 'haic_outdoor_humidity_doubled'},
    ]);

    const dependencyMapResponse = await fetch(`${baseUrl}/registry/dependency-map`);
    assert.equal(dependencyMapResponse.status, 200);
    assert.match(dependencyMapResponse.headers.get('content-type') ?? '', /^application\/json/);

    const updateMapResponse = await fetch(`${baseUrl}/registry/update-map`);
    assert.equal(updateMapResponse.status, 200);
    assert.match(updateMapResponse.headers.get('content-type') ?? '', /^application\/json/);
  });

  it('streams SSE entity_updated and reload events on /registry/dependency-graph/events', async () => {
    const registry = createTestRegistry();
    const silentLogger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const temperatureSensor = new Entity<number>(
      'sensor.living_room_temperature',
      'Living Room Temperature',
      registry,
      silentLogger,
    );

    const mockHome = {registry} as unknown as IndoorClimateHome;
    const {baseUrl, server} = await startTestHttpServer(() => mockHome);
    activeServers.push(server);

    const receivedStreamChunks: string[] = [];

    await new Promise<void>((resolve, reject) => {
      const sseRequest = http.get(`${baseUrl}/registry/dependency-graph/events`, (sseResponse) => {
        try {
          assert.equal(sseResponse.statusCode, 200);
          assert.match(sseResponse.headers['content-type'] ?? '', /^text\/event-stream/);
          assert.match(sseResponse.headers['cache-control'] ?? '', /no-cache/);
          assert.equal(sseResponse.headers['x-accel-buffering'], 'no');
        } catch (error) {
          sseRequest.destroy();
          reject(error);
          return;
        }

        sseResponse.setEncoding('utf8');
        sseResponse.on('data', (chunk: string) => {
          receivedStreamChunks.push(chunk);
          const combined = receivedStreamChunks.join('');

          if (combined.includes(': connected') && !combined.includes('event: entity_updated')) {
            temperatureSensor.value = 23.4;
          } else if (combined.includes('event: entity_updated') && !combined.includes('event: reload')) {
            registry.destroy();
          }
        });

        sseResponse.on('end', () => {
          resolve();
        });

        sseResponse.on('error', reject);
      });

      sseRequest.on('error', reject);
    });

    const fullStreamText = receivedStreamChunks.join('');
    assert.ok(fullStreamText.includes('event: entity_updated'));
    assert.ok(fullStreamText.includes('"id":"sensor.living_room_temperature"'));
    assert.ok(fullStreamText.includes('"value":"23.4"'));
    assert.ok(fullStreamText.includes('event: reload'));
  });

  it('cleans up SSE listeners when a client disconnects', async () => {
    const registry = createTestRegistry();
    const silentLogger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const sensor = new Entity<number>('sensor.disconnect_test', 'Disconnect Test', registry, silentLogger);
    const mockHome = {registry} as unknown as IndoorClimateHome;
    const {baseUrl, server} = await startTestHttpServer(() => mockHome);
    activeServers.push(server);

    await new Promise<void>((resolve, reject) => {
      const sseRequest = http.get(`${baseUrl}/registry/dependency-graph/events`, (sseResponse) => {
        sseResponse.setEncoding('utf8');
        sseResponse.once('data', () => {
          sseRequest.destroy();
          setTimeout(() => {
            resolve();
          }, 40);
        });
      });

      sseRequest.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ECONNRESET') {
          reject(error);
        }
      });
    });

    // Updating the sensor after client disconnect must not throw on a closed response.
    sensor.value = 123;
  });
});

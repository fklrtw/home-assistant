import assert from 'node:assert/strict';
import * as http from 'node:http';
import type {AddressInfo} from 'node:net';
import {afterEach, describe, it} from 'node:test';
import pino from 'pino';
import {API} from './api.js';

describe('API.createAuth', () => {
  it('routes Supervisor Core proxy URLs to ws://supervisor/core/websocket', () => {
    const logger = pino({level: 'silent'});

    const apiWithoutTrailingSlash = new API('http://supervisor/core', 'supervisor-token', {minimumQueueDelayMs: 0}, logger);
    const apiWithTrailingSlash = new API('http://supervisor/core/', 'supervisor-token', {minimumQueueDelayMs: 0}, logger);

    assert.equal(apiWithoutTrailingSlash.createAuth().wsUrl, 'ws://supervisor/core/websocket');
    assert.equal(apiWithTrailingSlash.createAuth().wsUrl, 'ws://supervisor/core/websocket');
  });

  it('uses standard /api/websocket paths for direct Home Assistant URLs', () => {
    const logger = pino({level: 'silent'});

    const httpApi = new API('http://localhost:8123', 'dev-token', {minimumQueueDelayMs: 0}, logger);
    const httpsApi = new API('https://homeassistant.local:8123/', 'dev-token', {minimumQueueDelayMs: 0}, logger);

    assert.equal(httpApi.createAuth().wsUrl, 'ws://localhost:8123/api/websocket');
    assert.equal(httpsApi.createAuth().wsUrl, 'wss://homeassistant.local:8123/api/websocket');
  });
});

describe('API.sendInteractiveRequest', () => {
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

  it('bypasses #queueTail so interactive reads resolve while queued requests are busy', async () => {
    let releaseSlowBackgroundRequest!: () => void;
    const slowBackgroundGate = new Promise<void>((resolve) => {
      releaseSlowBackgroundRequest = resolve;
    });

    const server = http.createServer(async (request, response) => {
      if (request.url === '/api/slow-background') {
        await slowBackgroundGate;
        response.writeHead(200, {'Content-Type': 'application/json'});
        response.end(JSON.stringify({source: 'background'}));
        return;
      }

      if (request.url === '/api/fast-interactive') {
        response.writeHead(200, {'Content-Type': 'application/json'});
        response.end(JSON.stringify({source: 'interactive'}));
        return;
      }

      response.writeHead(500, {'Content-Type': 'text/plain'});
      response.end('Internal Error');
    });

    activeServers.push(server);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });

    const address = server.address() as AddressInfo;
    const api = new API(
      `http://127.0.0.1:${address.port}`,
      'test-token',
      {minimumQueueDelayMs: 0},
      pino({level: 'silent'}),
    );

    const backgroundPromise = api.sendRequest<{source: string}>('slow-background');
    const interactiveResult = await api.sendInteractiveRequest<{source: string}>('fast-interactive');
    assert.equal(interactiveResult.source, 'interactive');

    releaseSlowBackgroundRequest();
    const backgroundResult = await backgroundPromise;
    assert.equal(backgroundResult.source, 'background');
  });

  it('aborts immediately when the caller AbortSignal triggers and fails fast on HTTP errors', async () => {
    const server = http.createServer((request, response) => {
      if (request.url === '/api/error-endpoint') {
        response.writeHead(500, {'Content-Type': 'text/plain'});
        response.end('Server Error');
        return;
      }
      // Leave /api/hanging-endpoint open until aborted.
    });

    activeServers.push(server);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });

    const address = server.address() as AddressInfo;
    const api = new API(
      `http://127.0.0.1:${address.port}`,
      'test-token',
      {minimumQueueDelayMs: 0},
      pino({level: 'silent'}),
    );

    await assert.rejects(
      () => api.sendInteractiveRequest('error-endpoint'),
      /HTTP error! status: 500/,
    );

    const abortController = new AbortController();
    const pendingPromise = api.sendInteractiveRequest('hanging-endpoint', {
      signal: abortController.signal,
    });
    abortController.abort();

    await assert.rejects(pendingPromise, (error: unknown) => {
      return error instanceof Error && error.name === 'AbortError';
    });
  });
});

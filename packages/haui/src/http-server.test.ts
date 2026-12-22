import assert from 'node:assert/strict';
import * as http from 'node:http';
import type {AddressInfo} from 'node:net';
import {afterEach, describe, it} from 'node:test';
import {type API, Registry} from '@fklrtw/has';
import pino from 'pino';
import {
  createHauiRequestHandler,
  HTTP_HEADERS_TIMEOUT_MILLISECONDS,
  HTTP_REQUEST_TIMEOUT_MILLISECONDS,
  isIngressProxyAddress,
  sendJsonResponse,
  type HauiRequestHandlerOptions,
} from './http-server.js';

/**
 * Start a disposable local HTTP server running {@link createHauiRequestHandler}.
 */
async function startTestServer(options: Omit<HauiRequestHandlerOptions, 'logger'>): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  const server = http.createServer(
    createHauiRequestHandler({
      ...options,
      logger: pino({level: 'silent'}),
    }),
  );
  server.headersTimeout = HTTP_HEADERS_TIMEOUT_MILLISECONDS;
  server.requestTimeout = HTTP_REQUEST_TIMEOUT_MILLISECONDS;

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address() as AddressInfo;
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
}

describe('createHauiRequestHandler', () => {
  const activeServers: http.Server[] = [];
  const activeRegistries: Registry[] = [];

  afterEach(async () => {
    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
    while (activeServers.length > 0) {
      const server = activeServers.pop()!;
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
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

  it('keeps /health open while enforcing Ingress proxy restriction on other routes', async () => {
    const {server, baseUrl} = await startTestServer({
      getRegistry: () => undefined,
      restrictToIngressProxy: true,
    });
    activeServers.push(server);

    const healthResponse = await fetch(`${baseUrl}/health`);
    assert.equal(healthResponse.status, 200);
    assert.equal(await healthResponse.text(), 'Hi!\n');

    const blockedResponse = await fetch(`${baseUrl}/registry/dependency-graph`);
    assert.equal(blockedResponse.status, 403);
  });

  it('serves configured favicon, dependency graph HTML/data, custom routes, and returns 500 on unhandled errors', async () => {
    const mockApi = {
      async sendEntityState() {
        // No-op for unit tests
      },
    } as unknown as API;
    const registry = new Registry(mockApi, pino({level: 'silent'}));
    activeRegistries.push(registry);

    const faviconSvg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    const {server, baseUrl} = await startTestServer({
      getRegistry: () => registry,
      faviconSvg,
      navigationItems: [
        {id: 'home', label: 'Home', path: '/'},
        {id: 'dependency-graph', label: 'Dependency Graph', path: '/registry/dependency-graph'},
      ],
      handleRoute: (context) => {
        if (context.method === 'GET' && context.pathname === '/custom') {
          sendJsonResponse(context.response, 200, {ok: true});
          return true;
        }
        if (context.method === 'GET' && context.pathname === '/boom') {
          throw new Error('Route failure');
        }
        return false;
      },
    });
    activeServers.push(server);

    const faviconResponse = await fetch(`${baseUrl}/favicon.svg`);
    assert.equal(faviconResponse.status, 200);
    assert.equal(await faviconResponse.text(), faviconSvg);

    const graphHtmlResponse = await fetch(`${baseUrl}/registry/dependency-graph`);
    assert.equal(graphHtmlResponse.status, 200);
    const graphHtml = await graphHtmlResponse.text();
    assert.ok(graphHtml.includes('href="/" class="nav-tab"'));

    const graphDataResponse = await fetch(`${baseUrl}/registry/dependency-graph/data`);
    assert.equal(graphDataResponse.status, 200);

    const customResponse = await fetch(`${baseUrl}/custom`);
    assert.equal(customResponse.status, 200);
    assert.deepEqual(await customResponse.json(), {ok: true});

    const boomResponse = await fetch(`${baseUrl}/boom`);
    assert.equal(boomResponse.status, 500);
    assert.deepEqual(await boomResponse.json(), {error: 'Internal Server Error'});

    const unknownResponse = await fetch(`${baseUrl}/unknown-route`);
    assert.equal(unknownResponse.status, 400);
  });
});

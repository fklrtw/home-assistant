import {readFile} from 'node:fs/promises';
import type * as http from 'node:http';
import {createSafeReplacer, type Registry} from '@fklrtw/has';
import type {Logger} from 'pino';
import {
  buildDependencyGraphData,
  renderDependencyGraphHtml,
  resolveEchartsScriptPath,
} from './dependency-graph.js';
import {
  normalizeIngressBasePath,
  renderAppNavigationHtml,
  type UiNavigationItem,
} from './ui-shell.js';

/**
 * Home Assistant Supervisor Ingress proxy IPv4 address inside the internal Hass.io network.
 */
const SUPERVISOR_INGRESS_PROXY_ADDRESS = '172.30.32.2';

/**
 * Interval in milliseconds between Server-Sent Events keepalive comments.
 */
const SSE_HEARTBEAT_INTERVAL_MILLISECONDS = 25_000;

/**
 * Maximum time in milliseconds the HTTP server waits to receive complete request headers.
 */
export const HTTP_HEADERS_TIMEOUT_MILLISECONDS = 15_000;

/**
 * Maximum time in milliseconds the HTTP server waits to receive the entire request.
 * Long-lived Server-Sent Events endpoints opt out via `setTimeout(0)`.
 */
export const HTTP_REQUEST_TIMEOUT_MILLISECONDS = 30_000;

/**
 * Send a JSON response with the given HTTP status code.
 *
 * @param response - Outgoing HTTP server response.
 * @param statusCode - HTTP status code.
 * @param payload - Serializable JSON body.
 */
export function sendJsonResponse(response: http.ServerResponse, statusCode: number, payload: unknown): void {
  response.writeHead(statusCode, {'Content-Type': 'application/json; charset=utf-8'});
  response.end(JSON.stringify(payload));
}

/**
 * Send a `503 Service Unavailable` JSON response when the application host
 * has not finished initializing yet.
 *
 * @param response - Outgoing HTTP server response.
 * @param message - Optional error message override.
 */
export function sendNotInitializedResponse(
  response: http.ServerResponse,
  message = 'Home is not initialized yet.',
): void {
  sendJsonResponse(response, 503, {error: message});
}

/**
 * Check whether an incoming socket address belongs to Home Assistant's Supervisor Ingress proxy.
 *
 * @param remoteAddress - `request.socket.remoteAddress` value.
 * @returns `true` if the connection originates from `172.30.32.2` (IPv4 or IPv4-mapped IPv6).
 */
export function isIngressProxyAddress(remoteAddress: string | undefined): boolean {
  return (
    remoteAddress === SUPERVISOR_INGRESS_PROXY_ADDRESS ||
    remoteAddress === `::ffff:${SUPERVISOR_INGRESS_PROXY_ADDRESS}`
  );
}

/**
 * Parsed request context passed to an application's custom route handler callback.
 */
export interface HauiRouteContext {
  /** Incoming Node.js HTTP request. */
  readonly request: http.IncomingMessage;
  /** Outgoing Node.js HTTP response. */
  readonly response: http.ServerResponse;
  /** Parsed URL object constructed from `request.url`. */
  readonly parsedUrl: URL;
  /** Normalized pathname (e.g. `'/api/settings'`). */
  readonly pathname: string;
  /** Uppercase HTTP method (e.g. `'GET'`, `'PUT'`). */
  readonly method: string;
  /** Normalized `X-Ingress-Path` prefix or `''`. */
  readonly ingressBasePath: string;
}

/**
 * Configuration options for {@link createHauiRequestHandler}.
 */
export interface HauiRequestHandlerOptions {
  /** Accessor returning the active `@fklrtw/has` {@link Registry} once initialized. */
  readonly getRegistry: () => Registry | undefined;
  /** Pino logger used for request logging and error reporting. */
  readonly logger: Logger;
  /**
   * When `true`, restricts all routes except `/health` to the Home Assistant Supervisor
   * Ingress proxy (`172.30.32.2` / `::ffff:172.30.32.2`).
   */
  readonly restrictToIngressProxy?: boolean | undefined;
  /** Optional inline SVG served at `/favicon.svg` and `/favicon.ico`. */
  readonly faviconSvg?: string | undefined;
  /** Optional navigation tabs rendered inside the dependency graph page. */
  readonly navigationItems?: readonly UiNavigationItem[] | undefined;
  /** Optional prefix for `localStorage` UI state keys in the dependency graph page (defaults to `'haui'`). */
  readonly storageKeyPrefix?: string | undefined;
  /** Optional brand label shown in the dependency graph toolbar (defaults to `'App'`). */
  readonly brandLabel?: string | undefined;
  /** Optional application-specific route handler invoked for routes not handled by `@fklrtw/haui`. */
  readonly handleRoute?: ((context: HauiRouteContext) => Promise<boolean> | boolean) | undefined;
}

/**
 * Create a reusable Home Assistant Ingress-safe HTTP request listener providing:
 * - `GET /health` (always reachable without Ingress IP restriction)
 * - Optional Supervisor Ingress proxy IP guard
 * - Optional inline SVG favicon at `/favicon.svg` and `/favicon.ico`
 * - Dependency graph UI, cached ECharts bundle, JSON snapshots, and SSE updates under `/registry/*`
 * - Top-level error handling returning HTTP `500` instead of hanging sockets
 * - Delegation of remaining routes to `options.handleRoute`
 *
 * @param options - Handler configuration and optional application route callback.
 * @returns Node.js `http.RequestListener`.
 */
export function createHauiRequestHandler(options: HauiRequestHandlerOptions): http.RequestListener {
  let cachedEchartsScriptBuffer: Buffer | null = null;

  return async (request: http.IncomingMessage, response: http.ServerResponse): Promise<void> => {
    try {
      options.logger.info(request.url);

      const parsedUrl = new URL(request.url ?? '/', 'http://localhost');
      const pathname = parsedUrl.pathname;
      const method = (request.method ?? 'GET').toUpperCase();

      if (pathname === '/health') {
        response.writeHead(200, {'Content-Type': 'text/plain'});
        response.end('Hi!\n');
        return;
      }

      if (options.restrictToIngressProxy && !isIngressProxyAddress(request.socket.remoteAddress)) {
        options.logger.warn(
          `Rejected non-Ingress request to ${pathname} from ${request.socket.remoteAddress ?? 'unknown'}.`,
        );
        response.writeHead(403, {'Content-Type': 'text/plain; charset=utf-8'});
        response.end('Forbidden: Direct access outside Home Assistant Ingress is disabled.\n');
        return;
      }

      const ingressBasePath = normalizeIngressBasePath(request.headers['x-ingress-path']);

      if (
        method === 'GET' &&
        typeof options.faviconSvg === 'string' &&
        (pathname === '/favicon.svg' || pathname === '/favicon.ico')
      ) {
        response.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=86400',
        });
        response.end(options.faviconSvg);
        return;
      }

      if (method === 'GET' && pathname === '/registry/dependency-graph') {
        const renderOptions: {
          navigationHtml?: string;
          storageKeyPrefix?: string;
        } = {};
        if (typeof options.navigationItems !== 'undefined') {
          const navigationOptions: {
            brandLabel?: string;
            navigationItems: readonly UiNavigationItem[];
          } = {
            navigationItems: options.navigationItems,
          };
          if (typeof options.brandLabel === 'string') {
            navigationOptions.brandLabel = options.brandLabel;
          }
          renderOptions.navigationHtml = renderAppNavigationHtml(
            'dependency-graph',
            ingressBasePath,
            navigationOptions,
          );
        }
        if (typeof options.storageKeyPrefix === 'string') {
          renderOptions.storageKeyPrefix = options.storageKeyPrefix;
        }
        response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
        response.end(renderDependencyGraphHtml(ingressBasePath, renderOptions));
        return;
      }

      if (method === 'GET' && pathname === '/registry/dependency-graph/echarts.min.js') {
        try {
          if (cachedEchartsScriptBuffer === null) {
            cachedEchartsScriptBuffer = await readFile(resolveEchartsScriptPath());
          }

          response.writeHead(200, {
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'public, max-age=86400',
          });
          response.end(cachedEchartsScriptBuffer);
        } catch (error) {
          options.logger.error({error}, 'Failed to serve Apache ECharts browser bundle.');
          response.writeHead(500, {'Content-Type': 'text/plain; charset=utf-8'});
          response.end('Failed to load ECharts bundle.\n');
        }
        return;
      }

      if (pathname === '/registry/dependency-map') {
        const activeRegistry = options.getRegistry();
        if (typeof activeRegistry === 'undefined') {
          sendNotInitializedResponse(response);
          return;
        }

        response.writeHead(200, {'Content-Type': 'application/json'});
        response.end(JSON.stringify(activeRegistry.getDependencyMap(), createSafeReplacer(), 2));
        return;
      }

      if (pathname === '/registry/update-map') {
        const activeRegistry = options.getRegistry();
        if (typeof activeRegistry === 'undefined') {
          sendNotInitializedResponse(response);
          return;
        }

        response.writeHead(200, {'Content-Type': 'application/json'});
        response.end(JSON.stringify(activeRegistry.getUpdateMap(), createSafeReplacer(), 2));
        return;
      }

      if (pathname === '/registry/dependency-graph/data') {
        const activeRegistry = options.getRegistry();
        if (typeof activeRegistry === 'undefined') {
          sendNotInitializedResponse(response);
          return;
        }

        const dependencyGraphData = buildDependencyGraphData(activeRegistry);
        response.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
        response.end(JSON.stringify(dependencyGraphData));
        return;
      }

      if (method === 'GET' && pathname === '/registry/dependency-graph/events') {
        const activeRegistry = options.getRegistry();
        if (typeof activeRegistry === 'undefined') {
          sendNotInitializedResponse(response);
          return;
        }

        request.setTimeout(0);
        response.setTimeout(0);
        response.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        response.flushHeaders?.();
        response.write(': connected\n\n');

        let isCleanedUp = false;
        let unsubscribeEntityUpdated: (() => void) | null = null;
        let unsubscribeDestroy: (() => void) | null = null;
        let heartbeatInterval: ReturnType<typeof setInterval> | null = null;

        const cleanup = (): void => {
          if (isCleanedUp) {
            return;
          }
          isCleanedUp = true;

          if (heartbeatInterval !== null) {
            clearInterval(heartbeatInterval);
            heartbeatInterval = null;
          }

          if (unsubscribeEntityUpdated !== null) {
            unsubscribeEntityUpdated();
            unsubscribeEntityUpdated = null;
          }

          if (unsubscribeDestroy !== null) {
            unsubscribeDestroy();
            unsubscribeDestroy = null;
          }

          request.off('close', cleanup);
          response.off('close', cleanup);
        };

        unsubscribeEntityUpdated = activeRegistry.onEntityUpdated((entityUpdateEvent) => {
          if (!response.writableEnded) {
            response.write(`event: entity_updated\ndata: ${JSON.stringify(entityUpdateEvent)}\n\n`);
          }
        });

        unsubscribeDestroy = activeRegistry.onDestroy(() => {
          if (!response.writableEnded) {
            response.write('event: reload\ndata: {}\n\n');
            response.end();
          }
          cleanup();
        });

        heartbeatInterval = setInterval(() => {
          if (!response.writableEnded) {
            response.write(': keepalive\n\n');
          }
        }, SSE_HEARTBEAT_INTERVAL_MILLISECONDS);

        request.once('close', cleanup);
        response.once('close', cleanup);
        return;
      }

      if (typeof options.handleRoute === 'function') {
        const wasHandled = await options.handleRoute({
          request,
          response,
          parsedUrl,
          pathname,
          method,
          ingressBasePath,
        });
        if (wasHandled || response.writableEnded) {
          return;
        }
      }

      response.writeHead(400, {'Content-Type': 'text/plain'});
      response.end();
    } catch (error: unknown) {
      options.logger.error(
        {error, url: request.url, method: request.method},
        'Unhandled error while processing HTTP request.',
      );
      if (!response.headersSent) {
        sendJsonResponse(response, 500, {error: 'Internal Server Error'});
      } else if (!response.writableEnded) {
        response.end();
      }
    }
  };
}

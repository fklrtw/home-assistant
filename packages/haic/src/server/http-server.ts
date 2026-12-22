import type * as http from 'node:http';
import {
  ConfigValidationError,
  createSafeReplacer,
  SupervisorPersistenceError,
} from '@fklrtw/has';
import {
  createHauiRequestHandler,
  sendJsonResponse,
  sendNotInitializedResponse,
} from '@fklrtw/haui';
import type {Logger} from 'pino';
import type {HaicHomeManager} from '../classes/home-manager.js';
import {CONFIG_FIELD_METADATA} from '../config-schema.js';
import type {IndoorClimateHome} from '../features/indoor-climate.js';
import {
  ALLOWED_INSIGHTS_HISTORY_HOURS,
  buildInsightsLiveSnapshot,
  fetchAreaInsightsHistory,
} from './insights-data.js';
import {renderInsightsPageHtml} from './insights-page.js';
import {renderSettingsPageHtml} from './settings-page.js';
import {HAIC_FAVICON_SVG, HAIC_NAVIGATION_ITEMS} from './ui-config.js';

/**
 * Maximum allowed JSON request body size for `PUT /api/settings` (256 KiB).
 */
const MAX_SETTINGS_BODY_BYTES = 256 * 1024;

/**
 * Optional configuration for {@link createHttpRequestHandler}.
 */
export interface HttpRequestHandlerOptions {
  /**
   * Optional {@link HaicHomeManager} powering `GET /api/settings` and `PUT /api/settings`.
   */
  homeManager?: HaicHomeManager | undefined;

  /**
   * When `true`, restricts all routes except `/health` to the Home Assistant Supervisor
   * Ingress proxy (`172.30.32.2` / `::ffff:172.30.32.2`).
   */
  restrictToIngressProxy?: boolean | undefined;
}

/**
 * Read and parse a JSON request body while enforcing a strict byte limit.
 *
 * @param request - Incoming HTTP request stream.
 * @returns Parsed JSON value.
 */
async function readJsonRequestBody(request: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of request) {
    const bufferChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += bufferChunk.length;

    if (totalBytes > MAX_SETTINGS_BODY_BYTES) {
      throw new Error('Request body exceeds maximum allowed size.');
    }

    chunks.push(bufferChunk);
  }

  const rawBody = Buffer.concat(chunks).toString('utf8');
  return JSON.parse(rawBody);
}

/**
 * Create the HAIC HTTP request listener by composing `@fklrtw/haui`'s
 * {@link createHauiRequestHandler} with HAIC's Insights, Settings, and `/home` routes.
 *
 * @param getHome - Accessor returning the active {@link IndoorClimateHome} once initialized.
 * @param logger - Pino logger instance used to log incoming requests and errors.
 * @param options - Optional {@link HomeManager} and Ingress proxy restriction settings.
 * @returns Node.js `http.RequestListener` handler.
 */
export function createHttpRequestHandler(
  getHome: () => IndoorClimateHome | undefined,
  logger: Logger,
  options: HttpRequestHandlerOptions = {},
): http.RequestListener {
  return createHauiRequestHandler({
    getRegistry: () => getHome()?.registry,
    logger,
    restrictToIngressProxy: options.restrictToIngressProxy,
    faviconSvg: HAIC_FAVICON_SVG,
    navigationItems: HAIC_NAVIGATION_ITEMS,
    brandLabel: 'HAIC',
    storageKeyPrefix: 'haic',
    handleRoute: async ({request, response, parsedUrl, pathname, method, ingressBasePath}) => {
      if (method === 'GET' && (pathname === '/' || pathname === '/insights')) {
        response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
        response.end(renderInsightsPageHtml(ingressBasePath));
        return true;
      }

      if (method === 'GET' && pathname === '/settings') {
        response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
        response.end(renderSettingsPageHtml(ingressBasePath));
        return true;
      }

      if (pathname === '/api/settings') {
        const homeManager = options.homeManager;

        if (typeof homeManager === 'undefined' || typeof getHome() === 'undefined') {
          sendNotInitializedResponse(response);
          return true;
        }

        if (method === 'GET') {
          try {
            const availableOptions = await homeManager.getAvailableHomeAssistantOptions();

            sendJsonResponse(response, 200, {
              config: homeManager.getConfig(),
              metadata: CONFIG_FIELD_METADATA,
              areas: availableOptions.areas,
              sensors: availableOptions.sensors,
              inAppContainer: homeManager.isContainerMode,
            });
          } catch (error) {
            logger.error({error}, 'Failed to load Home Assistant areas/sensors for Settings UI.');
            sendJsonResponse(response, 502, {
              error: 'Failed to load Home Assistant areas and sensors.',
            });
          }
          return true;
        }

        if (method === 'PUT') {
          let parsedBody: unknown;

          try {
            parsedBody = await readJsonRequestBody(request);
          } catch (error) {
            sendJsonResponse(response, 400, {
              error: error instanceof Error ? error.message : 'Invalid JSON request body.',
            });
            return true;
          }

          try {
            const updateResult = await homeManager.updateConfig(parsedBody);
            sendJsonResponse(response, 200, updateResult);
          } catch (error) {
            if (error instanceof ConfigValidationError) {
              sendJsonResponse(response, 400, {
                error: error.message,
                fieldErrors: error.fieldErrors,
              });
              return true;
            }

            if (error instanceof SupervisorPersistenceError) {
              logger.error({error}, 'Supervisor rejected configuration persistence.');
              sendJsonResponse(response, 502, {
                error: error.message,
              });
              return true;
            }

            logger.error({error}, 'Unexpected error while updating configuration.');
            sendJsonResponse(response, 500, {
              error: error instanceof Error ? error.message : 'Failed to update configuration.',
            });
          }
          return true;
        }

        response.writeHead(405, {'Content-Type': 'text/plain; charset=utf-8'});
        response.end('Method Not Allowed\n');
        return true;
      }

      const activeHome = getHome();

      if (method === 'GET' && pathname === '/api/insights/live') {
        if (typeof activeHome === 'undefined') {
          sendNotInitializedResponse(response);
          return true;
        }

        sendJsonResponse(response, 200, buildInsightsLiveSnapshot(activeHome));
        return true;
      }

      if (method === 'GET' && pathname === '/api/insights/history') {
        if (typeof activeHome === 'undefined') {
          sendNotInitializedResponse(response);
          return true;
        }

        const areaId = parsedUrl.searchParams.get('areaId')?.trim() ?? '';
        if (areaId.length === 0) {
          sendJsonResponse(response, 400, {error: 'Query parameter "areaId" is required.'});
          return true;
        }

        const rawHoursParameter = parsedUrl.searchParams.get('hours');
        const parsedHours = rawHoursParameter === null ? 24 : Number(rawHoursParameter);
        const isAllowedHours = ALLOWED_INSIGHTS_HISTORY_HOURS.some(
          (allowedHours) => allowedHours === parsedHours,
        );

        if (!isAllowedHours) {
          sendJsonResponse(response, 400, {
            error: `Query parameter "hours" must be one of ${ALLOWED_INSIGHTS_HISTORY_HOURS.join(', ')}.`,
          });
          return true;
        }

        const abortController = new AbortController();
        const handleClientDisconnect = (): void => {
          if (!response.writableEnded) {
            abortController.abort();
          }
        };

        response.once('close', handleClientDisconnect);

        try {
          const historyPayload = await fetchAreaInsightsHistory(
            activeHome,
            areaId,
            parsedHours,
            abortController.signal,
          );
          if (historyPayload === null) {
            sendJsonResponse(response, 404, {error: `Unknown area "${areaId}".`});
            return true;
          }

          if (!response.writableEnded) {
            sendJsonResponse(response, 200, historyPayload);
          }
        } catch (error) {
          if (abortController.signal.aborted || response.writableEnded) {
            return true;
          }

          logger.error({error, areaId, hours: parsedHours}, 'Failed to load area history from Home Assistant.');
          sendJsonResponse(response, 502, {
            error: 'Failed to load historical data from Home Assistant Recorder.',
          });
        } finally {
          response.off('close', handleClientDisconnect);
        }
        return true;
      }

      if (pathname === '/home') {
        if (typeof activeHome === 'undefined') {
          sendNotInitializedResponse(response);
          return true;
        }

        response.writeHead(200, {'Content-Type': 'application/json'});
        response.end(JSON.stringify(activeHome, createSafeReplacer(), 2));
        return true;
      }

      return false;
    },
  });
}

import {Settings} from 'luxon';
import {existsSync} from 'node:fs';
import * as http from 'node:http';
import {env, exit} from 'node:process';
import pino from 'pino';
import {API, ConfigStore} from '@fklrtw/has';
import {
  HTTP_HEADERS_TIMEOUT_MILLISECONDS,
  HTTP_REQUEST_TIMEOUT_MILLISECONDS,
} from '@fklrtw/haui';
import {createIndoorClimateHomeManager, type HaicHomeManager} from './classes/home-manager.js';
import type {AppConfig} from './config.js';
import {validateAppConfig} from './config-schema.js';
import {createHttpRequestHandler} from './server/http-server.js';
import 'dotenv/config';

let homeManager: HaicHomeManager | undefined;

const logger = pino({
  name: 'app',
  level: 'info',
  transport: {
    target: 'pino-pretty',
    options: {
      colorize: true,
      minimumLevel: 'trace',
    },
  },
});

process.on('SIGTERM', () => {
  console.info('Received SIGTERM. Shutting down gracefully...');
  homeManager?.destroy();
  exit(0);
});

process.on('SIGINT', () => {
  console.info('Received SIGINT. Shutting down gracefully...');
  homeManager?.destroy();
  exit(0);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection!');
  console.error(promise);
  console.error(reason);

  exit(1);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception thrown!');
  console.error(error);

  exit(1);
});

try {
  Settings.defaultZone = env.TZ ?? 'Europe/Berlin';

  const inAppContainer = typeof env.SUPERVISOR_TOKEN === 'string' && env.SUPERVISOR_TOKEN.length > 0;

  if (inAppContainer) {
    logger.debug(`Running in app container...`);
  } else {
    logger.debug(`Running in dev environment...`);
  }

  const apiUrl = inAppContainer ? 'http://supervisor/core' : env.HASS_URL;
  logger.debug(`Determined url to be ${apiUrl}...`);

  const token = inAppContainer ? env.SUPERVISOR_TOKEN : env.HASS_TOKEN;

  if (typeof token !== 'string' || token.length === 0 || typeof apiUrl !== 'string' || apiUrl.length === 0) {
    logger.error(`Invalid auth config...`);

    exit(1);
  }

  const optionsFile = inAppContainer ? '/data/options.json' : './config.json';

  if (!existsSync(optionsFile)) {
    logger.error(`Missing ${optionsFile}...`);

    exit(1);
  }

  const configStore = new ConfigStore<AppConfig>({
    inAppContainer,
    supervisorToken: env.SUPERVISOR_TOKEN,
    optionsFilePath: optionsFile,
    logger,
    validate: validateAppConfig,
  });

  const appConfig = await configStore.loadConfig();

  logger.info(appConfig);

  const api = new API(apiUrl, token, {minimumQueueDelayMs: appConfig.api_minimum_queue_delay}, logger);

  await api.connect();

  homeManager = createIndoorClimateHomeManager(appConfig, api, configStore, logger);

  const server = http.createServer(
    createHttpRequestHandler(() => homeManager?.getRuntime()?.climate.home, logger, {
      homeManager,
      restrictToIngressProxy: inAppContainer,
    }),
  );
  server.headersTimeout = HTTP_HEADERS_TIMEOUT_MILLISECONDS;
  server.requestTimeout = HTTP_REQUEST_TIMEOUT_MILLISECONDS;

  // Bind to 0.0.0.0 inside the container so Home Assistant Ingress and the watchdog can reach port 8080.
  const listenHost = inAppContainer ? '0.0.0.0' : 'localhost';

  server.listen(8080, listenHost, () => {
    logger.info(`HTTP server running on ${listenHost}:8080.`);
  });

  await homeManager.initialize();
} catch (error) {
  console.error(error);
  exit(1);
}

import {readFile, writeFile} from 'node:fs/promises';
import type {Logger} from 'pino';

/**
 * Discriminated result returned by a {@link ConfigStoreOptions.validate} callback.
 */
export type ConfigValidationResult<CONFIG> =
  | {valid: true; config: CONFIG}
  | {valid: false; errors: Record<string, string>};

/**
 * Error thrown when validating a configuration payload fails on load or prior to persistence.
 */
export class ConfigValidationError extends Error {
  constructor(
    message: string,
    public fieldErrors: Record<string, string>,
  ) {
    super(message);
    this.name = 'ConfigValidationError';
  }
}

/**
 * Error thrown when Home Assistant Supervisor rejects or fails an options request.
 */
export class SupervisorPersistenceError extends Error {
  constructor(
    message: string,
    public statusCode: number,
  ) {
    super(message);
    this.name = 'SupervisorPersistenceError';
  }
}

/**
 * Base URL for the Home Assistant Supervisor REST API inside add-on containers.
 */
const SUPERVISOR_BASE_URL = 'http://supervisor';

/**
 * Timeout in milliseconds for Supervisor REST API requests.
 */
const SUPERVISOR_REQUEST_TIMEOUT_MILLISECONDS = 15_000;

/**
 * Configuration options for constructing a generic {@link ConfigStore}.
 */
export interface ConfigStoreOptions<CONFIG> {
  /**
   * Whether the application is running inside a Home Assistant app/add-on container.
   */
  inAppContainer: boolean;

  /**
   * Supervisor bearer token (`SUPERVISOR_TOKEN`), required when `inAppContainer` is `true`.
   */
  supervisorToken?: string | undefined;

  /**
   * Filesystem path to `/data/options.json` (container) or `./config.json` (dev).
   */
  optionsFilePath: string;

  /**
   * Parent Pino logger instance.
   */
  logger: Logger;

  /**
   * Schema validator executed on every loaded and saved configuration payload.
   */
  validate: (candidateConfig: unknown) => ConfigValidationResult<CONFIG>;
}

/**
 * Generic persistence abstraction for loading, validating, and saving Home Assistant
 * add-on configuration across both Supervisor containers (`POST /addons/self/options`)
 * and local development (`config.json`).
 */
export class ConfigStore<CONFIG> {
  #inAppContainer: boolean;
  #logger: Logger;
  #optionsFilePath: string;
  #supervisorToken: string | undefined;
  #validate: (candidateConfig: unknown) => ConfigValidationResult<CONFIG>;

  constructor(options: ConfigStoreOptions<CONFIG>) {
    this.#inAppContainer = options.inAppContainer;
    this.#supervisorToken = options.supervisorToken;
    this.#optionsFilePath = options.optionsFilePath;
    this.#logger = options.logger.child({name: 'config-store'});
    this.#validate = options.validate;
  }

  /**
   * Whether this store persists to Home Assistant Supervisor rather than a local JSON file.
   */
  get isContainerMode(): boolean {
    return this.#inAppContainer;
  }

  /**
   * Validate a raw configuration candidate using the configured validator, throwing
   * {@link ConfigValidationError} if validation fails.
   *
   * @param candidateConfig - Raw parsed or submitted configuration payload.
   * @returns Normalized, validated configuration object.
   */
  #validateOrThrow(candidateConfig: unknown): CONFIG {
    const validationResult = this.#validate(candidateConfig);

    if (!validationResult.valid) {
      throw new ConfigValidationError(
        'Configuration failed schema validation.',
        validationResult.errors,
      );
    }

    return validationResult.config;
  }

  /**
   * Load and validate the current configuration from the local options JSON file
   * (`/data/options.json` or `./config.json`).
   *
   * @returns Validated configuration object.
   */
  async loadConfig(): Promise<CONFIG> {
    const fileBuffer = await readFile(this.#optionsFilePath, 'utf8');
    const parsedPayload = JSON.parse(fileBuffer) as unknown;

    return this.#validateOrThrow(parsedPayload);
  }

  /**
   * Fetch and validate the latest persisted options directly from the Supervisor
   * `/addons/self/info` endpoint. Falls back to {@link loadConfig} outside container mode.
   *
   * @returns Validated configuration stored in Home Assistant Supervisor.
   */
  async loadFromSupervisor(): Promise<CONFIG> {
    if (!this.#inAppContainer || !this.#supervisorToken) {
      return this.loadConfig();
    }

    const response = await fetch(`${SUPERVISOR_BASE_URL}/addons/self/info`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${this.#supervisorToken}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(SUPERVISOR_REQUEST_TIMEOUT_MILLISECONDS),
    });

    if (!response.ok) {
      throw new SupervisorPersistenceError(
        `Failed to load options from Supervisor (HTTP ${response.status}).`,
        response.status,
      );
    }

    const payload = (await response.json()) as {data?: {options?: unknown}};

    if (!payload?.data?.options) {
      throw new SupervisorPersistenceError('Supervisor response did not include data.options.', 502);
    }

    return this.#validateOrThrow(payload.data.options);
  }

  /**
   * Validate and persist a new configuration.
   *
   * In container mode, sends `POST http://supervisor/addons/self/options` so Home Assistant's
   * native Configuration tab and `/data/options.json` stay in sync. In dev mode, writes
   * formatted JSON to `optionsFilePath`.
   *
   * @param candidateConfig - Candidate configuration object to validate and save.
   * @returns Normalized, validated configuration that was persisted.
   */
  async saveConfig(candidateConfig: unknown): Promise<CONFIG> {
    const validatedConfig = this.#validateOrThrow(candidateConfig);

    if (this.#inAppContainer) {
      if (!this.#supervisorToken) {
        throw new SupervisorPersistenceError(
          'Missing SUPERVISOR_TOKEN while running in container mode.',
          500,
        );
      }

      this.#logger.info('Persisting updated configuration to Home Assistant Supervisor...');

      const response = await fetch(`${SUPERVISOR_BASE_URL}/addons/self/options`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.#supervisorToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({options: validatedConfig}),
        signal: AbortSignal.timeout(SUPERVISOR_REQUEST_TIMEOUT_MILLISECONDS),
      });

      if (!response.ok) {
        let supervisorErrorMessage = `Supervisor rejected options update with HTTP ${response.status}.`;

        try {
          const errorBody = (await response.json()) as {message?: string};
          if (typeof errorBody?.message === 'string' && errorBody.message.length > 0) {
            supervisorErrorMessage = errorBody.message;
          }
        } catch {
          // Ignore JSON parse failures on non-JSON error responses.
        }

        throw new SupervisorPersistenceError(supervisorErrorMessage, response.status);
      }

      return validatedConfig;
    }

    this.#logger.info(`Persisting updated configuration to ${this.#optionsFilePath}...`);

    await writeFile(this.#optionsFilePath, `${JSON.stringify(validatedConfig, null, 2)}\n`, 'utf8');

    return validatedConfig;
  }
}

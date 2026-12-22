import {
  Auth,
  callService,
  type Connection,
  createConnection,
  createLongLivedTokenAuth,
  type MessageBase
} from 'home-assistant-js-websocket';
import {DateTime} from 'luxon';
import type {Logger} from 'pino';
import type {HassMessage, HassMessageScheduleResponse, HassState} from '../hass-types.js';
import {sleep} from '../util.js';
import type {Entity} from './entity.js';

/**
 * Configuration options for {@link API}.
 */
export interface ApiOptions {
  /**
   * Minimum delay in milliseconds between consecutive queued background API calls.
   * Defaults to `0`.
   */
  minimumQueueDelayMs?: number;
}

/**
 * Home Assistant service call target identifying one or more entities, devices,
 * areas, floors, or labels.
 */
export type ActionTarget = {
  entity_id: string | string[];
} | {
  device_id: string | string[];
} | {
  area_id: string | string[];
} | {
  floor_id: string | string[];
} | {
  label_id: string | string[];
};

/**
 * Options for {@link API.sendInteractiveRequest}, which bypasses the background
 * `#queueTail` so UI reads never stall behind or block app automations.
 */
export interface InteractiveRequestOptions {
  /**
   * HTTP method to use (defaults to `'GET'`).
   */
  method?: string | undefined;

  /**
   * Optional JSON request body (omitted when `undefined`).
   */
  params?: unknown;

  /**
   * Optional caller-provided {@link AbortSignal} for cancelling the request early.
   */
  signal?: AbortSignal | undefined;

  /**
   * Request timeout in milliseconds before failing fast (defaults to `15000`).
   */
  timeoutMilliseconds?: number | undefined;
}

/**
 * {@link Auth} specialization for Home Assistant Supervisor's Core proxy.
 *
 * `home-assistant-js-websocket`'s default {@link Auth.wsUrl} appends `/api/websocket`
 * to `hassUrl`, which yields `ws://supervisor/core/api/websocket`. Inside a Home Assistant
 * add-on container, Supervisor exposes the Core WebSocket proxy at `ws://supervisor/core/websocket`.
 */
class SupervisorCoreProxyAuth extends Auth {
  /**
   * Return the Supervisor Core WebSocket proxy URL.
   *
   * @returns `ws://supervisor/core/websocket`.
   */
  override get wsUrl(): string {
    return 'ws://supervisor/core/websocket';
  }
}

/**
 * Rate-limited Home Assistant REST and WebSocket client.
 *
 * Serializes background calls through an internal queue enforcing
 * {@link minimumQueueDelayMs} between releases, retries transient failures with
 * exponential backoff, throttles outbound entity state pushes, and provides a
 * bypass path ({@link sendInteractiveRequest}) for interactive UI reads.
 */
export class API {
  #connection: null | Connection = null;

  #lastReleaseTimestamp: DateTime | null = null;

  #lastSentEntityStateTimestampMap = new Map<string, DateTime>();

  #logger: Logger;

  #queueLength = 0;

  #queueTail = Promise.resolve();

  public minimumQueueDelayMs: number;

  constructor(
    public apiUrl: string,
    public token: string,
    options: ApiOptions,
    parentLogger: Logger,
  ) {
    this.minimumQueueDelayMs = options.minimumQueueDelayMs ?? 0;
    this.#logger = parentLogger.child({
      name: 'api',
    });

    this.#logger.level = 'info';
  }

  /**
   * Acquires a spot in the queue
   */
  async #acquireSpotInQueue() {
    let releaseQueueSpot: (value: unknown) => void;

    // save previous tail
    const previousTail = this.#queueTail;

    // advance queue tail
    this.#queueTail = new Promise((resolve) => {
      this.#queueLength++;

      releaseQueueSpot = resolve;

      if (this.#queueLength > 1) {
        this.#logger.debug(`Added a request to the queue. Current queue length is ${this.#queueLength}.`);
      }
    }) as any;

    // wait for previous tail
    await previousTail;

    if (this.#lastReleaseTimestamp !== null) {
      // check if there is a previous resolution
      // => wait at least a specified amount of time after last resolution

      // calculate milliseconds since last resolution
      const millisecondsSinceLastRelease = DateTime.now().valueOf() - this.#lastReleaseTimestamp.valueOf();

      if (millisecondsSinceLastRelease < this.minimumQueueDelayMs) {
        await sleep(this.minimumQueueDelayMs - millisecondsSinceLastRelease);
      }
    }

    // return the callback to resolve the assigned queue spot
    return () => {
      this.#lastReleaseTimestamp = DateTime.now();

      releaseQueueSpot(void 0);

      this.#queueLength--;

      if (this.#queueLength > 1) {
        this.#logger.debug(`${this.#queueLength} requests are waiting...`);
      }
    };
  }

  async callService(domain: string, service: string, data?: object, target?: ActionTarget) {
    if (this.#connection === null) {
      throw new Error('Can not send message without connection.');
    }

    const releaseQueueSpot = await this.#acquireSpotInQueue();

    this.#logger.info(`Calling service ${domain}.${service} for ${JSON.stringify(target)}...`);
    this.#logger.debug({
      data,
      target,
    });

    try {
      await callService(this.#connection, domain, service, data, target);
    } finally {
      releaseQueueSpot();
    }
  }

  /**
   * Build the `home-assistant-js-websocket` {@link Auth} instance for {@link apiUrl}.
   *
   * When targeting the Home Assistant Supervisor Core proxy (`http://supervisor/core`),
   * overrides `wsUrl` to `ws://supervisor/core/websocket` instead of the default
   * `/api/websocket` suffix appended by `createLongLivedTokenAuth`.
   *
   * @returns Configured {@link Auth} instance.
   */
  createAuth(): Auth {
    const normalizedApiUrl = this.apiUrl.replace(/\/+$/, '');
    const baseAuth = createLongLivedTokenAuth(normalizedApiUrl, this.token);

    if (normalizedApiUrl === 'http://supervisor/core') {
      return new SupervisorCoreProxyAuth(baseAuth.data);
    }

    return baseAuth;
  }

  /**
   * Establish the WebSocket connection to Home Assistant Core, retrying indefinitely
   * during startup so boot-order delays after host restarts recover cleanly.
   */
  async connect() {
    const auth = this.createAuth();

    this.#connection = await createConnection({
      auth,
      connectTimeout: 10000,
      setupRetry: -1,
    });

    this.#logger.info(`Connected to Home Assistant version: ${this.#connection.haVersion}`);
  }

  /**
   * Get schedule definition
   * @param scheduleId Id of schedule to get definition for
   */
  async getScheduleDefinition(scheduleId: string) {
    const message = await this.sendMessage<HassMessage<HassMessageScheduleResponse>>({
      type: 'call_service',
      domain: 'schedule',
      service: 'get_schedule',
      target: {
        entity_id: scheduleId,
      },
      return_response: true
    });

    if (!(scheduleId in message.response)) {
      throw Error(`Schedule id ${scheduleId} missing in response.`);
    }

    return message.response[scheduleId]!;
  }

  /**
   * Get (current) state of an entity by its id
   * @param entityId ID of entity to get state for
   */
  async getState(entityId: string) {
    // split entity into its parts
    const [domain, objectId] = entityId.split('.');

    // check that parts are valid
    if (typeof domain !== 'string' ||
      typeof objectId !== 'string' ||
      !['schedule', 'sensor'].includes(domain) ||
      !/^[a-z_]+$/.test(objectId)) {
      throw new Error(`Can not get state for invalid entity id ${entityId}.`);
    }

    // send request
    return await this.sendRequest<HassState>(`states/${entityId}`);
  }

  async sendEntityState(entity: Entity) {
    const now = DateTime.now();

    if (this.#lastSentEntityStateTimestampMap.has(entity.id) && this.#lastSentEntityStateTimestampMap.get(entity.id)!.valueOf() > now.minus({seconds: 30}).valueOf()) {
      this.#logger.debug(`Dropping entity state of ${entity.id}, because last update one was too recently...`);
      return;
    }

    this.#lastSentEntityStateTimestampMap.set(entity.id, now);

    this.#logger.info(`Sending entity state of ${entity.id}...`);

    const hassState = entity.toHassState();

    return await this.sendRequest(`states/${entity.hassDomain}.${entity.id}`, 'POST', hassState) as HassState;
  }

  /**
   * Send message to WebSocket API
   * @param msg Message to send
   */
  async sendMessage<T>(msg: MessageBase): Promise<T> {
    if (this.#connection === null) {
      throw new Error('Can not send message without connection.');
    }

    const releaseQueueSpot = await this.#acquireSpotInQueue();

    try {
      let retry = 0;

      do {
        this.#logger.info(`Sending Websocket message...`)

        this.#logger.trace(msg);

        try {
          return await this.#connection.sendMessagePromise<T>(msg);
        } catch (error) {
          this.#logger.error(error);

          await sleep(5000 * Math.pow(2, retry));
        }
      } while (retry++ < 5);

      throw new Error(`Retry count exceeded!`);
    } finally {
      releaseQueueSpot();
    }
  }

  /**
   * Execute an interactive REST request against Home Assistant without entering `#queueTail`.
   *
   * Designed for UI-triggered reads (such as Insights history queries) so they neither wait
   * behind background sensor pushes nor block service calls and state updates. Fails fast
   * without the multi-second exponential-backoff retry loop and honors `AbortSignal` plus
   * a bounded timeout.
   *
   * @param endpoint - Home Assistant REST path relative to `/api/`.
   * @param options - Optional HTTP method, JSON body, `AbortSignal`, and timeout.
   * @returns Parsed JSON response body.
   */
  async sendInteractiveRequest<T>(
    endpoint: string,
    options: InteractiveRequestOptions = {},
  ): Promise<T> {
    const method = options.method ?? 'GET';
    const timeoutMilliseconds = options.timeoutMilliseconds ?? 15_000;
    const timeoutSignal = AbortSignal.timeout(timeoutMilliseconds);
    const combinedSignal =
      typeof options.signal !== 'undefined'
        ? AbortSignal.any([options.signal, timeoutSignal])
        : timeoutSignal;

    this.#logger.debug(`Sending interactive ${method}-request to endpoint: ${endpoint}`);

    const requestInit: RequestInit = {
      method,
      headers: {
        'Authorization': `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      signal: combinedSignal,
    };

    if (typeof options.params !== 'undefined') {
      requestInit.body = JSON.stringify(options.params);
    }

    const response = await fetch(`${this.apiUrl}/api/${endpoint}`, requestInit);

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    return await response.json() as T;
  }

  /**
   * Make a request to the REST API
   * @param endpoint
   * @param method
   * @param params
   */
  async sendRequest<T>(endpoint: string, method = 'GET', params?: unknown): Promise<T> {
    const releaseQueueSpot = await this.#acquireSpotInQueue();

    try {
      let retry = 0;

      do {
        this.#logger.debug(`Sending ${method}-request to endpoint: ${endpoint}`);

        if (typeof params !== 'undefined') {
          this.#logger.trace(params);
        }

        try {
          const response = await fetch(`${this.apiUrl}/api/${endpoint}`, {
            body: JSON.stringify(params),
            headers: {
              'Authorization': `Bearer ${this.token}`,
              'Content-Type': 'application/json',
            },
            method
          });

          if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
          }

          return await response.json() as T;

        } catch (error) {
          this.#logger.error(error);
          this.#logger.error(endpoint);
          this.#logger.error(params);

          await sleep(5000 * Math.pow(2, retry));
        }
      } while (retry++ < 5);

      throw new Error(`Retry count exceeded!`);
    } finally {
      releaseQueueSpot();
    }
  }

  async subscribe<EventType>(callback: (ev: EventType) => void, eventType?: string): ReturnType<Connection['subscribeEvents']> {
    if (this.#connection === null) {
      throw new Error('Can not subscribe without connection.');
    }

    const releaseQueueSpot = await this.#acquireSpotInQueue();

    const subscription = this.#connection.subscribeEvents(callback, eventType);

    releaseQueueSpot();

    return subscription;
  }
}
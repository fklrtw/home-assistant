import type {HassEvent} from 'home-assistant-js-websocket';
import {DateTime} from 'luxon';
import {setInterval} from 'node:timers';
import type {Logger} from 'pino';
import type {
  HassDevice,
  HassEntity,
  HassEntityRegistryUpdatedEventData,
  HassState,
  HassStateChangedEvent,
} from '../hass-types.js';
import type {API} from './api.js';
import {isDestroyable} from './destroyable.js';
import {ComputedEntity} from './entities/computed.js';
import {Schedule} from './entities/schedule.js';
import type {Entity} from './entity.js';
import {isUntracked, restoreUntrackedScope, suspendUntrackedScope} from './tracking-scope.js';
import {snakify} from '../util.js';

/**
 * Optional configuration controlling how {@link Registry} filters Home Assistant
 * entities owned or ignored by the host application.
 */
export interface RegistryOptions {
  /**
   * Prefix identifying virtual entities computed by this application
   * (e.g. `'haic_'`). Incoming `state_changed` events and `refreshReportedStates()`
   * entries matching this prefix are ignored.
   */
  virtualEntityPrefix?: string;

  /**
   * Entity ID prefixes ignored when processing `entity_registry_updated` events
   * (e.g. `['haic_', 'sensor.haic_', 'sensor.ventilation_recommendation']`).
   */
  ignoredEntityPrefixes?: readonly string[];
}

/**
 * Read-only snapshot emitted when an entity is updated in {@link Registry}.
 */
export interface EntityUpdateEvent {
  /**
   * Unique identifier of the updated entity.
   */
  id: string;

  /**
   * Current stringified state value without triggering dependency tracking or recomputation.
   */
  value: string | null;

  /**
   * Whether the entity's value is currently considered stale by its staleness threshold.
   */
  isStale: boolean;

  /**
   * ISO-8601 timestamp of the entity's last update, or `null` if never updated.
   */
  lastUpdated: string | null;

  /**
   * Resolved Material Design icon identifier, or `null` if unset.
   */
  icon: string | null;

  /**
   * Resolved snake-cased custom attributes for the entity.
   */
  attributes: Record<string, unknown>;
}

/**
 * Callback invoked whenever {@link Registry.updatedEntity} processes an entity update.
 */
export type EntityUpdateListener = (event: EntityUpdateEvent) => void;

/**
 * Callback invoked when {@link Registry.destroy} tears down the registry.
 */
export type RegistryDestroyListener = () => void;

/**
 * Home Assistant entity registry fields that can affect the area, device,
 * or entity graph structure and therefore require a structural reload on update.
 *
 * Non-structural metadata fields (such as `original_icon`, `icon`, `capabilities`,
 * `original_name`, `name`, `options`, `hidden_by`, `labels`, or `aliases`) do not
 * alter entity bindings and are ignored to prevent unnecessary reloads
 * from integrations like `mobile_app` when the Companion App syncs sensors.
 */
const STRUCTURAL_ENTITY_REGISTRY_FIELDS: ReadonlySet<string> = new Set([
  'area_id',
  'device_id',
  'disabled_by',
  'entity_id',
]);

/**
 * Home Assistant entity domains discovered by `Home.init()` when building areas.
 * Untracked entities outside these domains cannot be discovered automatically and
 * therefore do not require a structural reload unless already tracked by the registry.
 */
const DISCOVERABLE_ENTITY_DOMAINS: ReadonlySet<string> = new Set([
  'assist_satellite',
  'binary_sensor',
  'climate',
  'input_number',
  'light',
  'media_player',
  'schedule',
  'sensor',
]);

/**
 * Central reactive directed acyclic graph (DAG) coordinator that tracks entity
 * dependencies, dispatches updates in topological order, enforces cycle detection,
 * synchronizes state with Home Assistant via {@link API}, and manages teardown.
 */
export class Registry {
  /**
   * Dependency recording stack
   */
  #dependencyRecordingStack: {
    /**
     * Set of recorded dependencies
     */
    dependencies: Set<string>,

    /**
     * Id for which the dependencies are recorded
     */
    id: string,

    /**
     * Saved untracked scope depth from before this recording frame started.
     */
    savedUntrackedDepth: number,
  }[] = [];

  /**
   * Dependency map
   *
   * The entity which is referenced by the key of the map depends on the entities in the set.
   */
  #dependencyMap = new Map<string, Set<string>>();

  /**
   * Map of entities by their id
   */
  #entityMap = new Map<string, Entity>();

  /**
   * Queue of pending Home Assistant state change events and deferred entity update notifications
   */
  #eventQueue: (
    | {
    type: 'state_changed',
    entity: Entity,
    event: HassStateChangedEvent,
  }
    | {
    type: 'entity_updated',
    entity: Entity,
    force?: boolean | undefined,
  }
    )[] = [];

  /**
   * Whether the event queue is paused
   */
  #eventQueuePaused = true;

  /**
   * Initial device map
   */
  #initialDeviceMap = new Map<string, HassDevice>();

  /**
   * Initial entity map
   */
  #initialEntityMap = new Map<string, HassEntity>();

  /**
   * Initial state map
   */
  #initialStateMap = new Map<string, HassState>();

  /**
   * Map of schedules by their id
   */
  #scheduleMap = new Map<string, Schedule>();

  /**
   * Update map
   *
   * Updating the entity which is referenced by the key of the map, should trigger updates on the set of entities.
   */
  #updateMap = new Map<string, Set<string>>();

  /**
   * Interval handle for periodic schedule ticks
   */
  #scheduleInterval: ReturnType<typeof setInterval>;

  /**
   * Interval handle for processing queued state change events
   */
  #eventQueueInterval: ReturnType<typeof setInterval>;

  /**
   * Interval handle for periodically refreshing `last_reported` timestamps from Home Assistant.
   */
  #stateReportRefreshInterval: ReturnType<typeof setInterval>;

  /**
   * Optional callback invoked when Home Assistant entity or area registries change
   * and a structural `Home` re-initialization is required.
   */
  #onStructuralReloadNeeded: ((reason: string) => void) | null = null;

  /**
   * Debounce timer handle coalescing bursts of Home Assistant registry updates.
   */
  #structuralReloadDebounceTimeout: ReturnType<typeof setTimeout> | null = null;

  /**
   * Debounce duration in milliseconds for structural reload triggers.
   */
  #structuralReloadDebounceMilliseconds = 5000;

  /**
   * Active Home Assistant WebSocket event unsubscribe callbacks to clean up on {@link destroy}.
   */
  #unsubscribeCallbacks: Array<() => void> = [];

  /**
   * Subscribers notified whenever {@link updatedEntity} processes an entity update.
   */
  #entityUpdateListeners = new Set<EntityUpdateListener>();

  /**
   * Subscribers notified when {@link destroy} tears down this registry.
   */
  #destroyListeners = new Set<RegistryDestroyListener>();

  /**
   * Prefix for virtual entities skipped by inbound state syncs.
   */
  #virtualEntityPrefix: string;

  /**
   * Prefix identifying virtual entities computed by the host application
   * (empty string when unconfigured).
   */
  get virtualEntityPrefix(): string {
    return this.#virtualEntityPrefix;
  }

  /**
   * Prefixes ignored by `entity_registry_updated` structural reload checks.
   */
  #ignoredEntityPrefixes: readonly string[];

  /**
   * Logger instance
   */
  logger: Logger;

  constructor(
    public api: API,
    parentLogger: Logger,
    options: RegistryOptions = {},
  ) {
    this.#virtualEntityPrefix = options.virtualEntityPrefix ?? '';
    this.#ignoredEntityPrefixes = options.ignoredEntityPrefixes ?? [];
    this.logger = parentLogger.child({name: 'registry'});

    this.#scheduleInterval = setInterval(async () => {
      for (const schedule of this.#scheduleMap.values().toArray()) {
        this.logger.debug(`Ticking schedule ${schedule.id}`);

        this.updatedEntity(schedule);
      }
    }, 15000);

    this.#eventQueueInterval = setInterval(async () => {
      if (this.#eventQueuePaused) {
        return;
      }

      if (this.#eventQueue.length === 0) {
        return;
      }

      if (this.#eventQueue.length > 1) {
        this.logger.debug(`Event queue has ${this.#eventQueue.length} queued events...`);
      }

      const queuedEvent = this.#eventQueue.shift()!;

      if (queuedEvent.type === 'state_changed') {
        await this.#handleStateChangeEvent(queuedEvent.event, queuedEvent.entity);
      } else {
        this.updatedEntity(queuedEvent.entity, {force: queuedEvent.force});
      }
    }, 250);

    this.#stateReportRefreshInterval = setInterval(() => {
      void this.refreshReportedStates();
    }, 30 * 60 * 1000);
  }

  /**
   * Build update map from current dependency map
   */
  #buildUpdateMap() {
    const start = performance.now();

    // clear push map
    this.#updateMap.clear();

    for (const entry of this.#dependencyMap.entries()) {
      for (const dependentId of entry[1].values()) {
        if (!this.#updateMap.has(dependentId)) {
          this.#updateMap.set(dependentId, new Set());
        }

        this.#updateMap.get(dependentId)!.add(entry[0]);
      }
    }

    this.logger.debug(`Checking for dependency cycles for ${this.#updateMap.size} entity/-ies.`);

    /**
     * Track per-entity DFS visitation state so each node and edge in the update graph
     * is traversed at most once (O(V + E)):
     * - absent: not yet visited
     * - 'visiting': currently on the active recursion stack (grey node)
     * - 'visited': completely explored with no cycles reachable from it (black node)
     */
    const visitStateByEntityId = new Map<string, 'visiting' | 'visited'>();

    /**
     * Ordered list of entity IDs on the current DFS recursion path, used to report
     * the exact cycle chain if a back-edge to a 'visiting' entity is encountered.
     */
    const activePath: string[] = [];

    /**
     * Depth-first search helper that walks downstream dependents from `entityId`
     * and throws an error if any back-edge to a currently visiting entity is found.
     *
     * @param entityId Entity identifier currently being explored
     */
    const visitEntity = (entityId: string): void => {
      visitStateByEntityId.set(entityId, 'visiting');
      activePath.push(entityId);

      const dependentEntityIds = this.#updateMap.get(entityId);

      if (typeof dependentEntityIds !== 'undefined') {
        for (const dependentEntityId of dependentEntityIds) {
          const dependentVisitState = visitStateByEntityId.get(dependentEntityId);

          if (dependentVisitState === 'visiting') {
            // A back-edge to an ancestor on the active recursion stack proves a cycle.
            const cycleStartIndex = activePath.indexOf(dependentEntityId);
            const cyclePath = [...activePath.slice(cycleStartIndex), dependentEntityId];

            throw new Error(`Dependency cycle detected: ${cyclePath.join(' -> ')}.`);
          }

          if (typeof dependentVisitState === 'undefined') {
            visitEntity(dependentEntityId);
          }
        }
      }

      activePath.pop();
      visitStateByEntityId.set(entityId, 'visited');
    };

    for (const entityId of this.#updateMap.keys()) {
      if (!visitStateByEntityId.has(entityId)) {
        visitEntity(entityId);
      }
    }

    this.logger.debug(`Built update map in ${performance.now() - start}ms.`);
  }

  async #handleStateChangeEvent(stateChangedEvent: HassStateChangedEvent, entity: Entity) {
    this.logger.debug(`Updating state of entity ${entity.id} to ${stateChangedEvent.data.new_state.state}...`);

    entity.state = stateChangedEvent.data.new_state;

    if (entity instanceof Schedule) {
      const definition = await this.api.getScheduleDefinition(entity.id);

      entity.setDefinition(definition);
    } else if (typeof entity.onStateChange === 'function') {
      entity.onStateChange(stateChangedEvent.data.new_state);
    }
  }

  addEntity(entity: Entity) {
    if (this.#entityMap.has(entity.id)) {
      throw new Error(`Entity ${entity.id} already exists.`);
    }

    this.logger.debug(`Added entity ${entity.id} to registry.`);

    if (entity instanceof Schedule) {
      this.#scheduleMap.set(entity.id, entity);

      this.api.getScheduleDefinition(entity.id).then((definition) => {
        this.logger.info(`Fetched initial definition for schedule ${entity.id}.`);

        entity.setDefinition(definition);
      });
    }

    this.#entityMap.set(entity.id, entity);
  }

  /**
   * Stop background intervals, debounce timers, trigger timeouts, and WebSocket subscriptions.
   */
  destroy() {
    clearInterval(this.#eventQueueInterval);
    clearInterval(this.#scheduleInterval);
    clearInterval(this.#stateReportRefreshInterval);

    if (this.#structuralReloadDebounceTimeout !== null) {
      clearTimeout(this.#structuralReloadDebounceTimeout);
      this.#structuralReloadDebounceTimeout = null;
    }

    for (const entity of this.#entityMap.values()) {
      if (isDestroyable(entity)) {
        entity.destroy();
      }
    }

    while (this.#unsubscribeCallbacks.length > 0) {
      const unsubscribeCallback = this.#unsubscribeCallbacks.pop()!;
      try {
        unsubscribeCallback();
      } catch (error) {
        this.logger.warn({error}, 'Failed to unsubscribe Home Assistant event listener during registry teardown.');
      }
    }

    this.#eventQueue.length = 0;

    const destroyListenersSnapshot = Array.from(this.#destroyListeners);
    this.#destroyListeners.clear();
    this.#entityUpdateListeners.clear();

    for (const destroyListener of destroyListenersSnapshot) {
      try {
        destroyListener();
      } catch (error) {
        this.logger.warn({error}, 'Failed to invoke registry destroy listener.');
      }
    }
  }

  /**
   * Subscribe to read-only entity update notifications emitted by {@link updatedEntity}.
   *
   * @param listener - Callback receiving an {@link EntityUpdateEvent} snapshot.
   * @returns Unsubscribe function removing the listener.
   */
  onEntityUpdated(listener: EntityUpdateListener): () => void {
    this.#entityUpdateListeners.add(listener);

    return () => {
      this.#entityUpdateListeners.delete(listener);
    };
  }

  /**
   * Subscribe to registry teardown notifications emitted by {@link destroy}.
   *
   * @param listener - Callback invoked when the registry is destroyed.
   * @returns Unsubscribe function removing the listener.
   */
  onDestroy(listener: RegistryDestroyListener): () => void {
    this.#destroyListeners.add(listener);

    return () => {
      this.#destroyListeners.delete(listener);
    };
  }

  /**
   * Register a callback invoked (after debouncing) when Home Assistant's entity or area
   * registry changes and a structural reload of `Home` is needed.
   *
   * @param callback - Handler receiving the reload reason string.
   * @param debounceMilliseconds - Optional debounce window override (defaults to `5000` ms).
   */
  setOnStructuralReloadNeeded(callback: (reason: string) => void, debounceMilliseconds = 5000) {
    this.#onStructuralReloadNeeded = callback;
    this.#structuralReloadDebounceMilliseconds = debounceMilliseconds;
  }

  /**
   * Schedule a debounced structural reload notification so rapid bursts of
   * `entity_registry_updated` / `area_registry_updated` events coalesce into one reload.
   *
   * @param reason - Event name that triggered the reload request.
   */
  #scheduleStructuralReload(reason: string) {
    if (this.#onStructuralReloadNeeded === null) {
      return;
    }

    if (this.#structuralReloadDebounceTimeout !== null) {
      clearTimeout(this.#structuralReloadDebounceTimeout);
    }

    this.logger.info(`Scheduling structural reload in ${this.#structuralReloadDebounceMilliseconds}ms due to ${reason}.`);

    this.#structuralReloadDebounceTimeout = setTimeout(() => {
      this.#structuralReloadDebounceTimeout = null;
      this.#onStructuralReloadNeeded?.(reason);
    }, this.#structuralReloadDebounceMilliseconds);
  }

  getDependencyMap() {
    return this.#dependencyMap;
  }

  getEntity(entityId: string): Entity | undefined {
    if (!this.hasEntity(entityId)) {
      this.logger.warn(`Tried to get non-existent entity ${entityId}...`);

      return void 0;
    }

    return this.#entityMap.get(entityId);
  }

  getInitialDevice(deviceId: string): HassDevice | undefined {
    if (this.#initialDeviceMap.size === 0) {
      this.logger.warn(`Looked for initial device ${deviceId}, but initial device map is empty...`);
    }

    return this.#initialDeviceMap.get(deviceId);
  }

  getInitialEntity(entityId: string): HassEntity | undefined {
    if (this.#initialEntityMap.size === 0) {
      this.logger.warn(`Looked for initial entity ${entityId}, but initial entity map is empty...`);
    }

    return this.#initialEntityMap.get(entityId);
  }

  getInitialState(stateId: string): HassState | undefined {
    if (this.#initialStateMap.size === 0) {
      this.logger.warn(`Looked for initial state ${stateId}, but initial state map is empty...`);
    }

    return this.#initialStateMap.get(stateId);
  }

  getUpdateMap() {
    return this.#updateMap;
  }

  hasInitialDevice(deviceId: string): boolean {
    if (this.#initialDeviceMap.size === 0) {
      this.logger.warn(`Looked for initial device ${deviceId}, but initial device map is empty...`);
    }

    return this.#initialDeviceMap.has(deviceId);
  }

  hasInitialEntity(entityId: string): boolean {
    if (this.#initialEntityMap.size === 0) {
      this.logger.warn(`Looked for initial entity ${entityId}, but initial entity map is empty...`);
    }

    return this.#initialEntityMap.has(entityId);
  }

  hasInitialState(stateId: string): boolean {
    if (this.#initialStateMap.size === 0) {
      this.logger.warn(`Looked for initial state ${stateId}, but initial state map is empty...`);
    }

    return this.#initialStateMap.has(stateId);
  }

  hasEntity(entityId: string): boolean {
    return this.#entityMap.has(entityId);
  }

  initialized() {
    this.logger.debug(`Cleared initial device map, had ${this.#initialDeviceMap.size} entries.`);
    this.#initialDeviceMap.clear();

    this.logger.debug(`Cleared initial entity map, had ${this.#initialEntityMap.size} entries.`);
    this.#initialEntityMap.clear();

    this.logger.debug(`Cleared initial state map, had ${this.#initialStateMap.size} entries.`);
    this.#initialStateMap.clear();

    this.logger.info(`List of ids of relevant entities:`);
    this.logger.info(this.#entityMap.keys().toArray());
  }

  /**
   * Run an initial update on all registered {@link ComputedEntity} instances
   * (including {@link Trigger} subclasses) so their dependencies are recorded
   * in the dependency graph immediately on startup.
   */
  initializeComputedEntities() {
    for (const entity of this.#entityMap.values()) {
      if (entity instanceof ComputedEntity) {
        this.logger.debug(`Initializing computed entity ${entity.id}...`);

        entity.update(true);
      }
    }
  }

  /**
   * Check recursively whether any recorded upstream dependency of `entityId` is currently stale.
   *
   * @param entityId - Entity identifier whose recorded upstream dependencies should be inspected.
   * @param visitedEntityIds - Visited entity identifiers used as a defensive cycle guard.
   * @returns `true` if at least one upstream dependency is stale, otherwise `false`.
   */
  hasStaleDependency(entityId: string, visitedEntityIds: Set<string> = new Set()): boolean {
    const dependencyIds = this.#dependencyMap.get(entityId);

    if (typeof dependencyIds === 'undefined') {
      return false;
    }

    for (const dependencyId of dependencyIds) {
      if (visitedEntityIds.has(dependencyId)) {
        continue;
      }

      visitedEntityIds.add(dependencyId);

      const dependencyEntity = this.#entityMap.get(dependencyId);

      if (typeof dependencyEntity === 'undefined') {
        continue;
      }

      if (dependencyEntity instanceof ComputedEntity) {
        if (dependencyEntity.isStale(visitedEntityIds)) {
          return true;
        }
      } else if (dependencyEntity.isStale()) {
        return true;
      }
    }

    return false;
  }

  /**
   * Check whether the registry is currently recording dependencies
   */
  isRecordingDependencies() {
    return this.#dependencyRecordingStack.length > 0;
  }

  /**
   * Get list of entities
   */
  listEntities() {
    return this.#entityMap.values().toArray();
  }

  /**
   * Fetch all Home Assistant entity states in a single queued request and refresh
   * `#lastUpdate` on tracked physical sensors whose `last_reported` (or `last_updated`)
   * timestamp is newer than their last recorded update.
   *
   * This keeps steady sensors (whose values have not changed and therefore do not emit
   * `state_changed`) from being marked stale, without relying on `state_reported`
   * WebSocket subscriptions (which Home Assistant rejects without an internal event filter).
   */
  async refreshReportedStates(): Promise<void> {
    let states: HassState[];

    try {
      states = await this.api.sendRequest<HassState[]>('states');
    } catch (error) {
      this.logger.warn({error}, 'Failed to refresh reported states from Home Assistant.');
      return;
    }

    for (const hassState of states) {
      if (
        (this.#virtualEntityPrefix.length > 0 && hassState.entity_id.startsWith(this.#virtualEntityPrefix)) ||
        !this.hasEntity(hassState.entity_id)
      ) {
        continue;
      }

      const entity = this.getEntity(hassState.entity_id);

      if (
        typeof entity === 'undefined' ||
        entity instanceof ComputedEntity ||
        entity.id.startsWith('#')
      ) {
        continue;
      }

      if (
        hassState.state === null ||
        hassState.state === 'unavailable' ||
        hassState.state === 'unknown'
      ) {
        continue;
      }

      const reportedTimestampString = hassState.last_reported ?? hassState.last_updated;

      if (typeof reportedTimestampString !== 'string') {
        continue;
      }

      const reportedTimestamp = DateTime.fromISO(reportedTimestampString);

      if (!reportedTimestamp.isValid) {
        continue;
      }

      if (reportedTimestamp > entity.getLastUpdateTimestamp()) {
        entity.markReported(reportedTimestampString, reportedTimestamp);
      }
    }
  }

  /**
   * Record an entity id as a dependency in the currently running recording
   * @param id Entity id to record as a dependency
   */
  recordDependency(id: string) {
    if (isUntracked()) {
      return;
    }

    if (!this.isRecordingDependencies()) {
      this.logger.debug('Not recording...');
      return;
    }

    const currentRecording = this.#dependencyRecordingStack[this.#dependencyRecordingStack.length - 1]!;

    if (currentRecording.id === id) {
      throw new Error(`${id} can not be dependency of itself.`);
    }

    this.logger.debug(`Recording ${id} as dependency of ${currentRecording.id}...`);

    currentRecording.dependencies.add(id);
  }

  setInitialDeviceMap(deviceMap: Map<string, HassDevice>) {
    this.#initialDeviceMap = deviceMap;
  }

  setInitialEntityMap(entityMap: Map<string, HassEntity>) {
    this.#initialEntityMap = entityMap;
  }

  setInitialStateMap(stateMap: Map<string, HassState>) {
    this.#initialStateMap = stateMap;
  }

  /**
   * Start a recording of dependencies for an entity
   * @param id Id of entity to start a recording for
   */
  startRecordingDependencies(id: string) {
    this.logger.debug(`Starting recording for ${id}...`);

    const savedUntrackedDepth = suspendUntrackedScope();

    this.#dependencyRecordingStack.push({
      id,
      dependencies: new Set<string>(),
      savedUntrackedDepth,
    });

    this.logger.debug(`Stack is ${this.#dependencyRecordingStack.length} recordings deep...`);
  }

  /**
   * Stop a recording of dependencies for an entity
   * @param id Id of entity to stop recording for
   */
  stopRecordingDependencies(id: string) {
    if (!this.isRecordingDependencies()) {
      throw new Error('Not recording...');
    }

    this.logger.debug(`Stopping recording for ${id}...`);

    const recording = this.#dependencyRecordingStack.pop();

    if (typeof recording === 'undefined' || recording.id !== id) {
      if (typeof recording !== 'undefined') {
        restoreUntrackedScope(recording.savedUntrackedDepth);
      }

      throw new Error('Dependency stack got messed up.');
    }

    restoreUntrackedScope(recording.savedUntrackedDepth);

    this.logger.debug(`Dependencies for ${id}`);
    for (const dependency of recording.dependencies) {
      this.logger.debug(`           ${dependency}`);
    }

    this.#dependencyMap.set(id, recording.dependencies);

    this.#buildUpdateMap();
  }

  async subscribe() {
    const stateChangedUnsubscribe = await this.api.subscribe<HassEvent>(async (event) => {
      const stateChangedEvent = event as HassStateChangedEvent;

      const entityId = stateChangedEvent.data.entity_id;

      if (this.#virtualEntityPrefix.length > 0 && entityId.startsWith(this.#virtualEntityPrefix)) {
        this.logger.trace(`Skipping update from state change event for virtual entity ${entityId}...`);

        return;
      }

      if (!this.hasEntity(entityId)) {
        this.logger.debug(`Skipping update from state change event for irrelevant entity ${entityId}...`);

        return;
      }

      const entity = this.getEntity(entityId);

      if (typeof entity === 'undefined') {
        this.logger.error(`Could not find entity ${entityId} for state change event.`);

        return;
      }

      this.#eventQueue.push({
        type: 'state_changed',
        entity,
        event: stateChangedEvent,
      });
    }, 'state_changed');
    this.#unsubscribeCallbacks.push(stateChangedUnsubscribe);

    const entityRegistryUnsubscribe = await this.api.subscribe<HassEvent>((event) => {
      const registryEventData = (event as {data?: HassEntityRegistryUpdatedEventData}).data;
      const candidateEntityIds = [registryEventData?.entity_id, registryEventData?.old_entity_id].filter(
        (candidateIdentifier): candidateIdentifier is string => typeof candidateIdentifier === 'string',
      );

      const isIgnoredVirtualEntity =
        this.#ignoredEntityPrefixes.length > 0 &&
        candidateEntityIds.length > 0 &&
        candidateEntityIds.every(
          (candidateIdentifier) =>
            this.#ignoredEntityPrefixes.some((prefix) => candidateIdentifier.startsWith(prefix)),
        );

      if (isIgnoredVirtualEntity) {
        this.logger.trace(`Ignoring entity_registry_updated for virtual entity ${candidateEntityIds.join(', ')}.`);
        return;
      }

      const registryAction = registryEventData?.action;
      const changedFieldNames =
        registryEventData?.changes !== undefined &&
        registryEventData.changes !== null &&
        typeof registryEventData.changes === 'object'
          ? Object.keys(registryEventData.changes)
          : null;

      if (registryAction === 'update' && changedFieldNames !== null) {
        const hasStructuralChange = changedFieldNames.some((fieldName) =>
          STRUCTURAL_ENTITY_REGISTRY_FIELDS.has(fieldName),
        );

        if (!hasStructuralChange) {
          this.logger.debug(
            {candidateEntityIds, changedFieldNames},
            'Ignoring non-structural entity_registry_updated update event.',
          );
          return;
        }
      }

      const isTrackedEntity = candidateEntityIds.some((candidateIdentifier) => this.hasEntity(candidateIdentifier));
      const hasDiscoverableDomain = candidateEntityIds.some((candidateIdentifier) => {
        const separatorIndex = candidateIdentifier.indexOf('.');

        if (separatorIndex <= 0) {
          return false;
        }

        return DISCOVERABLE_ENTITY_DOMAINS.has(candidateIdentifier.slice(0, separatorIndex));
      });

      if (candidateEntityIds.length > 0 && !isTrackedEntity && !hasDiscoverableDomain) {
        this.logger.debug(
          {candidateEntityIds, registryAction},
          'Ignoring entity_registry_updated event for untracked non-discoverable entity.',
        );
        return;
      }

      this.logger.info(
        {candidateEntityIds, registryAction, changedFieldNames},
        'Relevant entity_registry_updated event received.',
      );
      this.#scheduleStructuralReload('entity_registry_updated');
    }, 'entity_registry_updated');
    this.#unsubscribeCallbacks.push(entityRegistryUnsubscribe);

    const areaRegistryUnsubscribe = await this.api.subscribe<HassEvent>(() => {
      this.#scheduleStructuralReload('area_registry_updated');
    }, 'area_registry_updated');
    this.#unsubscribeCallbacks.push(areaRegistryUnsubscribe);
  }

  /**
   * Unpause event queue
   *
   * Start periodic handling of events.
   */
  unpauseEventQueue() {
    this.logger.info('Unpausing event queue...');

    this.#eventQueuePaused = false;
  }

  /**
   * Update dependents of an entity by its id
   * @param entity Entity to update
   * @param options Optional propagation flags (`force` bypasses `ComputedEntity` minimum latency)
   */
  updatedEntity(entity: Entity, options: {force?: boolean | undefined} = {}) {
    if (this.isRecordingDependencies()) {
      // Defer downstream cascade propagation until the active dependency recording stack
      // unwinds so re-entrant updates cannot pollute an unrelated outer recording frame.
      this.logger.debug(`Deferring update propagation for ${entity.id} onto event queue while recording dependencies.`);

      this.#eventQueue.push({
        type: 'entity_updated',
        entity,
        force: options.force,
      });

      return;
    }

    if (this.#entityUpdateListeners.size > 0) {
      const lastUpdateTimestamp = entity.getLastUpdateTimestamp();
      const entityUpdateEvent: EntityUpdateEvent = {
        id: entity.id,
        value: entity.toHassState().state,
        isStale: entity.isStale(),
        lastUpdated: lastUpdateTimestamp.toMillis() > 0 ? lastUpdateTimestamp.toISO() : null,
        icon: entity.icon,
        attributes: snakify(entity.customAttributes),
      };

      for (const entityUpdateListener of Array.from(this.#entityUpdateListeners)) {
        try {
          entityUpdateListener(entityUpdateEvent);
        } catch (error) {
          this.logger.warn({error}, `Failed to invoke entity update listener for ${entity.id}.`);
        }
      }
    }

    if (entity instanceof ComputedEntity && !entity.id.startsWith('#')) {
      this.api.sendEntityState(entity).then((_) => {
        // noop
      });
    }

    if (this.#updateMap.has(entity.id)) {
      const dependents = this.#updateMap.get(entity.id)!;

      this.logger.debug(`Updating dependents for ${entity.id}...`);

      for (const dependentId of dependents.values()) {
        const dependentEntity = this.#entityMap.get(dependentId);

        if (dependentEntity instanceof ComputedEntity) {
          this.logger.debug(`Setting ${dependentId} as needing an update for the changed value of ${entity.id}...`);

          // set entity as needing an update
          dependentEntity.markDirty(options.force === true);
        }
      }
    } else {
      this.logger.trace(`${entity.id} does not have any dependents...`);
    }

    // TODO: re-evaluate in the future - currently inhibited by cooldown times and so forth
    // if (this.#dependencyMap.has(entity.id)) {
    //   const pendingEntities = this.#dependencyMap.get(entity.id)!.values().toArray();
    //
    //   const visitedEntities = new Set<string>();
    //
    //   // iterate over all dependencies
    //   for (const dependency of pendingEntities) {
    //     if (!dependency.startsWith('schedule')) {
    //       if (visitedEntities.has(dependency)) {
    //         continue;
    //       }
    //
    //       visitedEntities.add(dependency);
    //
    //       const transitiveDependencies = this.#dependencyMap.get(dependency);
    //
    //       if (typeof transitiveDependencies === 'undefined') {
    //         continue;
    //       }
    //
    //       pendingEntities.push(...transitiveDependencies.values())
    //
    //       continue;
    //     }
    //
    //     const schedule = this.getEntity(dependency) as Schedule;
    //
    //     this.logger.warn(`Ticking schedule ${dependency} to reevaluate change to ${entity.id}...`)
    //
    //     // tick schedules, that the entity depends on immediately
    //     this.updatedEntity(schedule);
    //   }
    // } else {
    //   this.logger.trace(`${entity.id} does not have any dependencies...`);
    // }
  }
}
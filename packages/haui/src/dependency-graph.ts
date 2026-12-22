import {createRequire} from 'node:module';
import {
  ComputedEntity,
  ConfigEntity,
  type Entity,
  type Registry,
  Schedule,
  snakify,
  Trigger,
} from '@fklrtw/has';
import {
  renderAppNavigationHtml,
  renderFaviconLinkHtml,
  renderSharedUiStyles,
  renderThemeSyncScript,
} from './ui-shell.js';

/**
 * Resolve the absolute filesystem path to the local Apache ECharts browser bundle
 * (`echarts/dist/echarts.min.js`) from `@fklrtw/haui`'s module resolution context.
 *
 * @returns Absolute path to `echarts.min.js`.
 */
export function resolveEchartsScriptPath(): string {
  const moduleRequire = createRequire(import.meta.url);

  return moduleRequire.resolve('echarts/dist/echarts.min.js');
}

/**
 * Functional role of an entity in the Home Assistant dependency graph,
 * analogous to ZHA's Coordinator / Router / End Device categorization.
 */
export type EntityRole = 'Sensor' | 'Computed' | 'Trigger' | 'Schedule' | 'Internal' | 'Config';

/**
 * Category metadata consumed by Apache ECharts `graph` series legend and styling.
 */
export interface DependencyGraphCategory {
  /**
   * Display name of the entity role category.
   */
  name: EntityRole;

  /**
   * Hex color used for nodes and legend markers in this category.
   */
  color: string;

  /**
   * Apache ECharts symbol shape identifier for nodes in this category.
   */
  symbol: string;
}

/**
 * Single node in the Apache ECharts dependency graph payload.
 */
export interface DependencyGraphNode {
  /**
   * Unique entity identifier (matches Home Assistant `entity_id` or `#internal` ID).
   */
  id: string;

  /**
   * Human-readable friendly name of the entity.
   */
  name: string;

  /**
   * Zero-based index into {@link DEPENDENCY_GRAPH_CATEGORIES}.
   */
  category: number;

  /**
   * Classified functional role of the entity.
   */
  role: EntityRole;

  /**
   * Identifier of the area this entity belongs to, or `null` for global entities.
   */
  areaId: string | null;

  /**
   * Human-readable area name, defaulting to `'Home / Global'` for global entities.
   */
  areaName: string;

  /**
   * Home Assistant device class of the entity, if configured.
   */
  deviceClass: string | null;

  /**
   * Home Assistant domain under which this entity is published (`'sensor'` or `'binary_sensor'`).
   */
  hassDomain: string;

  /**
   * Home Assistant state class of the entity, if configured (e.g. `'measurement'`).
   */
  stateClass: string | null;

  /**
   * Resolved Material Design icon identifier of the entity, if configured.
   */
  icon: string | null;

  /**
   * Resolved snake-cased custom state attributes of the entity.
   */
  attributes: Record<string, unknown>;

  /**
   * Unit of measurement of the entity, if configured.
   */
  unitOfMeasurement: string | null;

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
   * Number of upstream entities that this entity directly depends on (in-degree).
   */
  dependencyCount: number;

  /**
   * Number of downstream entities that directly depend on this entity (out-degree).
   */
  dependentCount: number;

  /**
   * Longest-path topological depth from root nodes (`0` for entities with no dependencies).
   */
  depth: number;

  /**
   * Rendered node diameter in pixels, scaled by total edge degree.
   */
  symbolSize: number;
}

/**
 * Directed edge in the Apache ECharts dependency graph payload.
 * Points from an upstream dependency (`source`) to a downstream dependent (`target`).
 */
export interface DependencyGraphLink {
  /**
   * Upstream entity identifier providing data or update notifications.
   */
  source: string;

  /**
   * Downstream entity identifier that depends on `source`.
   */
  target: string;
}

/**
 * Area filter option exposed to the dependency graph UI dropdown.
 */
export interface DependencyGraphAreaOption {
  /**
   * Area identifier (or `'__global__'` for entities without an assigned area).
   */
  id: string;

  /**
   * Human-readable area display name.
   */
  name: string;
}

/**
 * Complete JSON payload served by `/registry/dependency-graph/data`.
 */
export interface DependencyGraphData {
  /**
   * ISO-8601 timestamp when this graph snapshot was generated.
   */
  generatedAt: string;

  /**
   * Total number of nodes in the graph.
   */
  nodeCount: number;

  /**
   * Total number of directed dependency edges in the graph.
   */
  edgeCount: number;

  /**
   * Ordered list of entity role categories matching node `category` indices.
   */
  categories: DependencyGraphCategory[];

  /**
   * Available area filter options present in the graph.
   */
  areas: DependencyGraphAreaOption[];

  /**
   * Deterministically sorted list of entity nodes.
   */
  nodes: DependencyGraphNode[];

  /**
   * Deterministically sorted list of directed dependency links.
   */
  links: DependencyGraphLink[];
}

/**
 * Sentinel area identifier used in the UI filter for entities without an assigned area.
 */
const GLOBAL_AREA_IDENTIFIER = '__global__';

/**
 * Fixed ordered list of entity role categories for Apache ECharts.
 * Array indices are referenced by {@link DependencyGraphNode.category}.
 */
export const DEPENDENCY_GRAPH_CATEGORIES: DependencyGraphCategory[] = [
  {name: 'Sensor', color: '#03a9f4', symbol: 'circle'},
  {name: 'Computed', color: '#4caf50', symbol: 'circle'},
  {name: 'Trigger', color: '#ff9800', symbol: 'diamond'},
  {name: 'Schedule', color: '#9c27b0', symbol: 'roundRect'},
  {name: 'Internal', color: '#607d8b', symbol: 'circle'},
  {name: 'Config', color: '#26a69a', symbol: 'rect'},
];

/**
 * Classify an entity into a functional {@link EntityRole} for graph categorization.
 *
 * @param entity - Registered entity instance, or `undefined` if referenced only in maps.
 * @param entityIdentifier - Unique identifier of the entity.
 * @returns Functional role classification for the entity.
 */
export function classifyEntityRole(
  entity: Entity | undefined,
  entityIdentifier: string,
): EntityRole {
  if (entity instanceof ConfigEntity || entityIdentifier.startsWith('#config_')) {
    return 'Config';
  }

  if (entityIdentifier.startsWith('#')) {
    return 'Internal';
  }

  if (entity instanceof Trigger) {
    return 'Trigger';
  }

  if (entity instanceof ComputedEntity) {
    return 'Computed';
  }

  if (entity instanceof Schedule) {
    return 'Schedule';
  }

  return 'Sensor';
}

/**
 * Compute longest-path topological depth for each entity in a directed graph.
 *
 * Root entities with no upstream dependencies receive depth `0`, and each downstream
 * dependent receives `max(parentDepth) + 1`. Uses Kahn's topological traversal so
 * diamond DAGs receive accurate longest-path columns and unexpected cycles cannot loop.
 *
 * @param entityIdentifiers - All entity identifiers present in the graph.
 * @param links - Directed dependency links (`source` -> `target`).
 * @returns Map from entity identifier to non-negative integer depth.
 */
export function computeTopologicalDepths(
  entityIdentifiers: Iterable<string>,
  links: DependencyGraphLink[],
): Map<string, number> {
  const depthByEntityIdentifier = new Map<string, number>();
  const inDegreeByEntityIdentifier = new Map<string, number>();
  const downstreamIdentifiersBySource = new Map<string, string[]>();

  for (const entityIdentifier of entityIdentifiers) {
    depthByEntityIdentifier.set(entityIdentifier, 0);
    inDegreeByEntityIdentifier.set(entityIdentifier, 0);
    downstreamIdentifiersBySource.set(entityIdentifier, []);
  }

  for (const link of links) {
    if (!depthByEntityIdentifier.has(link.source)) {
      depthByEntityIdentifier.set(link.source, 0);
      inDegreeByEntityIdentifier.set(link.source, 0);
      downstreamIdentifiersBySource.set(link.source, []);
    }

    if (!depthByEntityIdentifier.has(link.target)) {
      depthByEntityIdentifier.set(link.target, 0);
      inDegreeByEntityIdentifier.set(link.target, 0);
      downstreamIdentifiersBySource.set(link.target, []);
    }

    downstreamIdentifiersBySource.get(link.source)!.push(link.target);
    inDegreeByEntityIdentifier.set(
      link.target,
      (inDegreeByEntityIdentifier.get(link.target) ?? 0) + 1,
    );
  }

  const traversalQueue: string[] = [];

  for (const [entityIdentifier, inDegree] of inDegreeByEntityIdentifier.entries()) {
    if (inDegree === 0) {
      traversalQueue.push(entityIdentifier);
    }
  }

  let queueIndex = 0;

  while (queueIndex < traversalQueue.length) {
    const currentEntityIdentifier = traversalQueue[queueIndex]!;
    queueIndex += 1;

    const currentDepth = depthByEntityIdentifier.get(currentEntityIdentifier) ?? 0;
    const downstreamIdentifiers = downstreamIdentifiersBySource.get(currentEntityIdentifier) ?? [];

    for (const downstreamIdentifier of downstreamIdentifiers) {
      const existingDepth = depthByEntityIdentifier.get(downstreamIdentifier) ?? 0;
      const candidateDepth = currentDepth + 1;

      if (candidateDepth > existingDepth) {
        depthByEntityIdentifier.set(downstreamIdentifier, candidateDepth);
      }

      const remainingInDegree = (inDegreeByEntityIdentifier.get(downstreamIdentifier) ?? 0) - 1;
      inDegreeByEntityIdentifier.set(downstreamIdentifier, remainingInDegree);

      if (remainingInDegree === 0) {
        traversalQueue.push(downstreamIdentifier);
      }
    }
  }

  return depthByEntityIdentifier;
}

/**
 * Compute a ZHA-style dependency graph snapshot from the current {@link Registry} state.
 *
 * This function is strictly read-only: it never reads `entity.value`, so it will not
 * trigger `Registry.recordDependency()` or `ComputedEntity.update()`.
 *
 * @param registry - Application entity and dependency registry.
 * @returns Serializable graph payload ready for Apache ECharts.
 */
export function buildDependencyGraphData(registry: Registry): DependencyGraphData {
  const registeredEntitiesById = new Map<string, Entity>();
  const allEntityIdentifiers = new Set<string>();

  for (const entity of registry.listEntities()) {
    registeredEntitiesById.set(entity.id, entity);
    allEntityIdentifiers.add(entity.id);
  }

  const dependencyMap = registry.getDependencyMap();
  const updateMap = registry.getUpdateMap();

  for (const [dependentEntityIdentifier, dependencyIdentifierSet] of dependencyMap.entries()) {
    allEntityIdentifiers.add(dependentEntityIdentifier);

    for (const dependencyEntityIdentifier of dependencyIdentifierSet) {
      allEntityIdentifiers.add(dependencyEntityIdentifier);
    }
  }

  for (const [sourceEntityIdentifier, dependentIdentifierSet] of updateMap.entries()) {
    allEntityIdentifiers.add(sourceEntityIdentifier);

    for (const dependentEntityIdentifier of dependentIdentifierSet) {
      allEntityIdentifiers.add(dependentEntityIdentifier);
    }
  }

  // Build directed links from upstream dependency -> downstream dependent,
  // matching the direction in which state changes propagate.
  const links: DependencyGraphLink[] = [];
  const dependencyCountByEntityId = new Map<string, number>();
  const dependentCountByEntityId = new Map<string, number>();

  for (const [dependentEntityIdentifier, dependencyIdentifierSet] of dependencyMap.entries()) {
    dependencyCountByEntityId.set(dependentEntityIdentifier, dependencyIdentifierSet.size);

    for (const dependencyEntityIdentifier of dependencyIdentifierSet) {
      links.push({
        source: dependencyEntityIdentifier,
        target: dependentEntityIdentifier,
      });

      const currentDependentCount = dependentCountByEntityId.get(dependencyEntityIdentifier) ?? 0;
      dependentCountByEntityId.set(dependencyEntityIdentifier, currentDependentCount + 1);
    }
  }

  links.sort((firstLink, secondLink) => {
    const sourceComparison = firstLink.source.localeCompare(secondLink.source);

    if (sourceComparison !== 0) {
      return sourceComparison;
    }

    return firstLink.target.localeCompare(secondLink.target);
  });

  const depthByEntityIdentifier = computeTopologicalDepths(allEntityIdentifiers, links);

  const categoryIndexByRole = new Map<EntityRole, number>(
    DEPENDENCY_GRAPH_CATEGORIES.map((category, index) => [category.name, index]),
  );

  let hasGlobalEntities = false;
  const areaNamesById = new Map<string, string>();
  const nodes: DependencyGraphNode[] = [];

  for (const entityIdentifier of allEntityIdentifiers) {
    const entity = registeredEntitiesById.get(entityIdentifier);
    const role = classifyEntityRole(entity, entityIdentifier);
    const category = categoryIndexByRole.get(role) ?? 0;

    const dependencyCount = dependencyCountByEntityId.get(entityIdentifier) ?? 0;
    const dependentCount = dependentCountByEntityId.get(entityIdentifier) ?? 0;
    const depth = depthByEntityIdentifier.get(entityIdentifier) ?? 0;
    const totalDegree = dependencyCount + dependentCount;
    const symbolSize = Math.min(48, Math.max(18, 18 + totalDegree * 2.5));

    const areaId = entity?.area?.id ?? null;
    const areaName = entity?.area?.name ?? 'Home / Global';

    if (areaId === null) {
      hasGlobalEntities = true;
    } else {
      areaNamesById.set(areaId, areaName);
    }

    // Use `toHassState().state` instead of `entity.value` so inspecting the graph
    // never records spurious dependencies or triggers lazy recomputation.
    const stringifiedValue = typeof entity !== 'undefined' ? entity.toHassState().state : null;
    const lastUpdateTimestamp = typeof entity !== 'undefined' ? entity.getLastUpdateTimestamp() : null;
    const lastUpdated =
      lastUpdateTimestamp !== null && lastUpdateTimestamp.toMillis() > 0
        ? lastUpdateTimestamp.toISO()
        : null;

    nodes.push({
      id: entityIdentifier,
      name: entity?.friendlyName ?? entityIdentifier,
      category,
      role,
      areaId,
      areaName,
      deviceClass: entity?.deviceClass ?? null,
      hassDomain: entity?.hassDomain ?? 'sensor',
      stateClass: entity?.stateClass ?? null,
      icon: entity?.icon ?? null,
      attributes: typeof entity !== 'undefined' ? snakify(entity.customAttributes) : {},
      unitOfMeasurement: entity?.unitOfMeasurement ?? null,
      value: stringifiedValue,
      isStale: typeof entity !== 'undefined' ? entity.isStale() : false,
      lastUpdated,
      dependencyCount,
      dependentCount,
      depth,
      symbolSize,
    });
  }

  nodes.sort((firstNode, secondNode) => firstNode.id.localeCompare(secondNode.id));

  const sortedAreas: DependencyGraphAreaOption[] = Array.from(areaNamesById.entries())
    .map(([identifier, name]) => ({id: identifier, name}))
    .sort((firstArea, secondArea) => firstArea.name.localeCompare(secondArea.name));

  const areas: DependencyGraphAreaOption[] = hasGlobalEntities
    ? [{id: GLOBAL_AREA_IDENTIFIER, name: 'Home / Global'}, ...sortedAreas]
    : sortedAreas;

  return {
    generatedAt: new Date().toISOString(),
    nodeCount: nodes.length,
    edgeCount: links.length,
    categories: DEPENDENCY_GRAPH_CATEGORIES,
    areas,
    nodes,
    links,
  };
}

/**
 * Render the self-contained HTML5 page for the interactive Apache ECharts dependency graph.
 *
 * The page loads ECharts from `/registry/dependency-graph/echarts.min.js` and fetches
 * graph snapshots from `/registry/dependency-graph/data`, providing ZHA-style topology
 * navigation, area filtering, search, layout switching, physics toggle, and an entity
 * inspector drawer.
 *
 * @param ingressBasePath - Optional normalized Ingress path prefix (defaults to `''`).
 * @returns Complete HTML document string.
 */
/**
 * Optional chrome and endpoint overrides for {@link renderDependencyGraphHtml} so
 * host applications can embed the inspector under custom routes or branding.
 */
export interface DependencyGraphRenderOptions {
  /** HTML `<title>` text (defaults to `'Dependency Graph'`). */
  title?: string;
  /** Custom navigation HTML placed inside the toolbar (defaults to `renderAppNavigationHtml`). */
  navigationHtml?: string;
  /** Custom `<link rel="icon">` HTML (defaults to `renderFaviconLinkHtml(ingressBasePath)`). */
  faviconHtml?: string;
  /** URL for the ECharts browser bundle. */
  echartsScriptUrl?: string;
  /** URL for the dependency-graph JSON data endpoint. */
  dataEndpointUrl?: string;
  /** URL for the live SSE events endpoint. */
  eventsEndpointUrl?: string;
  /**
   * Prefix applied to `localStorage` keys (`<prefix>-theme` and
   * `<prefix>.dependencyGraph.controlsCollapsed`). Defaults to `'haui'`.
   */
  storageKeyPrefix?: string | undefined;
}

/**
 * Render the standalone Apache ECharts dependency graph inspector HTML document.
 *
 * @param ingressBasePath - Optional normalized Ingress path prefix (defaults to `''`).
 * @param options - Optional chrome, branding, and endpoint URL overrides.
 * @returns Complete HTML document string.
 */
export function renderDependencyGraphHtml(
  ingressBasePath = '',
  options: DependencyGraphRenderOptions = {},
): string {
  const pageTitle = options.title ?? 'Dependency Graph';
  const storageKeyPrefix = options.storageKeyPrefix ?? 'haui';
  const controlsCollapsedStorageKeyLiteral = JSON.stringify(
    `${storageKeyPrefix}.dependencyGraph.controlsCollapsed`,
  );
  const faviconHtml = options.faviconHtml ?? renderFaviconLinkHtml(ingressBasePath);
  const navigationHtml = options.navigationHtml ?? renderAppNavigationHtml('dependency-graph', ingressBasePath);
  const echartsScriptUrl = options.echartsScriptUrl ?? `${ingressBasePath}/registry/dependency-graph/echarts.min.js`;
  const dataEndpointUrl = options.dataEndpointUrl ?? `${ingressBasePath}/registry/dependency-graph/data`;
  const eventsEndpointUrl = options.eventsEndpointUrl ?? `${ingressBasePath}/registry/dependency-graph/events`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${pageTitle}</title>
  ${faviconHtml}
  <script src="${echartsScriptUrl}"></script>
  <style>
    ${renderSharedUiStyles()}

    html, body {
      overflow: hidden;
    }

    .workspace {
      position: relative;
      flex: 1;
      display: flex;
      min-height: 0;
    }

    #graph-container {
      flex: 1;
      height: 100%;
      min-width: 0;
      touch-action: none;
    }

    .inspector-panel {
      width: 340px;
      max-width: 100vw;
      height: 100%;
      overflow-y: auto;
      background-color: var(--background-surface);
      border-left: 1px solid var(--border-subtle);
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      box-shadow: none;
      z-index: 5;
    }

    .inspector-panel.hidden {
      display: none;
    }

    .inspector-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      border-bottom: 1px solid var(--border-subtle);
      padding-bottom: 12px;
    }

    .inspector-title {
      margin: 0;
      font-size: 15px;
      font-weight: 500;
      word-break: break-word;
    }

    .inspector-id {
      margin-top: 4px;
      font-size: 12px;
      color: var(--text-secondary);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      word-break: break-all;
    }

    .inspector-close {
      border: none;
      background: transparent;
      color: var(--text-secondary);
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
      padding: 4px;
    }

    .inspector-close:hover {
      color: var(--text-primary);
    }

    .inspector-actions {
      display: flex;
      gap: 8px;
    }

    .inspector-actions .control-button {
      flex: 1;
    }

    .metadata-grid {
      display: grid;
      grid-template-columns: 112px 1fr;
      gap: 8px 10px;
      font-size: 13px;
    }

    .metadata-label {
      color: var(--text-secondary);
      font-weight: 500;
    }

    .metadata-value {
      word-break: break-word;
    }

    .role-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      background-color: var(--background-elevated);
    }

    .role-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      display: inline-block;
    }

    .neighbor-section h3 {
      margin: 0 0 8px 0;
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-secondary);
    }

    .neighbor-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .neighbor-button {
      width: 100%;
      text-align: left;
      padding: 8px 10px;
      border-radius: 6px;
      border: 1px solid var(--border-subtle);
      background-color: var(--background-elevated);
      color: var(--text-primary);
      cursor: pointer;
      font-size: 12px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .neighbor-button:hover {
      border-color: var(--accent-primary);
    }

    .neighbor-name {
      font-weight: 600;
    }

    .neighbor-id {
      color: var(--text-secondary);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
      word-break: break-all;
    }

    .empty-state {
      font-size: 12px;
      color: var(--text-secondary);
      font-style: italic;
    }

    .lineage-banner {
      position: absolute;
      top: 14px;
      left: 16px;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 6px 12px;
      border-radius: var(--card-border-radius, 12px);
      background-color: var(--background-surface);
      border: 1px solid var(--accent-primary);
      box-shadow: var(--shadow-floating);
      font-size: 12px;
      z-index: 15;
    }

    .lineage-banner.hidden {
      display: none;
    }

    .error-banner {
      position: absolute;
      top: 16px;
      left: 50%;
      transform: translateX(-50%);
      padding: 10px 16px;
      border-radius: 10px;
      background-color: #d32f2f;
      color: #ffffff;
      font-size: 13px;
      font-weight: 500;
      box-shadow: var(--shadow-floating);
      z-index: 20;
      display: none;
    }

    .live-indicator-dot {
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      margin-right: 6px;
      vertical-align: middle;
    }

    .live-indicator-dot.connected {
      background-color: #4caf50;
      box-shadow: 0 0 6px rgba(76, 175, 80, 0.7);
    }

    .live-indicator-dot.connecting,
    .live-indicator-dot.reconnecting {
      background-color: #ff9800;
    }

    .live-indicator-dot.paused {
      background-color: var(--text-secondary);
      opacity: 0.6;
    }

    .graph-legend {
      position: absolute;
      bottom: 14px;
      left: 16px;
      right: 16px;
      width: fit-content;
      max-width: calc(100% - 32px);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      padding: 6px;
      border-radius: var(--card-border-radius, 12px);
      background-color: var(--background-surface);
      border: 1px solid var(--border-subtle);
      box-shadow: var(--shadow-floating);
      z-index: 12;
      pointer-events: auto;
    }

    .legend-item {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      min-height: 36px;
      padding: 6px 12px;
      border-radius: 8px;
      border: 1px solid var(--border-subtle);
      background-color: var(--background-elevated);
      color: var(--text-primary);
      font-family: inherit;
      font-size: 13px;
      font-weight: 500;
      line-height: 1.2;
      cursor: pointer;
      user-select: none;
      -webkit-tap-highlight-color: transparent;
      transition: opacity 0.15s ease, border-color 0.15s ease, background-color 0.15s ease;
    }

    .legend-item:hover {
      border-color: var(--accent-primary);
    }

    .legend-item[aria-pressed="false"] {
      opacity: 0.45;
      background-color: transparent;
    }

    .legend-item[aria-pressed="false"] .legend-label {
      text-decoration: line-through;
    }

    .legend-swatch {
      display: inline-block;
      width: 12px;
      height: 12px;
      flex-shrink: 0;
    }

    .legend-swatch.shape-circle {
      border-radius: 50%;
    }

    .legend-swatch.shape-diamond {
      width: 10px;
      height: 10px;
      transform: rotate(45deg);
      border-radius: 1px;
    }

    .legend-swatch.shape-roundRect {
      border-radius: 3px;
    }

    .legend-swatch.shape-rect {
      border-radius: 1px;
    }

    .toolbar {
      flex-direction: column;
      align-items: stretch;
      gap: 0;
    }

    .toolbar-title-group {
      width: 100%;
      min-height: 56px;
      margin-right: 0;
    }

    .controls-toggle-button {
      margin-left: auto;
      height: 32px;
      padding: 0 10px;
      font-size: 12px;
      gap: 6px;
    }

    .controls-toggle-chevron {
      display: inline-block;
      font-size: 11px;
      line-height: 1;
      transition: transform 0.15s ease;
    }

    .controls-toggle-button[aria-expanded="true"] .controls-toggle-chevron {
      transform: rotate(180deg);
    }

    .toolbar-controls {
      width: 100%;
      padding: 0 0 10px;
    }

    .toolbar-controls.collapsed {
      display: none;
    }

    @media (max-width: 700px), (pointer: coarse) {
      .toolbar {
        padding: 0 10px;
        min-height: 48px;
      }

      .toolbar-title-group {
        min-height: 48px;
        gap: 8px;
      }

      .nav-tab {
        padding: 12px 10px 10px;
        font-size: 13px;
      }

      .timestamp-text {
        display: none;
      }

      .graph-legend {
        bottom: 10px;
        left: 10px;
        right: 10px;
        max-width: calc(100% - 20px);
      }

      .legend-item {
        min-height: 40px;
        padding: 8px 12px;
        font-size: 13px;
      }
    }
  </style>
</head>
<body>
  <div class="app-shell">
    <header class="toolbar">
      <div class="toolbar-title-group">
        ${navigationHtml}
        <span id="stats-badge" class="stats-badge">Loading…</span>
        <span id="generated-at" class="timestamp-text"></span>
        <button
          id="controls-toggle"
          class="control-button controls-toggle-button"
          type="button"
          aria-expanded="true"
          aria-controls="toolbar-controls"
          title="Show or hide graph controls"
        >
          <span id="controls-toggle-label">Controls</span>
          <span class="controls-toggle-chevron" aria-hidden="true">&#9662;</span>
        </button>
      </div>
      <div id="toolbar-controls" class="toolbar-controls">
        <input
          id="search-input"
          class="control-input"
          type="search"
          placeholder="Search entity name or ID…"
          aria-label="Search entity name or ID"
        />
        <select id="area-filter" class="control-select" aria-label="Filter by area">
          <option value="all">All areas</option>
        </select>
        <select id="layout-select" class="control-select" aria-label="Graph layout">
          <option value="swimlanes" selected>Layout: Area Swimlanes</option>
          <option value="solar-systems">Layout: Solar Systems</option>
          <option value="layered">Layout: Layered DAG</option>
          <option value="force">Layout: Force</option>
          <option value="circular">Layout: Circular</option>
        </select>
        <button id="global-toggle" class="control-button" type="button" aria-pressed="true" title="Show or hide global entities and their edges">
          Global: Shown
        </button>
        <button id="config-toggle" class="control-button" type="button" aria-pressed="false" title="Show or hide internal #config_* entities">
          Config: Hidden
        </button>
        <button id="physics-toggle" class="control-button" type="button" aria-pressed="true" disabled title="Pause or resume force simulation (Force layout only)">
          Physics: On
        </button>
        <button id="isolated-toggle" class="control-button" type="button" aria-pressed="true" title="Show or hide entities with no connections">
          Isolated: Shown
        </button>
        <button id="reset-view" class="control-button" type="button" title="Reset zoom and pan">
          Reset View
        </button>
        <button id="refresh-data" class="control-button" type="button" title="Fetch latest dependency graph">
          Refresh
        </button>
        <button id="live-toggle" class="control-button" type="button" aria-pressed="true" title="Toggle live entity update streaming">
          <span id="live-indicator-dot" class="live-indicator-dot connecting" aria-hidden="true"></span>
          <span id="live-toggle-label">Live: Connecting…</span>
        </button>
        <button id="theme-toggle" class="control-button" type="button" title="Switch light or dark theme">
          Theme
        </button>
      </div>
    </header>

    <main class="workspace">
      <div id="error-banner" class="error-banner" role="alert"></div>
      <div id="lineage-banner" class="lineage-banner hidden">
        <span id="lineage-banner-text"></span>
        <button id="exit-lineage-button" class="control-button" type="button">Show full graph</button>
      </div>
      <div id="graph-container"></div>
      <div id="graph-legend" class="graph-legend" role="group" aria-label="Entity category filter"></div>
      <aside id="inspector-panel" class="inspector-panel hidden" aria-label="Entity inspector">
        <div class="inspector-header">
          <div>
            <h2 id="inspector-name" class="inspector-title"></h2>
            <div id="inspector-id" class="inspector-id"></div>
          </div>
          <button id="inspector-close" class="inspector-close" type="button" aria-label="Close inspector">&times;</button>
        </div>
        <div class="inspector-actions">
          <button id="isolate-lineage-button" class="control-button" type="button" aria-pressed="false">
            Isolate lineage
          </button>
        </div>
        <div id="inspector-metadata" class="metadata-grid"></div>
        <div class="neighbor-section">
          <h3>Depends on (Upstream)</h3>
          <ul id="upstream-list" class="neighbor-list"></ul>
        </div>
        <div class="neighbor-section">
          <h3>Updates (Downstream)</h3>
          <ul id="downstream-list" class="neighbor-list"></ul>
        </div>
      </aside>
    </main>
  </div>

  ${renderThemeSyncScript({storageKeyPrefix})}
  <script>
    (function initializeDependencyGraphApplication() {
      const GLOBAL_AREA_IDENTIFIER = '__global__';
      const CONTROLS_COLLAPSED_STORAGE_KEY = ${controlsCollapsedStorageKeyLiteral};
      const DATA_ENDPOINT_URL = '${dataEndpointUrl}';
      const EVENTS_ENDPOINT_URL = '${eventsEndpointUrl}';
      const PULSE_DURATION_MILLISECONDS = 1200;
      const PULSE_FRAME_INTERVAL_MILLISECONDS = 40;

      const graphContainerElement = document.getElementById('graph-container');
      const graphLegendElement = document.getElementById('graph-legend');
      const statsBadgeElement = document.getElementById('stats-badge');
      const generatedAtElement = document.getElementById('generated-at');
      const controlsToggleButton = document.getElementById('controls-toggle');
      const controlsToggleLabelElement = document.getElementById('controls-toggle-label');
      const toolbarControlsElement = document.getElementById('toolbar-controls');
      const searchInputElement = document.getElementById('search-input');
      const areaFilterElement = document.getElementById('area-filter');
      const layoutSelectElement = document.getElementById('layout-select');
      const globalToggleButton = document.getElementById('global-toggle');
      const configToggleButton = document.getElementById('config-toggle');
      const physicsToggleButton = document.getElementById('physics-toggle');
      const isolatedToggleButton = document.getElementById('isolated-toggle');
      const resetViewButton = document.getElementById('reset-view');
      const refreshDataButton = document.getElementById('refresh-data');
      const liveToggleButton = document.getElementById('live-toggle');
      const liveIndicatorDotElement = document.getElementById('live-indicator-dot');
      const liveToggleLabelElement = document.getElementById('live-toggle-label');
      const themeToggleButton = document.getElementById('theme-toggle');
      const errorBannerElement = document.getElementById('error-banner');
      const lineageBannerElement = document.getElementById('lineage-banner');
      const lineageBannerTextElement = document.getElementById('lineage-banner-text');
      const exitLineageButton = document.getElementById('exit-lineage-button');

      const inspectorPanelElement = document.getElementById('inspector-panel');
      const inspectorNameElement = document.getElementById('inspector-name');
      const inspectorIdElement = document.getElementById('inspector-id');
      const isolateLineageButton = document.getElementById('isolate-lineage-button');
      const inspectorMetadataElement = document.getElementById('inspector-metadata');
      const upstreamListElement = document.getElementById('upstream-list');
      const downstreamListElement = document.getElementById('downstream-list');
      const inspectorCloseButton = document.getElementById('inspector-close');

      /**
       * Determine whether the controls toolbar should start collapsed by checking
       * persisted user preference first and falling back to collapsed on narrow screens.
       *
       * @returns True when the controls toolbar should start collapsed.
       */
      function loadInitialControlsCollapsedState() {
        try {
          const storedPreference = window.localStorage.getItem(CONTROLS_COLLAPSED_STORAGE_KEY);
          if (storedPreference === 'true') {
            return true;
          }
          if (storedPreference === 'false') {
            return false;
          }
        } catch (_storageError) {
          // Ignore storage access failures in restricted webviews.
        }

        return typeof window.matchMedia === 'function'
          ? window.matchMedia('(max-width: 768px)').matches
          : false;
      }

      const applicationState = {
        theme: 'light',
        layout: 'swimlanes',
        controlsCollapsed: loadInitialControlsCollapsedState(),
        showGlobalEntities: true,
        showConfigEntities: false,
        physicsEnabled: true,
        showIsolatedNodes: true,
        isolateLineage: false,
        selectedAreaIdentifier: 'all',
        searchQuery: '',
        selectedNodeIdentifier: null,
        hiddenCategories: new Set(),
        graphData: null,
        liveEnabled: true,
        liveConnectionStatus: 'connecting',
        eventSource: null,
      };

      const activePulseStartTimeByNodeId = new Map();
      let pulseAnimationFrameHandle = null;
      let lastPulseRenderTimestamp = 0;
      let pendingStructureRefreshTimer = null;
      let pendingResizeTimer = null;
      let reconnectTimer = null;
      let hasCompletedInitialConnect = false;
      let activeSolarSystemGuides = null;
      let pendingSolarGuideSyncFrame = null;

      applicationState.theme = window.hauiTheme.initialize(function onThemeUpdated(nextTheme) {
        applicationState.theme = nextTheme;
        renderChart();
      });

      /**
       * Apply the current collapsed or expanded state to the controls toolbar and
       * optionally resize and re-render the graph canvas to reclaim freed height.
       *
       * @param shouldResizeChart - Whether to resize and re-render the ECharts instance.
       */
      function applyControlsCollapsedState(shouldResizeChart) {
        const isCollapsed = Boolean(applicationState.controlsCollapsed);
        if (toolbarControlsElement) {
          toolbarControlsElement.classList.toggle('collapsed', isCollapsed);
        }
        if (controlsToggleButton) {
          controlsToggleButton.setAttribute('aria-expanded', String(!isCollapsed));
        }
        if (controlsToggleLabelElement) {
          controlsToggleLabelElement.textContent = 'Controls';
        }
        if (shouldResizeChart) {
          chartInstance.resize();
          renderChart();
        }
      }

      applyControlsCollapsedState(false);
      const chartInstance = window.echarts.init(graphContainerElement);

      /**
       * Escape unsafe HTML characters before interpolating untrusted entity strings.
       */
      function escapeHtml(rawValue) {
        return String(rawValue)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function getCssVariable(variableName) {
        return getComputedStyle(document.documentElement).getPropertyValue(variableName).trim();
      }

      function getStylingTokens() {
        return {
          textPrimary: getCssVariable('--text-primary') || '#212121',
          textSecondary: getCssVariable('--text-secondary') || '#727272',
          surfaceColor: getCssVariable('--background-surface') || '#ffffff',
          elevatedColor: getCssVariable('--background-elevated') || '#f5f5f5',
          borderColor: getCssVariable('--border-subtle') || '#e0e0e0',
          edgeColor: getCssVariable('--edge-color') || '#9e9e9e',
          isDarkTheme: applicationState.theme === 'dark',
        };
      }

      function computePulseIntensity(elapsedMilliseconds) {
        if (elapsedMilliseconds < 0 || elapsedMilliseconds >= PULSE_DURATION_MILLISECONDS) {
          return 0;
        }

        const progress = elapsedMilliseconds / PULSE_DURATION_MILLISECONDS;
        if (progress < 0.12) {
          return progress / 0.12;
        }

        return Math.pow(1 - (progress - 0.12) / 0.88, 2);
      }

      function showErrorBanner(message) {
        errorBannerElement.textContent = message;
        errorBannerElement.style.display = 'block';
      }

      function hideErrorBanner() {
        errorBannerElement.style.display = 'none';
      }

      function populateAreaOptions(areas) {
        const previousSelection = applicationState.selectedAreaIdentifier;
        areaFilterElement.innerHTML = '<option value="all">All areas</option>';

        for (const areaOption of areas) {
          const optionElement = document.createElement('option');
          optionElement.value = areaOption.id;
          optionElement.textContent = areaOption.name;
          areaFilterElement.appendChild(optionElement);
        }

        const selectionStillExists = Array.from(areaFilterElement.options).some(
          (option) => option.value === previousSelection,
        );
        applicationState.selectedAreaIdentifier = selectionStillExists ? previousSelection : 'all';
        areaFilterElement.value = applicationState.selectedAreaIdentifier;
      }

      /**
       * Compute all transitive upstream ancestors and downstream dependents of a node.
       */
      function getTransitiveLineage(rootNodeIdentifier, links) {
        const upstreamAdjacency = new Map();
        const downstreamAdjacency = new Map();

        for (const link of links) {
          if (!upstreamAdjacency.has(link.target)) {
            upstreamAdjacency.set(link.target, []);
          }
          upstreamAdjacency.get(link.target).push(link.source);

          if (!downstreamAdjacency.has(link.source)) {
            downstreamAdjacency.set(link.source, []);
          }
          downstreamAdjacency.get(link.source).push(link.target);
        }

        function traverseBreadthFirst(startIdentifier, adjacencyMap) {
          const visitedIdentifiers = new Set();
          const queue = [startIdentifier];
          let queueCursor = 0;

          while (queueCursor < queue.length) {
            const currentIdentifier = queue[queueCursor];
            queueCursor += 1;

            const neighbors = adjacencyMap.get(currentIdentifier) || [];
            for (const neighborIdentifier of neighbors) {
              if (!visitedIdentifiers.has(neighborIdentifier)) {
                visitedIdentifiers.add(neighborIdentifier);
                queue.push(neighborIdentifier);
              }
            }
          }

          return visitedIdentifiers;
        }

        const upstreamIdentifiers = traverseBreadthFirst(rootNodeIdentifier, upstreamAdjacency);
        const downstreamIdentifiers = traverseBreadthFirst(rootNodeIdentifier, downstreamAdjacency);
        const allIdentifiers = new Set([
          rootNodeIdentifier,
          ...upstreamIdentifiers,
          ...downstreamIdentifiers,
        ]);

        return {
          upstreamIdentifiers,
          downstreamIdentifiers,
          allIdentifiers,
        };
      }

      /**
       * Trim redundant area-name prefixes from labels in Swimlane view while keeping
       * the full entity name intact in tooltips and the inspector drawer.
       */
      function formatSwimlaneDisplayLabel(node) {
        if (node.areaId === null || !node.areaName) {
          return node.name;
        }

        const expectedPrefix = node.areaName + ' ';
        if (
          node.name.length > expectedPrefix.length &&
          node.name.toLowerCase().startsWith(expectedPrefix.toLowerCase())
        ) {
          return node.name.slice(expectedPrefix.length);
        }

        return node.name;
      }

      /**
       * Order nodes within a depth column using a barycenter heuristic against
       * already-positioned upstream neighbors to reduce edge crossings.
       */
      function sortBucketByBarycenter(bucketNodes, upstreamIdentifiersByTarget, rowPositionByIdentifier) {
        return bucketNodes.slice().sort(function compareBucketNodes(firstNode, secondNode) {
          function computeBarycenter(nodeIdentifier) {
            const upstreamIdentifiers = upstreamIdentifiersByTarget.get(nodeIdentifier) || [];
            let positionSum = 0;
            let positionedCount = 0;

            for (const upstreamIdentifier of upstreamIdentifiers) {
              if (rowPositionByIdentifier.has(upstreamIdentifier)) {
                positionSum += rowPositionByIdentifier.get(upstreamIdentifier);
                positionedCount += 1;
              }
            }

            return positionedCount > 0 ? positionSum / positionedCount : Number.POSITIVE_INFINITY;
          }

          const firstBarycenter = computeBarycenter(firstNode.id);
          const secondBarycenter = computeBarycenter(secondNode.id);

          if (firstBarycenter !== secondBarycenter) {
            return firstBarycenter - secondBarycenter;
          }

          if (firstNode.category !== secondNode.category) {
            return firstNode.category - secondNode.category;
          }

          return firstNode.name.localeCompare(secondNode.name);
        });
      }

      /**
       * Read the effective pixel dimensions of the graph canvas container, falling back
       * to viewport dimensions if the layout has not finished measuring yet.
       */
      function getGraphContainerDimensions() {
        return {
          width: Math.max(240, graphContainerElement.clientWidth || window.innerWidth || 800),
          height: Math.max(240, graphContainerElement.clientHeight || window.innerHeight || 600),
        };
      }

      /**
       * Compute deterministic coordinates for the Area Swimlanes layout:
       * Home / Global band on top (if present), followed by a responsive multi-column grid
       * of area swimlanes so both mobile portrait and widescreen viewports stay balanced.
       */
      function computeSwimlanePositions(visibleNodes, visibleLinks, stylingTokens, containerWidth) {
        const COLUMN_SPACING = 220;
        const ROW_SPACING = 76;
        const LANE_HEADER_OFFSET_Y = 34;
        const LANE_VERTICAL_PADDING = 44;
        const LANE_HORIZONTAL_GAP = 140;
        const LANE_VERTICAL_GAP = 64;

        const upstreamIdentifiersByTarget = new Map();
        for (const link of visibleLinks) {
          if (!upstreamIdentifiersByTarget.has(link.target)) {
            upstreamIdentifiersByTarget.set(link.target, []);
          }
          upstreamIdentifiersByTarget.get(link.target).push(link.source);
        }

        const nodesByLaneKey = new Map();
        const laneNameByKey = new Map();

        for (const node of visibleNodes) {
          const laneKey = node.areaId === null ? GLOBAL_AREA_IDENTIFIER : node.areaId;
          if (!nodesByLaneKey.has(laneKey)) {
            nodesByLaneKey.set(laneKey, []);
            laneNameByKey.set(laneKey, node.areaName);
          }
          nodesByLaneKey.get(laneKey).push(node);
        }

        const hasGlobalLane = nodesByLaneKey.has(GLOBAL_AREA_IDENTIFIER);
        const areaLaneKeys = Array.from(nodesByLaneKey.keys())
          .filter((laneKey) => laneKey !== GLOBAL_AREA_IDENTIFIER)
          .sort(function compareAreaLaneKeys(firstKey, secondKey) {
            return laneNameByKey.get(firstKey).localeCompare(laneNameByKey.get(secondKey));
          });

        const positionByIdentifier = new Map();
        const laneHeaderNodes = [];
        let currentTopY = 0;

        function createLaneHeaderNode(laneKey, laneTitle, originX, originY) {
          return {
            id: '__lane_header__' + laneKey,
            name: laneTitle,
            x: originX,
            y: originY,
            fixed: true,
            silent: true,
            isLaneHeader: true,
            symbol: 'circle',
            symbolSize: 0,
            itemStyle: {opacity: 0},
            tooltip: {show: false},
            label: {
              show: true,
              position: 'right',
              formatter: laneTitle,
              color: stylingTokens.textPrimary,
              backgroundColor: stylingTokens.elevatedColor,
              borderColor: stylingTokens.borderColor,
              borderWidth: 1,
              borderRadius: 6,
              padding: [5, 11],
              fontSize: 12,
              fontWeight: 600,
            },
          };
        }

        if (hasGlobalLane) {
          const globalNodes = nodesByLaneKey
            .get(GLOBAL_AREA_IDENTIFIER)
            .slice()
            .sort((firstNode, secondNode) => firstNode.name.localeCompare(secondNode.name));
          const maximumGlobalColumns =
            containerWidth < 680
              ? 2
              : containerWidth < 1100
                ? 3
                : Math.max(4, Math.ceil(Math.sqrt(globalNodes.length * 3)));
          const globalColumnCount = Math.max(
            1,
            Math.min(globalNodes.length || 1, maximumGlobalColumns),
          );
          const globalRowCount = Math.ceil(globalNodes.length / globalColumnCount);

          laneHeaderNodes.push(
            createLaneHeaderNode(
              GLOBAL_AREA_IDENTIFIER,
              laneNameByKey.get(GLOBAL_AREA_IDENTIFIER),
              0,
              currentTopY,
            ),
          );

          const globalNodesStartY = currentTopY + LANE_HEADER_OFFSET_Y + 12;
          globalNodes.forEach(function assignGlobalNodeCoordinate(node, index) {
            const columnIndex = index % globalColumnCount;
            const rowIndex = Math.floor(index / globalColumnCount);
            positionByIdentifier.set(node.id, {
              x: columnIndex * COLUMN_SPACING,
              y: globalNodesStartY + rowIndex * ROW_SPACING,
            });
          });

          currentTopY =
            globalNodesStartY + globalRowCount * ROW_SPACING + LANE_VERTICAL_GAP;
        }

        const maximumGridColumns = containerWidth < 680 ? 1 : containerWidth < 1100 ? 2 : 3;
        const gridColumnCount = Math.min(
          maximumGridColumns,
          areaLaneKeys.length >= 6 ? 3 : areaLaneKeys.length >= 2 ? 2 : 1,
        );

        const laneMetricsByKey = new Map();
        for (const laneKey of areaLaneKeys) {
          const laneNodes = nodesByLaneKey.get(laneKey);
          const nodesByDepth = new Map();
          let maximumDepth = 0;
          let minimumDepth = Number.POSITIVE_INFINITY;
          let maximumColumnSize = 1;

          for (const node of laneNodes) {
            if (node.depth > maximumDepth) {
              maximumDepth = node.depth;
            }
            if (node.depth < minimumDepth) {
              minimumDepth = node.depth;
            }
            if (!nodesByDepth.has(node.depth)) {
              nodesByDepth.set(node.depth, []);
            }
            nodesByDepth.get(node.depth).push(node);
          }

          for (const bucket of nodesByDepth.values()) {
            if (bucket.length > maximumColumnSize) {
              maximumColumnSize = bucket.length;
            }
          }

          const depthSpan = Math.max(1, maximumDepth - (Number.isFinite(minimumDepth) ? minimumDepth : 0) + 1);
          const laneWidth = depthSpan * COLUMN_SPACING;
          const laneHeight =
            LANE_HEADER_OFFSET_Y +
            Math.max(ROW_SPACING, maximumColumnSize * ROW_SPACING) +
            LANE_VERTICAL_PADDING;

          laneMetricsByKey.set(laneKey, {
            nodesByDepth,
            minimumDepth: Number.isFinite(minimumDepth) ? minimumDepth : 0,
            laneWidth,
            laneHeight,
          });
        }

        const gridColumnWidths = new Array(gridColumnCount).fill(COLUMN_SPACING);
        areaLaneKeys.forEach(function measureColumnWidth(laneKey, index) {
          const columnIndex = index % gridColumnCount;
          const metrics = laneMetricsByKey.get(laneKey);
          if (metrics.laneWidth > gridColumnWidths[columnIndex]) {
            gridColumnWidths[columnIndex] = metrics.laneWidth;
          }
        });

        const gridColumnStartX = [];
        let runningX = 0;
        for (let columnIndex = 0; columnIndex < gridColumnCount; columnIndex += 1) {
          gridColumnStartX.push(runningX);
          runningX += gridColumnWidths[columnIndex] + LANE_HORIZONTAL_GAP;
        }

        for (let rowStartIndex = 0; rowStartIndex < areaLaneKeys.length; rowStartIndex += gridColumnCount) {
          const rowLaneKeys = areaLaneKeys.slice(rowStartIndex, rowStartIndex + gridColumnCount);
          let maximumRowHeight = 0;

          for (const laneKey of rowLaneKeys) {
            const metrics = laneMetricsByKey.get(laneKey);
            if (metrics.laneHeight > maximumRowHeight) {
              maximumRowHeight = metrics.laneHeight;
            }
          }

          rowLaneKeys.forEach(function layoutGridCell(laneKey, columnIndex) {
            const cellOriginX = gridColumnStartX[columnIndex];
            const metrics = laneMetricsByKey.get(laneKey);

            laneHeaderNodes.push(
              createLaneHeaderNode(laneKey, laneNameByKey.get(laneKey), cellOriginX, currentTopY),
            );

            const sortedDepths = Array.from(metrics.nodesByDepth.keys()).sort(
              (firstDepth, secondDepth) => firstDepth - secondDepth,
            );
            const rowPositionByIdentifier = new Map();
            const cellNodesTopY = currentTopY + LANE_HEADER_OFFSET_Y + 14;

            for (const depth of sortedDepths) {
              const orderedBucket = sortBucketByBarycenter(
                metrics.nodesByDepth.get(depth),
                upstreamIdentifiersByTarget,
                rowPositionByIdentifier,
              );
              const relativeDepth = depth - metrics.minimumDepth;

              orderedBucket.forEach(function assignNodeCoordinate(node, rowIndex) {
                const nodeY = cellNodesTopY + rowIndex * ROW_SPACING;
                rowPositionByIdentifier.set(node.id, nodeY);
                positionByIdentifier.set(node.id, {
                  x: cellOriginX + relativeDepth * COLUMN_SPACING,
                  y: nodeY,
                });
              });
            }
          });

          currentTopY += maximumRowHeight + LANE_VERTICAL_GAP;
        }

        return {positionByIdentifier, laneHeaderNodes};
      }

      /**
       * Compute deterministic coordinates for the Layered Topological DAG layout:
       * oriented top-to-bottom with topological depth on Y and horizontal rows on X.
       */
      function computeLayeredDagPositions(visibleNodes, visibleLinks) {
        const LAYER_VERTICAL_SPACING = 220;
        const NODE_HORIZONTAL_SPACING = 110;

        const upstreamIdentifiersByTarget = new Map();
        for (const link of visibleLinks) {
          if (!upstreamIdentifiersByTarget.has(link.target)) {
            upstreamIdentifiersByTarget.set(link.target, []);
          }
          upstreamIdentifiersByTarget.get(link.target).push(link.source);
        }

        const nodesByDepth = new Map();
        for (const node of visibleNodes) {
          if (!nodesByDepth.has(node.depth)) {
            nodesByDepth.set(node.depth, []);
          }
          nodesByDepth.get(node.depth).push(node);
        }

        const sortedDepths = Array.from(nodesByDepth.keys()).sort((firstDepth, secondDepth) => firstDepth - secondDepth);
        const positionByIdentifier = new Map();
        const columnPositionByIdentifier = new Map();

        for (const depth of sortedDepths) {
          const bucket = nodesByDepth.get(depth).slice().sort(function compareLayeredNodes(firstNode, secondNode) {
            const firstIsGlobal = firstNode.areaId === null ? 0 : 1;
            const secondIsGlobal = secondNode.areaId === null ? 0 : 1;
            if (firstIsGlobal !== secondIsGlobal) {
              return firstIsGlobal - secondIsGlobal;
            }

            const areaComparison = firstNode.areaName.localeCompare(secondNode.areaName);
            if (areaComparison !== 0) {
              return areaComparison;
            }

            const firstSorted = sortBucketByBarycenter(
              [firstNode, secondNode],
              upstreamIdentifiersByTarget,
              columnPositionByIdentifier,
            );
            return firstSorted[0].id === firstNode.id ? -1 : 1;
          });

          const rowWidth = bucket.length * NODE_HORIZONTAL_SPACING;
          const rowStartX = -rowWidth / 2 + NODE_HORIZONTAL_SPACING / 2;

          bucket.forEach(function assignNodeCoordinate(node, columnIndex) {
            const nodeX = rowStartX + columnIndex * NODE_HORIZONTAL_SPACING;
            columnPositionByIdentifier.set(node.id, nodeX);
            positionByIdentifier.set(node.id, {
              x: nodeX,
              y: depth * LAYER_VERTICAL_SPACING,
            });
          });
        }

        return positionByIdentifier;
      }

      /**
       * Compute a deterministic hash value in the range [-1, 1] from an arbitrary string
       * so asteroid belt jitter remains stable across re-renders and live SSE pulse frames.
       *
       * @param inputText - Seed string such as an entity identifier and axis tag.
       * @returns Deterministic floating-point value in [-1, 1].
       */
      function computeDeterministicUnitHash(inputText) {
        let hashAccumulator = 2166136261;

        for (let characterIndex = 0; characterIndex < inputText.length; characterIndex += 1) {
          hashAccumulator ^= inputText.charCodeAt(characterIndex);
          hashAccumulator = Math.imul(hashAccumulator, 16777619);
        }

        const unsignedHash = hashAccumulator >>> 0;
        return (unsignedHash / 4294967295) * 2 - 1;
      }

      /**
       * Compute deterministic coordinates for the Solar Systems layout:
       * - Each Home Assistant area forms an independent solar system with a glowing Sun hub
       *   at its center and entities arranged on concentric orbits flowing inward
       *   (outer orbits = raw sensors/schedules, middle = computed, inner = triggers/outputs).
       * - Multiple area solar systems are packed in concentric circular rings around the origin.
       * - Global entities (areaId === null) form an outer asteroid belt grouped into role sectors
       *   with deterministic radial scatter encircling all area solar systems.
       *
       * @param visibleNodes - Filtered dependency graph nodes to position.
       * @param visibleLinks - Filtered dependency graph edges between visible nodes.
       * @param stylingTokens - Active theme color tokens for Sun hub badges.
       * @returns Node coordinates, Sun hub nodes, and guide ring geometry.
       */
      function computeSolarSystemLayout(visibleNodes, visibleLinks, stylingTokens) {
        const SUN_CORE_RADIUS = 52;
        const MINIMUM_ORBIT_SPACING = 62;
        const MINIMUM_PLANET_ARC_SPACING = 56;
        const SYSTEM_OUTER_MARGIN = 48;
        const SYSTEM_PACKING_GAP = 64;
        const BELT_CLEARANCE_FROM_SYSTEMS = 110;
        const MINIMUM_ASTEROID_ARC_SPACING = 52;

        const ORBIT_ROLE_PRIORITY = {
          Trigger: 0,
          Computed: 1,
          Sensor: 2,
          Schedule: 3,
          Internal: 4,
          Config: 5,
        };
        const ASTEROID_SECTOR_ROLE_ORDER = [
          'Sensor',
          'Schedule',
          'Internal',
          'Computed',
          'Config',
          'Trigger',
        ];

        const positionByIdentifier = new Map();
        const sunHubNodes = [];
        const systemGuides = [];

        const globalNodes = [];
        const nodesByAreaKey = new Map();
        const areaNameByKey = new Map();
        const areaKeyByNodeIdentifier = new Map();

        for (const node of visibleNodes) {
          if (node.areaId === null) {
            globalNodes.push(node);
          } else {
            const areaKey = node.areaId;
            areaKeyByNodeIdentifier.set(node.id, areaKey);

            if (!nodesByAreaKey.has(areaKey)) {
              nodesByAreaKey.set(areaKey, []);
              areaNameByKey.set(areaKey, node.areaName);
            }
            nodesByAreaKey.get(areaKey).push(node);
          }
        }

        const sortedAreaKeys = Array.from(nodesByAreaKey.keys()).sort(
          function compareAreaKeys(firstAreaKey, secondAreaKey) {
            return areaNameByKey.get(firstAreaKey).localeCompare(areaNameByKey.get(secondAreaKey));
          },
        );

        const localLinksByAreaKey = new Map();
        for (const areaKey of sortedAreaKeys) {
          localLinksByAreaKey.set(areaKey, []);
        }

        for (const link of visibleLinks) {
          const sourceAreaKey = areaKeyByNodeIdentifier.get(link.source);
          const targetAreaKey = areaKeyByNodeIdentifier.get(link.target);
          if (sourceAreaKey && sourceAreaKey === targetAreaKey) {
            localLinksByAreaKey.get(sourceAreaKey).push(link);
          }
        }

        const preparedSystems = [];

        for (const areaKey of sortedAreaKeys) {
          const areaNodes = nodesByAreaKey.get(areaKey);
          const areaLinks = localLinksByAreaKey.get(areaKey) || [];
          const localDepthByIdentifier = new Map();
          const localInDegreeByIdentifier = new Map();
          const localDownstreamByIdentifier = new Map();

          for (const node of areaNodes) {
            localDepthByIdentifier.set(node.id, 0);
            localInDegreeByIdentifier.set(node.id, 0);
            localDownstreamByIdentifier.set(node.id, []);
          }

          for (const link of areaLinks) {
            if (
              localDownstreamByIdentifier.has(link.source) &&
              localInDegreeByIdentifier.has(link.target)
            ) {
              localDownstreamByIdentifier.get(link.source).push(link.target);
              localInDegreeByIdentifier.set(
                link.target,
                (localInDegreeByIdentifier.get(link.target) || 0) + 1,
              );
            }
          }

          const traversalQueue = [];
          for (const [entityIdentifier, inDegree] of localInDegreeByIdentifier.entries()) {
            if (inDegree === 0) {
              traversalQueue.push(entityIdentifier);
            }
          }

          let queueIndex = 0;
          while (queueIndex < traversalQueue.length) {
            const currentIdentifier = traversalQueue[queueIndex];
            queueIndex += 1;
            const currentDepth = localDepthByIdentifier.get(currentIdentifier) || 0;
            const downstreamIdentifiers = localDownstreamByIdentifier.get(currentIdentifier) || [];

            for (const targetIdentifier of downstreamIdentifiers) {
              const candidateDepth = currentDepth + 1;
              if (candidateDepth > (localDepthByIdentifier.get(targetIdentifier) || 0)) {
                localDepthByIdentifier.set(targetIdentifier, candidateDepth);
              }
              const nextInDegree = (localInDegreeByIdentifier.get(targetIdentifier) || 0) - 1;
              localInDegreeByIdentifier.set(targetIdentifier, nextInDegree);
              if (nextInDegree === 0) {
                traversalQueue.push(targetIdentifier);
              }
            }
          }

          let maximumLocalDepth = 0;
          for (const depthValue of localDepthByIdentifier.values()) {
            if (depthValue > maximumLocalDepth) {
              maximumLocalDepth = depthValue;
            }
          }

          // Reverse depth so outputs/triggers orbit closest to the Sun and raw sensors orbit outermost.
          const nodesByOrbitIndex = new Map();
          for (const node of areaNodes) {
            const localDepth = localDepthByIdentifier.get(node.id) || 0;
            const orbitIndex = maximumLocalDepth - localDepth;
            if (!nodesByOrbitIndex.has(orbitIndex)) {
              nodesByOrbitIndex.set(orbitIndex, []);
            }
            nodesByOrbitIndex.get(orbitIndex).push(node);
          }

          const sortedOrbitKeys = Array.from(nodesByOrbitIndex.keys()).sort(
            function compareOrbitKeys(firstOrbit, secondOrbit) {
              return firstOrbit - secondOrbit;
            },
          );

          const orbitRadii = [];
          const relativeNodeOffsets = [];
          let previousOrbitRadius = SUN_CORE_RADIUS + 24 - MINIMUM_ORBIT_SPACING;

          sortedOrbitKeys.forEach(function layoutOrbitRing(orbitKey, orbitLevelIndex) {
            const orbitNodes = nodesByOrbitIndex.get(orbitKey).slice().sort(
              function compareOrbitNodes(firstNode, secondNode) {
                const firstRoleOrder = ORBIT_ROLE_PRIORITY[firstNode.role] ?? 99;
                const secondRoleOrder = ORBIT_ROLE_PRIORITY[secondNode.role] ?? 99;
                if (firstRoleOrder !== secondRoleOrder) {
                  return firstRoleOrder - secondRoleOrder;
                }
                return firstNode.name.localeCompare(secondNode.name);
              },
            );

            const requiredRadiusForCircumference =
              (orbitNodes.length * MINIMUM_PLANET_ARC_SPACING) / (Math.PI * 2);
            const orbitRadius = Math.max(
              previousOrbitRadius + MINIMUM_ORBIT_SPACING,
              requiredRadiusForCircumference,
            );
            previousOrbitRadius = orbitRadius;
            orbitRadii.push(orbitRadius);

            const angularOffsetRadians = orbitLevelIndex * 0.35;
            orbitNodes.forEach(function assignPlanetOffset(planetNode, planetIndex) {
              const planetAngleRadians =
                -Math.PI / 2 +
                (planetIndex / orbitNodes.length) * Math.PI * 2 +
                angularOffsetRadians;
              relativeNodeOffsets.push({
                identifier: planetNode.id,
                offsetX: Math.cos(planetAngleRadians) * orbitRadius,
                offsetY: Math.sin(planetAngleRadians) * orbitRadius,
              });
            });
          });

          const outermostOrbitRadius =
            orbitRadii.length > 0 ? orbitRadii[orbitRadii.length - 1] : SUN_CORE_RADIUS;
          const systemOuterRadius = outermostOrbitRadius + SYSTEM_OUTER_MARGIN;

          preparedSystems.push({
            areaKey: areaKey,
            areaName: areaNameByKey.get(areaKey),
            orbitRadii: orbitRadii,
            outerRadius: systemOuterRadius,
            relativeNodeOffsets: relativeNodeOffsets,
          });
        }

        // Pack area solar systems in concentric circular rings so the outer asteroid belt hugs them.
        const systemCount = preparedSystems.length;
        let maximumSystemRadius = 0;
        for (const preparedSystem of preparedSystems) {
          if (preparedSystem.outerRadius > maximumSystemRadius) {
            maximumSystemRadius = preparedSystem.outerRadius;
          }
        }

        const systemCenters = [];
        let boundingRadiusOfSystems = 140;

        if (systemCount === 1) {
          systemCenters.push({centerX: 0, centerY: 0});
          boundingRadiusOfSystems = preparedSystems[0].outerRadius;
        } else if (systemCount >= 2 && systemCount <= 6) {
          const minimumCenterSeparation = maximumSystemRadius * 2 + SYSTEM_PACKING_GAP;
          const ringRadius = Math.max(
            maximumSystemRadius + SYSTEM_PACKING_GAP / 2,
            minimumCenterSeparation / (2 * Math.sin(Math.PI / systemCount)),
          );

          for (let systemIndex = 0; systemIndex < systemCount; systemIndex += 1) {
            const systemAngleRadians =
              -Math.PI / 2 + (systemIndex / systemCount) * Math.PI * 2;
            systemCenters.push({
              centerX: Math.cos(systemAngleRadians) * ringRadius,
              centerY: Math.sin(systemAngleRadians) * ringRadius,
            });
          }

          boundingRadiusOfSystems = ringRadius + maximumSystemRadius;
        } else if (systemCount >= 7) {
          const minimumCenterSeparation = maximumSystemRadius * 2 + SYSTEM_PACKING_GAP;
          systemCenters.push({centerX: 0, centerY: 0});

          let assignedSystemCount = 1;
          let ringNumber = 1;
          let outermostRingRadius = 0;

          while (assignedSystemCount < systemCount) {
            const ringCapacity = 6 * ringNumber;
            const systemsInThisRing = Math.min(ringCapacity, systemCount - assignedSystemCount);
            const minimumStepRadius = ringNumber * minimumCenterSeparation;
            const chordSafeRadius =
              systemsInThisRing > 1
                ? minimumCenterSeparation / (2 * Math.sin(Math.PI / systemsInThisRing))
                : minimumStepRadius;
            const ringRadius = Math.max(minimumStepRadius, chordSafeRadius);
            const ringRotationOffset = ringNumber % 2 === 0 ? Math.PI / systemsInThisRing : 0;

            for (let slotIndex = 0; slotIndex < systemsInThisRing; slotIndex += 1) {
              const slotAngleRadians =
                -Math.PI / 2 +
                (slotIndex / systemsInThisRing) * Math.PI * 2 +
                ringRotationOffset;
              systemCenters.push({
                centerX: Math.cos(slotAngleRadians) * ringRadius,
                centerY: Math.sin(slotAngleRadians) * ringRadius,
              });
            }

            outermostRingRadius = ringRadius;
            assignedSystemCount += systemsInThisRing;
            ringNumber += 1;
          }

          boundingRadiusOfSystems = outermostRingRadius + maximumSystemRadius;
        }

        const isDarkTheme = Boolean(stylingTokens && stylingTokens.isDarkTheme);
        const sunFillColor = isDarkTheme ? '#ffb300' : '#f59e0b';
        const sunBorderColor = isDarkTheme ? '#ffe082' : '#fef3c7';
        const sunShadowColor = isDarkTheme
          ? 'rgba(255, 193, 7, 0.55)'
          : 'rgba(245, 158, 11, 0.45)';

        preparedSystems.forEach(function finalizeSystem(preparedSystem, systemIndex) {
          const centerCoordinate = systemCenters[systemIndex] || {centerX: 0, centerY: 0};

          for (const relativeOffset of preparedSystem.relativeNodeOffsets) {
            positionByIdentifier.set(relativeOffset.identifier, {
              x: centerCoordinate.centerX + relativeOffset.offsetX,
              y: centerCoordinate.centerY + relativeOffset.offsetY,
            });
          }

          sunHubNodes.push({
            id: '__solar_sun__' + preparedSystem.areaKey,
            name: preparedSystem.areaName,
            x: centerCoordinate.centerX,
            y: centerCoordinate.centerY,
            fixed: true,
            silent: true,
            isLaneHeader: true,
            symbol: 'circle',
            symbolSize: 30,
            itemStyle: {
              color: sunFillColor,
              borderColor: sunBorderColor,
              borderWidth: 2,
              shadowBlur: 24,
              shadowColor: sunShadowColor,
              opacity: 0.95,
            },
            tooltip: {show: false},
            label: {
              show: true,
              position: 'inside',
              formatter: preparedSystem.areaName,
              color: stylingTokens.textPrimary,
              backgroundColor: stylingTokens.elevatedColor,
              borderColor: stylingTokens.borderColor,
              borderWidth: 1,
              borderRadius: 6,
              padding: [4, 9],
              fontSize: 11,
              fontWeight: 600,
            },
          });

          systemGuides.push({
            areaKey: preparedSystem.areaKey,
            centerX: centerCoordinate.centerX,
            centerY: centerCoordinate.centerY,
            orbitRadii: preparedSystem.orbitRadii,
            outerRadius: preparedSystem.outerRadius,
          });
        });

        let asteroidBeltGuide = null;

        if (globalNodes.length > 0) {
          const nodesByRole = new Map();
          for (const roleName of ASTEROID_SECTOR_ROLE_ORDER) {
            nodesByRole.set(roleName, []);
          }

          for (const globalNode of globalNodes) {
            const roleKey = nodesByRole.has(globalNode.role) ? globalNode.role : 'Internal';
            nodesByRole.get(roleKey).push(globalNode);
          }

          const nonEmptyRoleSectors = [];
          for (const roleName of ASTEROID_SECTOR_ROLE_ORDER) {
            const sectorNodes = nodesByRole.get(roleName);
            if (sectorNodes && sectorNodes.length > 0) {
              sectorNodes.sort(function compareGlobalNodes(firstNode, secondNode) {
                return firstNode.name.localeCompare(secondNode.name);
              });
              nonEmptyRoleSectors.push({
                roleName: roleName,
                nodes: sectorNodes,
              });
            }
          }

          const beltHalfBandWidth = Math.min(
            95,
            Math.max(42, Math.sqrt(globalNodes.length) * 14),
          );
          const minimumRadiusForGlobalCount =
            (globalNodes.length * MINIMUM_ASTEROID_ARC_SPACING) / (Math.PI * 2);
          const beltInnerRadius = Math.max(
            boundingRadiusOfSystems + BELT_CLEARANCE_FROM_SYSTEMS,
            minimumRadiusForGlobalCount - beltHalfBandWidth,
          );
          const beltOuterRadius = beltInnerRadius + beltHalfBandWidth * 2;
          const beltCenterRadius = (beltInnerRadius + beltOuterRadius) / 2;

          const sectorGapRadians = nonEmptyRoleSectors.length > 1 ? 0.06 : 0;
          const totalSectorGapRadians = sectorGapRadians * nonEmptyRoleSectors.length;
          const availableSectorSpanRadians = Math.max(
            0.5,
            Math.PI * 2 - totalSectorGapRadians,
          );

          let currentSectorStartAngle = -Math.PI / 2;

          for (const roleSector of nonEmptyRoleSectors) {
            const sectorSpanRadians =
              (roleSector.nodes.length / globalNodes.length) * availableSectorSpanRadians;
            const sectorStepRadians = sectorSpanRadians / roleSector.nodes.length;

            roleSector.nodes.forEach(function assignAsteroidPosition(globalNode, nodeIndex) {
              const baseAngleRadians =
                currentSectorStartAngle + (nodeIndex + 0.5) * sectorStepRadians;
              const radialOffset =
                computeDeterministicUnitHash(globalNode.id + ':radius') *
                (beltHalfBandWidth * 0.72);
              const angularJitter =
                computeDeterministicUnitHash(globalNode.id + ':angle') *
                Math.min(0.03, sectorStepRadians * 0.18);
              const asteroidAngleRadians = baseAngleRadians + angularJitter;
              const asteroidRadius = beltCenterRadius + radialOffset;

              positionByIdentifier.set(globalNode.id, {
                x: Math.cos(asteroidAngleRadians) * asteroidRadius,
                y: Math.sin(asteroidAngleRadians) * asteroidRadius,
              });
            });

            currentSectorStartAngle += sectorSpanRadians + sectorGapRadians;
          }

          asteroidBeltGuide = {
            centerX: 0,
            centerY: 0,
            innerRadius: beltInnerRadius,
            outerRadius: beltOuterRadius,
          };
        }

        return {
          positionByIdentifier: positionByIdentifier,
          sunHubNodes: sunHubNodes,
          solarSystemGuides: {
            systems: systemGuides,
            asteroidBelt: asteroidBeltGuide,
          },
        };
      }

      /**
       * Estimate the initial coordinate-to-pixel scale factor ECharts will apply when
       * fitting a static-coordinate layout into the current graph container.
       *
       * @param positionByIdentifier - Map from entity identifier to layout coordinates.
       * @param containerWidth - Graph container width in pixels.
       * @param containerHeight - Graph container height in pixels.
       * @param solarSystemGuides - Optional orbital and asteroid belt bounds for Solar Systems.
       * @returns Estimated initial coordinate-to-pixel scale factor.
       */
      function computeCoordinateFitScale(
        positionByIdentifier,
        containerWidth,
        containerHeight,
        solarSystemGuides,
      ) {
        if (!positionByIdentifier || positionByIdentifier.size === 0) {
          return 1;
        }

        let minimumX = Number.POSITIVE_INFINITY;
        let maximumX = Number.NEGATIVE_INFINITY;
        let minimumY = Number.POSITIVE_INFINITY;
        let maximumY = Number.NEGATIVE_INFINITY;

        for (const coordinate of positionByIdentifier.values()) {
          if (coordinate.x < minimumX) {
            minimumX = coordinate.x;
          }
          if (coordinate.x > maximumX) {
            maximumX = coordinate.x;
          }
          if (coordinate.y < minimumY) {
            minimumY = coordinate.y;
          }
          if (coordinate.y > maximumY) {
            maximumY = coordinate.y;
          }
        }

        if (solarSystemGuides) {
          for (const systemGuide of solarSystemGuides.systems) {
            minimumX = Math.min(minimumX, systemGuide.centerX - systemGuide.outerRadius);
            maximumX = Math.max(maximumX, systemGuide.centerX + systemGuide.outerRadius);
            minimumY = Math.min(minimumY, systemGuide.centerY - systemGuide.outerRadius);
            maximumY = Math.max(maximumY, systemGuide.centerY + systemGuide.outerRadius);
          }

          if (solarSystemGuides.asteroidBelt) {
            const beltGuide = solarSystemGuides.asteroidBelt;
            minimumX = Math.min(minimumX, beltGuide.centerX - beltGuide.outerRadius);
            maximumX = Math.max(maximumX, beltGuide.centerX + beltGuide.outerRadius);
            minimumY = Math.min(minimumY, beltGuide.centerY - beltGuide.outerRadius);
            maximumY = Math.max(maximumY, beltGuide.centerY + beltGuide.outerRadius);
          }
        }

        // Include margin for lane headers and node labels around the coordinate bounds.
        const spanWidth = Math.max(1, maximumX - minimumX + 160);
        const spanHeight = Math.max(1, maximumY - minimumY + 160);

        return Math.min(1, containerWidth / spanWidth, containerHeight / spanHeight);
      }

      /**
       * Compute a viewport- and layout-aware base symbol size so nodes remain legible
       * without overlapping on narrow mobile screens or dense graphs.
       */
      function computeResponsiveNodeSize(
        node,
        isStaticCoordinateLayout,
        fitScale,
        containerWidth,
        containerHeight,
        visibleNodeCount,
      ) {
        const totalDegree = node.dependencyCount + node.dependentCount;

        if (isStaticCoordinateLayout) {
          const minimumCoordinateSpacing =
            applicationState.layout === 'swimlanes'
              ? 76
              : applicationState.layout === 'solar-systems'
                ? 56
                : 110;
          const fittedSpacingPixels = minimumCoordinateSpacing * fitScale;
          const maximumSafeSymbolSize = Math.max(6, Math.min(22, Math.floor(fittedSpacingPixels * 0.52)));
          const minimumSafeSymbolSize = Math.max(5, Math.min(12, Math.floor(maximumSafeSymbolSize * 0.65)));

          return Math.min(
            maximumSafeSymbolSize,
            Math.max(minimumSafeSymbolSize, minimumSafeSymbolSize + totalDegree * 0.8),
          );
        }

        const viewportFactor = Math.max(0.45, Math.min(1, Math.min(containerWidth, containerHeight) / 760));
        const densityFactor = visibleNodeCount > 40 ? Math.max(0.65, 40 / visibleNodeCount) : 1;

        return Math.max(8, Math.min(34, node.symbolSize * viewportFactor * densityFactor));
      }

      function getFilteredGraph(stylingTokens, currentTimestamp) {
        const graphData = applicationState.graphData;
        if (!graphData) {
          return {nodes: [], links: [], categories: [], visibleEntityCount: 0, visibleEdgeCount: 0};
        }

        const effectiveTimestamp =
          typeof currentTimestamp === 'number' ? currentTimestamp : performance.now();
        const normalizedQuery = applicationState.searchQuery.trim().toLowerCase();

        let candidateNodes = graphData.nodes.filter((node) => {
          if (applicationState.hiddenCategories.has(node.role)) {
            return false;
          }
          if (!applicationState.showConfigEntities && node.role === 'Config') {
            return false;
          }
          if (!applicationState.showGlobalEntities && node.areaId === null) {
            return false;
          }
          if (applicationState.selectedAreaIdentifier === 'all') {
            return true;
          }
          if (applicationState.selectedAreaIdentifier === GLOBAL_AREA_IDENTIFIER) {
            return node.areaId === null;
          }
          return node.areaId === applicationState.selectedAreaIdentifier;
        });

        if (!applicationState.showIsolatedNodes) {
          candidateNodes = candidateNodes.filter(
            (node) => node.dependencyCount + node.dependentCount > 0,
          );
        }

        const selectedLineage = applicationState.selectedNodeIdentifier
          ? getTransitiveLineage(applicationState.selectedNodeIdentifier, graphData.links)
          : null;

        if (applicationState.isolateLineage && selectedLineage) {
          candidateNodes = candidateNodes.filter((node) =>
            selectedLineage.allIdentifiers.has(node.id),
          );
        }

        const visibleNodeIdentifiers = new Set(candidateNodes.map((node) => node.id));
        const nodeByIdentifier = new Map(candidateNodes.map((node) => [node.id, node]));
        const visibleLinks = graphData.links.filter(
          (link) => visibleNodeIdentifiers.has(link.source) && visibleNodeIdentifiers.has(link.target),
        );

        const containerDimensions = getGraphContainerDimensions();
        let positionByIdentifier = null;
        let laneHeaderNodes = [];
        let solarSystemGuides = null;

        if (applicationState.layout === 'swimlanes') {
          const swimlaneResult = computeSwimlanePositions(
            candidateNodes,
            visibleLinks,
            stylingTokens,
            containerDimensions.width,
          );
          positionByIdentifier = swimlaneResult.positionByIdentifier;
          laneHeaderNodes = swimlaneResult.laneHeaderNodes;
        } else if (applicationState.layout === 'solar-systems') {
          const solarSystemResult = computeSolarSystemLayout(
            candidateNodes,
            visibleLinks,
            stylingTokens,
          );
          positionByIdentifier = solarSystemResult.positionByIdentifier;
          laneHeaderNodes = solarSystemResult.sunHubNodes;
          solarSystemGuides = solarSystemResult.solarSystemGuides;
        } else if (applicationState.layout === 'layered') {
          positionByIdentifier = computeLayeredDagPositions(candidateNodes, visibleLinks);
        }

        const isStaticCoordinateLayout =
          applicationState.layout === 'swimlanes' ||
          applicationState.layout === 'layered' ||
          applicationState.layout === 'solar-systems';
        const coordinateFitScale = isStaticCoordinateLayout
          ? computeCoordinateFitScale(
              positionByIdentifier,
              containerDimensions.width,
              containerDimensions.height,
              solarSystemGuides,
            )
          : 1;

        const categoryMap = graphData.categories;
        const styledNodes = candidateNodes.map((node) => {
          const categoryDefinition = categoryMap[node.category] || categoryMap[0];
          const categoryColor = categoryDefinition ? categoryDefinition.color : '#03a9f4';
          const matchesSearch =
            normalizedQuery.length === 0 ||
            node.name.toLowerCase().includes(normalizedQuery) ||
            node.id.toLowerCase().includes(normalizedQuery);
          const isSelected = applicationState.selectedNodeIdentifier === node.id;
          const inSelectedLineage = selectedLineage ? selectedLineage.allIdentifiers.has(node.id) : true;
          const nodeOpacity = !matchesSearch ? 0.14 : inSelectedLineage ? 1 : 0.14;
          const computedPosition = positionByIdentifier ? positionByIdentifier.get(node.id) : null;
          const displayLabel =
            applicationState.layout === 'swimlanes' ||
            applicationState.layout === 'solar-systems'
              ? formatSwimlaneDisplayLabel(node)
              : node.name;
          const baseSymbolSize = computeResponsiveNodeSize(
            node,
            isStaticCoordinateLayout,
            coordinateFitScale,
            containerDimensions.width,
            containerDimensions.height,
            candidateNodes.length,
          );
          const selectionBoost = Math.max(3, Math.round(baseSymbolSize * 0.35));
          const renderedSymbolSize = isSelected
            ? baseSymbolSize + selectionBoost
            : baseSymbolSize;

          const pulseStartedAt = activePulseStartTimeByNodeId.get(node.id);
          const pulseIntensity =
            typeof pulseStartedAt === 'number'
              ? computePulseIntensity(effectiveTimestamp - pulseStartedAt)
              : 0;
          const pulseBoost = Math.max(4, baseSymbolSize * 0.45);
          const pulsedSymbolSize =
            pulseIntensity > 0
              ? renderedSymbolSize + pulseIntensity * pulseBoost
              : renderedSymbolSize;

          const styledNode = {
            ...node,
            fullName: node.name,
            name: displayLabel,
            symbol: categoryDefinition ? categoryDefinition.symbol : 'circle',
            symbolSize: pulsedSymbolSize,
            itemStyle: {
              color: categoryColor,
              opacity: nodeOpacity,
              borderColor: pulseIntensity > 0 || isSelected ? '#ffffff' : 'transparent',
              borderWidth:
                pulseIntensity > 0
                  ? isSelected
                    ? 3 + pulseIntensity * 1.5
                    : pulseIntensity * 3
                  : isSelected
                    ? 3
                    : 0,
              shadowBlur: pulseIntensity > 0 ? Math.round(pulseIntensity * 22) : 0,
              shadowColor: pulseIntensity > 0 ? categoryColor : 'transparent',
            },
            label: {
              show:
                isSelected ||
                (normalizedQuery.length > 0 && matchesSearch) ||
                candidateNodes.length <= 35,
              opacity: nodeOpacity,
            },
          };

          if (computedPosition) {
            styledNode.x = computedPosition.x;
            styledNode.y = computedPosition.y;
            styledNode.fixed = true;
          }

          return styledNode;
        });

        const styledLinks = visibleLinks.map((link) => {
          const sourceNode = nodeByIdentifier.get(link.source);
          const targetNode = nodeByIdentifier.get(link.target);
          const isRoomLocalEdge =
            sourceNode &&
            targetNode &&
            sourceNode.areaId !== null &&
            sourceNode.areaId === targetNode.areaId;

          const restingCrossSystemOpacity =
            applicationState.layout === 'solar-systems' ? 0.08 : 0.16;
          const restingCrossSystemWidth =
            applicationState.layout === 'solar-systems' ? 1.0 : 1.1;
          let edgeOpacity = isRoomLocalEdge ? 0.45 : restingCrossSystemOpacity;
          let edgeWidth = isRoomLocalEdge ? 1.5 : restingCrossSystemWidth;
          let edgeInLineage = true;

          if (selectedLineage) {
            edgeInLineage =
              selectedLineage.allIdentifiers.has(link.source) &&
              selectedLineage.allIdentifiers.has(link.target);
            edgeOpacity = edgeInLineage ? 0.92 : 0.06;
            edgeWidth = edgeInLineage ? 2.4 : 1;
          }

          const sourcePulseStartedAt = activePulseStartTimeByNodeId.get(link.source);
          const sourcePulseIntensity =
            typeof sourcePulseStartedAt === 'number'
              ? computePulseIntensity(effectiveTimestamp - sourcePulseStartedAt)
              : 0;
          let edgeColor = stylingTokens.edgeColor;
          let edgeShadowBlur = 0;
          let edgeShadowColor = 'transparent';

          if (sourcePulseIntensity > 0 && edgeInLineage) {
            const sourceCategoryDefinition = sourceNode
              ? categoryMap[sourceNode.category] || categoryMap[0]
              : null;
            const sourceColor = sourceCategoryDefinition
              ? sourceCategoryDefinition.color
              : stylingTokens.edgeColor;

            edgeOpacity = Math.min(1, edgeOpacity + sourcePulseIntensity * (1 - edgeOpacity));
            edgeWidth = edgeWidth + sourcePulseIntensity * 2.2;
            edgeColor = sourcePulseIntensity > 0.05 ? sourceColor : stylingTokens.edgeColor;
            edgeShadowBlur = Math.round(sourcePulseIntensity * 10);
            edgeShadowColor = sourceColor;
          }

          return {
            ...link,
            lineStyle: {
              color: edgeColor,
              opacity: edgeOpacity,
              width: edgeWidth,
              shadowBlur: edgeShadowBlur,
              shadowColor: edgeShadowColor,
              curveness: applicationState.layout === 'swimlanes' || applicationState.layout === 'layered' ? 0.08 : 0.12,
            },
          };
        });

        return {
          nodes: [...laneHeaderNodes, ...styledNodes],
          links: styledLinks,
          categories: categoryMap,
          visibleEntityCount: candidateNodes.length,
          visibleEdgeCount: visibleLinks.length,
          solarSystemGuides: solarSystemGuides,
        };
      }

      /**
       * Render the accessible HTML category legend overlay so every category pill is
       * fully clickable across its entire touch target and stays synced with Config visibility.
       */
      function renderLegend() {
        const graphData = applicationState.graphData;
        if (!graphLegendElement || !graphData || !Array.isArray(graphData.categories)) {
          return;
        }

        graphLegendElement.innerHTML = '';

        for (const category of graphData.categories) {
          const isConfigCategory = category.name === 'Config';
          const isCategoryVisible = isConfigCategory
            ? applicationState.showConfigEntities && !applicationState.hiddenCategories.has(category.name)
            : !applicationState.hiddenCategories.has(category.name);

          const legendButton = document.createElement('button');
          legendButton.type = 'button';
          legendButton.className = 'legend-item';
          legendButton.setAttribute('aria-pressed', String(isCategoryVisible));

          const swatchElement = document.createElement('span');
          swatchElement.className = 'legend-swatch shape-' + (category.symbol || 'circle');
          swatchElement.style.backgroundColor = category.color;
          swatchElement.setAttribute('aria-hidden', 'true');

          const labelElement = document.createElement('span');
          labelElement.className = 'legend-label';
          labelElement.textContent = category.name;

          legendButton.appendChild(swatchElement);
          legendButton.appendChild(labelElement);

          legendButton.addEventListener('click', function onLegendItemClick() {
            if (isConfigCategory) {
              applicationState.showConfigEntities = !applicationState.showConfigEntities;
              if (applicationState.showConfigEntities) {
                applicationState.hiddenCategories.delete(category.name);
              }
              configToggleButton.setAttribute(
                'aria-pressed',
                String(applicationState.showConfigEntities),
              );
              configToggleButton.textContent =
                'Config: ' + (applicationState.showConfigEntities ? 'Shown' : 'Hidden');
            } else if (applicationState.hiddenCategories.has(category.name)) {
              applicationState.hiddenCategories.delete(category.name);
            } else {
              applicationState.hiddenCategories.add(category.name);
            }

            renderLegend();
            renderChart();
          });

          graphLegendElement.appendChild(legendButton);
        }
      }

      function renderChart() {
        const graphData = applicationState.graphData;
        if (!graphData) {
          return;
        }

        const stylingTokens = getStylingTokens();
        const filteredGraph = getFilteredGraph(stylingTokens);

        statsBadgeElement.textContent =
          filteredGraph.visibleEntityCount +
          ' / ' +
          graphData.nodeCount +
          ' nodes · ' +
          filteredGraph.visibleEdgeCount +
          ' / ' +
          graphData.edgeCount +
          ' edges';

        if (applicationState.isolateLineage && applicationState.selectedNodeIdentifier) {
          const selectedNode = graphData.nodes.find(
            (node) => node.id === applicationState.selectedNodeIdentifier,
          );
          lineageBannerTextElement.textContent =
            'Lineage isolated: ' + (selectedNode ? selectedNode.name : applicationState.selectedNodeIdentifier);
          lineageBannerElement.classList.remove('hidden');
        } else {
          lineageBannerElement.classList.add('hidden');
        }

        const isStaticCoordinateLayout =
          applicationState.layout === 'swimlanes' ||
          applicationState.layout === 'layered' ||
          applicationState.layout === 'solar-systems';

        const seriesConfiguration = {
          name: 'Dependencies',
          type: 'graph',
          layout: isStaticCoordinateLayout ? 'none' : applicationState.layout,
          roam: true,
          roamTrigger: 'global',
          nodeScaleRatio: 0.15,
          scaleLimit: {
            min: 0.2,
            max: 12,
          },
          draggable: !isStaticCoordinateLayout,
          data: filteredGraph.nodes,
          links: filteredGraph.links,
          categories: filteredGraph.categories.map((category) => ({
            name: category.name,
            itemStyle: {color: category.color},
          })),
          edgeSymbol: ['none', 'arrow'],
          edgeSymbolSize: [4, 9],
          emphasis: {
            focus: 'adjacency',
            lineStyle: {
              width: 3,
              opacity: 1,
            },
          },
          label: {
            position: applicationState.layout === 'layered' ? 'bottom' : 'right',
            color: stylingTokens.textPrimary,
            fontSize: 11,
            formatter: '{b}',
          },
          labelLayout: {
            hideOverlap: true,
          },
          force: {
            repulsion: 240,
            gravity: 0.08,
            edgeLength: [75, 165],
            layoutAnimation: applicationState.physicsEnabled,
            friction: 0.6,
          },
          circular: {
            rotateLabel: true,
          },
        };

        chartInstance.setOption(
          {
            backgroundColor: 'transparent',
            tooltip: {
              trigger: 'item',
              backgroundColor: stylingTokens.surfaceColor,
              borderColor: stylingTokens.borderColor,
              textStyle: {
                color: stylingTokens.textPrimary,
                fontSize: 12,
              },
              formatter: function formatTooltip(parameters) {
                if (parameters.dataType === 'edge') {
                  return (
                    '<strong>Dependency Link</strong><br/>' +
                    escapeHtml(parameters.data.source) +
                    ' &rarr; ' +
                    escapeHtml(parameters.data.target)
                  );
                }

                const nodeData = parameters.data;
                if (!nodeData || nodeData.isLaneHeader) {
                  return '';
                }

                const displayTitle = nodeData.fullName || nodeData.name;
                const valueDisplay =
                  nodeData.value !== null
                    ? escapeHtml(nodeData.value) +
                      (nodeData.unitOfMeasurement ? ' ' + escapeHtml(nodeData.unitOfMeasurement) : '')
                    : '<em>null</em>';

                return [
                  '<strong>' + escapeHtml(displayTitle) + '</strong>',
                  '<span style="color:' + stylingTokens.textSecondary + '">' + escapeHtml(nodeData.id) + '</span>',
                  'Role: ' + escapeHtml(nodeData.role) + ' · Layer: ' + nodeData.depth,
                  'Area: ' + escapeHtml(nodeData.areaName),
                  'Value: ' + valueDisplay + (nodeData.isStale ? ' (stale)' : ''),
                  'Depends on: ' + nodeData.dependencyCount + ' · Updates: ' + nodeData.dependentCount,
                ].join('<br/>');
              },
            },
            series: [seriesConfiguration],
          },
          true,
        );

        activeSolarSystemGuides = filteredGraph.solarSystemGuides || null;
        syncSolarSystemGuides();
      }

      /**
       * Project a graph-series data coordinate into canvas pixel coordinates using
       * ECharts' active roam/zoom transform.
       *
       * @param dataX - Data-space X coordinate.
       * @param dataY - Data-space Y coordinate.
       * @returns Two-element [pixelX, pixelY] array, or null if unavailable.
       */
      function projectGraphPointToPixel(dataX, dataY) {
        try {
          const convertedPoint = chartInstance.convertToPixel({seriesIndex: 0}, [dataX, dataY]);
          if (
            Array.isArray(convertedPoint) &&
            convertedPoint.length >= 2 &&
            Number.isFinite(convertedPoint[0]) &&
            Number.isFinite(convertedPoint[1])
          ) {
            return convertedPoint;
          }
        } catch (_conversionError) {
          // Fallback to series coordinate system lookup below.
        }

        const chartModel =
          typeof chartInstance.getModel === 'function' ? chartInstance.getModel() : null;
        const graphSeriesModel = chartModel ? chartModel.getSeriesByIndex(0) : null;
        const coordinateSystem = graphSeriesModel ? graphSeriesModel.coordinateSystem : null;

        if (coordinateSystem && typeof coordinateSystem.dataToPoint === 'function') {
          const projectedPoint = coordinateSystem.dataToPoint([dataX, dataY]);
          if (
            Array.isArray(projectedPoint) &&
            projectedPoint.length >= 2 &&
            Number.isFinite(projectedPoint[0]) &&
            Number.isFinite(projectedPoint[1])
          ) {
            return projectedPoint;
          }
        }

        return null;
      }

      /**
       * Synchronize subtle theme-aware orbital guide rings and the outer asteroid belt
       * band in ECharts' graphic layer with the graph series' current pan/zoom state.
       */
      function syncSolarSystemGuides() {
        if (!activeSolarSystemGuides || applicationState.layout !== 'solar-systems') {
          chartInstance.setOption({graphic: []}, {replaceMerge: ['graphic']});
          return;
        }

        const isDarkTheme = applicationState.theme === 'dark';
        const orbitStrokeColor = isDarkTheme
          ? 'rgba(148, 163, 184, 0.24)'
          : 'rgba(100, 116, 139, 0.22)';
        const beltFillColor = isDarkTheme
          ? 'rgba(148, 163, 184, 0.07)'
          : 'rgba(100, 116, 139, 0.055)';
        const beltStrokeColor = isDarkTheme
          ? 'rgba(148, 163, 184, 0.18)'
          : 'rgba(100, 116, 139, 0.16)';

        const graphicElements = [];

        if (activeSolarSystemGuides.asteroidBelt) {
          const beltGuide = activeSolarSystemGuides.asteroidBelt;
          const beltCenterPixel = projectGraphPointToPixel(beltGuide.centerX, beltGuide.centerY);
          const beltInnerPixel = projectGraphPointToPixel(
            beltGuide.centerX + beltGuide.innerRadius,
            beltGuide.centerY,
          );
          const beltOuterPixel = projectGraphPointToPixel(
            beltGuide.centerX + beltGuide.outerRadius,
            beltGuide.centerY,
          );

          if (beltCenterPixel && beltInnerPixel && beltOuterPixel) {
            const innerPixelRadius = Math.hypot(
              beltInnerPixel[0] - beltCenterPixel[0],
              beltInnerPixel[1] - beltCenterPixel[1],
            );
            const outerPixelRadius = Math.hypot(
              beltOuterPixel[0] - beltCenterPixel[0],
              beltOuterPixel[1] - beltCenterPixel[1],
            );

            graphicElements.push({
              type: 'ring',
              silent: true,
              z: -12,
              shape: {
                cx: beltCenterPixel[0],
                cy: beltCenterPixel[1],
                r: outerPixelRadius,
                r0: innerPixelRadius,
              },
              style: {
                fill: beltFillColor,
                stroke: beltStrokeColor,
                lineWidth: 1,
                lineDash: [5, 5],
              },
            });
          }
        }

        for (const systemGuide of activeSolarSystemGuides.systems) {
          const systemCenterPixel = projectGraphPointToPixel(
            systemGuide.centerX,
            systemGuide.centerY,
          );
          if (!systemCenterPixel) {
            continue;
          }

          for (const orbitRadius of systemGuide.orbitRadii) {
            const orbitEdgePixel = projectGraphPointToPixel(
              systemGuide.centerX + orbitRadius,
              systemGuide.centerY,
            );
            if (!orbitEdgePixel) {
              continue;
            }

            const orbitPixelRadius = Math.hypot(
              orbitEdgePixel[0] - systemCenterPixel[0],
              orbitEdgePixel[1] - systemCenterPixel[1],
            );

            graphicElements.push({
              type: 'circle',
              silent: true,
              z: -10,
              shape: {
                cx: systemCenterPixel[0],
                cy: systemCenterPixel[1],
                r: orbitPixelRadius,
              },
              style: {
                fill: 'transparent',
                stroke: orbitStrokeColor,
                lineWidth: 1,
                lineDash: [4, 4],
              },
            });
          }
        }

        chartInstance.setOption(
          {
            animation: false,
            graphic: graphicElements,
          },
          {replaceMerge: ['graphic']},
        );
      }

      /**
       * Coalesce orbital guide synchronization onto the next animation frame while
       * the user pans or zooms the graph.
       */
      function scheduleSolarSystemGuideSync() {
        if (
          applicationState.layout !== 'solar-systems' ||
          pendingSolarGuideSyncFrame !== null
        ) {
          return;
        }

        pendingSolarGuideSyncFrame = window.requestAnimationFrame(function runSolarGuideSync() {
          pendingSolarGuideSyncFrame = null;
          syncSolarSystemGuides();
        });
      }

      function renderPulseFrame(currentTimestamp) {
        if (!applicationState.graphData) {
          return;
        }

        const filteredGraph = getFilteredGraph(getStylingTokens(), currentTimestamp);

        chartInstance.setOption(
          {
            animation: false,
            series: [
              {
                name: 'Dependencies',
                data: filteredGraph.nodes,
                links: filteredGraph.links,
              },
            ],
          },
          false,
        );
      }

      function schedulePulseAnimationLoop() {
        if (pulseAnimationFrameHandle !== null) {
          return;
        }

        function stepPulseAnimation(frameTimestamp) {
          pulseAnimationFrameHandle = null;

          if (
            lastPulseRenderTimestamp !== 0 &&
            frameTimestamp - lastPulseRenderTimestamp < PULSE_FRAME_INTERVAL_MILLISECONDS &&
            activePulseStartTimeByNodeId.size > 0
          ) {
            pulseAnimationFrameHandle = window.requestAnimationFrame(stepPulseAnimation);
            return;
          }

          lastPulseRenderTimestamp = frameTimestamp;

          for (const [nodeId, startedAt] of Array.from(activePulseStartTimeByNodeId.entries())) {
            if (frameTimestamp - startedAt >= PULSE_DURATION_MILLISECONDS) {
              activePulseStartTimeByNodeId.delete(nodeId);
            }
          }

          renderPulseFrame(frameTimestamp);

          if (activePulseStartTimeByNodeId.size > 0) {
            pulseAnimationFrameHandle = window.requestAnimationFrame(stepPulseAnimation);
          }
        }

        pulseAnimationFrameHandle = window.requestAnimationFrame(stepPulseAnimation);
      }

      function updateLiveToggleButton() {
        liveToggleButton.setAttribute('aria-pressed', String(applicationState.liveEnabled));
        liveIndicatorDotElement.className = 'live-indicator-dot ' + applicationState.liveConnectionStatus;

        if (!applicationState.liveEnabled || applicationState.liveConnectionStatus === 'paused') {
          liveToggleLabelElement.textContent = 'Live: Paused';
          return;
        }

        if (applicationState.liveConnectionStatus === 'connected') {
          liveToggleLabelElement.textContent = 'Live';
          return;
        }

        if (applicationState.liveConnectionStatus === 'reconnecting') {
          liveToggleLabelElement.textContent = 'Live: Reconnecting…';
          return;
        }

        liveToggleLabelElement.textContent = 'Live: Connecting…';
      }

      function handleEntityUpdatedEvent(entityUpdateEvent) {
        if (!applicationState.graphData || !entityUpdateEvent || !entityUpdateEvent.id) {
          return;
        }

        const targetNode = applicationState.graphData.nodes.find(
          (node) => node.id === entityUpdateEvent.id,
        );

        if (!targetNode) {
          if (pendingStructureRefreshTimer === null) {
            pendingStructureRefreshTimer = window.setTimeout(function refreshForNewNode() {
              pendingStructureRefreshTimer = null;
              void fetchDependencyGraphData();
            }, 400);
          }
          return;
        }

        targetNode.value = entityUpdateEvent.value;
        targetNode.isStale = Boolean(entityUpdateEvent.isStale);
        targetNode.lastUpdated = entityUpdateEvent.lastUpdated;
        if (typeof entityUpdateEvent.icon !== 'undefined') {
          targetNode.icon = entityUpdateEvent.icon;
        }
        if (typeof entityUpdateEvent.attributes !== 'undefined' && entityUpdateEvent.attributes !== null) {
          targetNode.attributes = entityUpdateEvent.attributes;
        }

        generatedAtElement.textContent = 'Updated ' + new Date().toLocaleTimeString();

        if (applicationState.selectedNodeIdentifier === entityUpdateEvent.id) {
          renderInspector();
        }

        activePulseStartTimeByNodeId.set(entityUpdateEvent.id, performance.now());
        schedulePulseAnimationLoop();
      }

      function disconnectLiveUpdates() {
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }

        if (pendingStructureRefreshTimer !== null) {
          window.clearTimeout(pendingStructureRefreshTimer);
          pendingStructureRefreshTimer = null;
        }

        if (applicationState.eventSource !== null) {
          applicationState.eventSource.close();
          applicationState.eventSource = null;
        }

        activePulseStartTimeByNodeId.clear();

        if (pulseAnimationFrameHandle !== null) {
          window.cancelAnimationFrame(pulseAnimationFrameHandle);
          pulseAnimationFrameHandle = null;
        }
      }

      function connectLiveUpdates() {
        if (!applicationState.liveEnabled || typeof window.EventSource !== 'function') {
          applicationState.liveConnectionStatus = 'paused';
          updateLiveToggleButton();
          return;
        }

        disconnectLiveUpdates();

        applicationState.liveConnectionStatus = hasCompletedInitialConnect
          ? 'reconnecting'
          : 'connecting';
        updateLiveToggleButton();

        const eventSource = new window.EventSource(EVENTS_ENDPOINT_URL);
        applicationState.eventSource = eventSource;

        eventSource.onopen = function onEventSourceOpen() {
          const wasReconnecting = hasCompletedInitialConnect;
          hasCompletedInitialConnect = true;
          applicationState.liveConnectionStatus = 'connected';
          updateLiveToggleButton();

          if (wasReconnecting) {
            void fetchDependencyGraphData();
          }
        };

        eventSource.addEventListener('entity_updated', function onEntityUpdatedMessage(messageEvent) {
          try {
            const parsedEvent = JSON.parse(messageEvent.data);
            handleEntityUpdatedEvent(parsedEvent);
          } catch (_error) {
            // Ignore malformed SSE event payloads
          }
        });

        eventSource.addEventListener('reload', function onReloadMessage() {
          applicationState.liveConnectionStatus = 'reconnecting';
          updateLiveToggleButton();
          disconnectLiveUpdates();
          void fetchDependencyGraphData();

          reconnectTimer = window.setTimeout(function reconnectAfterReload() {
            reconnectTimer = null;
            if (applicationState.liveEnabled) {
              connectLiveUpdates();
            }
          }, 500);
        });

        eventSource.onerror = function onEventSourceError() {
          if (applicationState.liveEnabled) {
            applicationState.liveConnectionStatus = 'reconnecting';
            updateLiveToggleButton();
          }
        };
      }

      function renderNeighborList(targetListElement, neighborIdentifiers, nodeByIdentifier) {
        targetListElement.innerHTML = '';

        if (neighborIdentifiers.length === 0) {
          const emptyItem = document.createElement('li');
          emptyItem.className = 'empty-state';
          emptyItem.textContent = 'None';
          targetListElement.appendChild(emptyItem);
          return;
        }

        for (const neighborIdentifier of neighborIdentifiers) {
          const neighborNode = nodeByIdentifier.get(neighborIdentifier);
          const listItem = document.createElement('li');
          const buttonElement = document.createElement('button');
          buttonElement.type = 'button';
          buttonElement.className = 'neighbor-button';

          const nameSpan = document.createElement('span');
          nameSpan.className = 'neighbor-name';
          nameSpan.textContent = neighborNode ? neighborNode.name : neighborIdentifier;

          const idSpan = document.createElement('span');
          idSpan.className = 'neighbor-id';
          idSpan.textContent = neighborIdentifier;

          buttonElement.appendChild(nameSpan);
          buttonElement.appendChild(idSpan);
          buttonElement.addEventListener('click', function onNeighborClick() {
            selectNode(neighborIdentifier);
          });

          listItem.appendChild(buttonElement);
          targetListElement.appendChild(listItem);
        }
      }

      function renderInspector() {
        const graphData = applicationState.graphData;
        const selectedNodeIdentifier = applicationState.selectedNodeIdentifier;

        if (!graphData || !selectedNodeIdentifier) {
          inspectorPanelElement.classList.add('hidden');
          return;
        }

        const nodeByIdentifier = new Map(graphData.nodes.map((node) => [node.id, node]));
        const selectedNode = nodeByIdentifier.get(selectedNodeIdentifier);

        if (!selectedNode) {
          inspectorPanelElement.classList.add('hidden');
          return;
        }

        const categoryDefinition = graphData.categories[selectedNode.category];
        const categoryColor = categoryDefinition ? categoryDefinition.color : '#03a9f4';

        inspectorNameElement.textContent = selectedNode.name;
        inspectorIdElement.textContent = selectedNode.id;

        isolateLineageButton.setAttribute('aria-pressed', String(applicationState.isolateLineage));
        isolateLineageButton.textContent = applicationState.isolateLineage
          ? 'Show full graph'
          : 'Isolate lineage';

        const formattedValue =
          selectedNode.value !== null
            ? selectedNode.value + (selectedNode.unitOfMeasurement ? ' ' + selectedNode.unitOfMeasurement : '')
            : 'null';

        const metadataRows = [
          {
            label: 'Role',
            html:
              '<span class="role-pill"><span class="role-dot" style="background:' +
              escapeHtml(categoryColor) +
              '"></span>' +
              escapeHtml(selectedNode.role) +
              '</span>',
          },
          {label: 'Layer', html: 'Depth ' + escapeHtml(selectedNode.depth)},
          {label: 'Area', html: escapeHtml(selectedNode.areaName)},
          {label: 'HA Domain', html: escapeHtml(selectedNode.hassDomain ?? 'sensor')},
          {label: 'Device Class', html: escapeHtml(selectedNode.deviceClass ?? '—')},
          {label: 'State Class', html: escapeHtml(selectedNode.stateClass ?? '—')},
          {label: 'Icon', html: escapeHtml(selectedNode.icon ?? '—')},
          {
            label: 'Value',
            html: escapeHtml(formattedValue) + (selectedNode.isStale ? ' <em>(stale)</em>' : ''),
          },
          {
            label: 'Last Updated',
            html: selectedNode.lastUpdated
              ? escapeHtml(new Date(selectedNode.lastUpdated).toLocaleString())
              : 'Never',
          },
        ];

        const customAttributes = selectedNode.attributes && typeof selectedNode.attributes === 'object'
          ? selectedNode.attributes
          : {};
        for (const attributeKey of Object.keys(customAttributes)) {
          const rawAttributeValue = customAttributes[attributeKey];
          const formattedAttributeValue =
            rawAttributeValue === null || typeof rawAttributeValue === 'undefined'
              ? '—'
              : typeof rawAttributeValue === 'object'
                ? JSON.stringify(rawAttributeValue)
                : String(rawAttributeValue);
          metadataRows.push({
            label: attributeKey,
            html: escapeHtml(formattedAttributeValue),
          });
        }

        inspectorMetadataElement.innerHTML = metadataRows
          .map(
            (row) =>
              '<div class="metadata-label">' +
              escapeHtml(row.label) +
              '</div><div class="metadata-value">' +
              row.html +
              '</div>',
          )
          .join('');

        const upstreamIdentifiers = graphData.links
          .filter((link) => link.target === selectedNode.id)
          .map((link) => link.source)
          .sort();
        const downstreamIdentifiers = graphData.links
          .filter((link) => link.source === selectedNode.id)
          .map((link) => link.target)
          .sort();

        renderNeighborList(upstreamListElement, upstreamIdentifiers, nodeByIdentifier);
        renderNeighborList(downstreamListElement, downstreamIdentifiers, nodeByIdentifier);

        inspectorPanelElement.classList.remove('hidden');
      }

      function selectNode(nodeIdentifier) {
        applicationState.selectedNodeIdentifier = nodeIdentifier;
        renderInspector();
        renderChart();
      }

      async function fetchDependencyGraphData() {
        hideErrorBanner();

        try {
          const response = await fetch(DATA_ENDPOINT_URL, {cache: 'no-store'});

          if (!response.ok) {
            throw new Error('Server returned HTTP ' + response.status);
          }

          const payload = await response.json();
          applicationState.graphData = payload;

          generatedAtElement.textContent =
            'Updated ' + new Date(payload.generatedAt).toLocaleTimeString();

          populateAreaOptions(payload.areas || []);
          renderLegend();
          renderInspector();
          renderChart();
        } catch (error) {
          showErrorBanner(
            'Unable to load dependency graph data: ' +
              (error instanceof Error ? error.message : String(error)),
          );
        }
      }

      chartInstance.on('click', function onChartClick(parameters) {
        if (
          parameters.dataType === 'node' &&
          parameters.data &&
          parameters.data.id &&
          !parameters.data.isLaneHeader
        ) {
          selectNode(parameters.data.id);
        }
      });

      chartInstance.on('graphroam', function onGraphRoam() {
        scheduleSolarSystemGuideSync();
      });

      chartInstance.on('restore', function onGraphRestore() {
        scheduleSolarSystemGuideSync();
      });

      inspectorCloseButton.addEventListener('click', function onCloseInspector() {
        applicationState.selectedNodeIdentifier = null;
        applicationState.isolateLineage = false;
        renderInspector();
        renderChart();
      });

      isolateLineageButton.addEventListener('click', function onToggleIsolateLineage() {
        applicationState.isolateLineage = !applicationState.isolateLineage;
        renderInspector();
        renderChart();
      });

      exitLineageButton.addEventListener('click', function onExitLineage() {
        applicationState.isolateLineage = false;
        renderInspector();
        renderChart();
      });

      searchInputElement.addEventListener('input', function onSearchInput(event) {
        applicationState.searchQuery = event.target.value;
        renderChart();
      });

      if (controlsToggleButton) {
        controlsToggleButton.addEventListener('click', function onToggleControls() {
          applicationState.controlsCollapsed = !applicationState.controlsCollapsed;
          try {
            window.localStorage.setItem(
              CONTROLS_COLLAPSED_STORAGE_KEY,
              String(applicationState.controlsCollapsed),
            );
          } catch (_storageError) {
            // Ignore storage access failures in restricted webviews.
          }
          applyControlsCollapsedState(true);
        });
      }

      areaFilterElement.addEventListener('change', function onAreaChange(event) {
        applicationState.selectedAreaIdentifier = event.target.value;
        renderChart();
      });

      layoutSelectElement.addEventListener('change', function onLayoutChange(event) {
        applicationState.layout = event.target.value;
        physicsToggleButton.disabled = applicationState.layout !== 'force';
        renderChart();
      });

      globalToggleButton.addEventListener('click', function onToggleGlobalEntities() {
        applicationState.showGlobalEntities = !applicationState.showGlobalEntities;
        globalToggleButton.setAttribute('aria-pressed', String(applicationState.showGlobalEntities));
        globalToggleButton.textContent =
          'Global: ' + (applicationState.showGlobalEntities ? 'Shown' : 'Hidden');
        renderChart();
      });

      configToggleButton.addEventListener('click', function onToggleConfigEntities() {
        applicationState.showConfigEntities = !applicationState.showConfigEntities;
        if (applicationState.showConfigEntities) {
          applicationState.hiddenCategories.delete('Config');
        }
        configToggleButton.setAttribute('aria-pressed', String(applicationState.showConfigEntities));
        configToggleButton.textContent =
          'Config: ' + (applicationState.showConfigEntities ? 'Shown' : 'Hidden');
        renderLegend();
        renderChart();
      });

      physicsToggleButton.addEventListener('click', function onTogglePhysics() {
        applicationState.physicsEnabled = !applicationState.physicsEnabled;
        physicsToggleButton.setAttribute('aria-pressed', String(applicationState.physicsEnabled));
        physicsToggleButton.textContent =
          'Physics: ' + (applicationState.physicsEnabled ? 'On' : 'Off');
        renderChart();
      });

      isolatedToggleButton.addEventListener('click', function onToggleIsolated() {
        applicationState.showIsolatedNodes = !applicationState.showIsolatedNodes;
        isolatedToggleButton.setAttribute('aria-pressed', String(applicationState.showIsolatedNodes));
        isolatedToggleButton.textContent =
          'Isolated: ' + (applicationState.showIsolatedNodes ? 'Shown' : 'Hidden');
        renderChart();
      });

      resetViewButton.addEventListener('click', function onResetView() {
        chartInstance.dispatchAction({type: 'restore'});
        scheduleSolarSystemGuideSync();
      });

      refreshDataButton.addEventListener('click', function onRefreshData() {
        void fetchDependencyGraphData();
      });

      liveToggleButton.addEventListener('click', function onToggleLiveUpdates() {
        applicationState.liveEnabled = !applicationState.liveEnabled;

        if (!applicationState.liveEnabled) {
          disconnectLiveUpdates();
          applicationState.liveConnectionStatus = 'paused';
          updateLiveToggleButton();
          renderPulseFrame(performance.now());
        } else {
          connectLiveUpdates();
          void fetchDependencyGraphData();
        }
      });

      window.addEventListener('beforeunload', disconnectLiveUpdates);

      themeToggleButton.addEventListener('click', function onToggleTheme() {
        window.hauiTheme.toggle();
      });

      /**
       * Intercept two-finger touch gestures in the capture phase before ECharts's built-in
       * RoamController._pinchHandler runs (which hardcodes a 1.1x zoom step on every frame).
       * Computes damped incremental distance ratios and midpoint panning via graphRoam.
       */
      function installTouchPinchHandler() {
        let activePinchState = null;

        function measureTouchPinch(touchList) {
          const firstTouch = touchList[0];
          const secondTouch = touchList[1];
          const containerRect = graphContainerElement.getBoundingClientRect();
          const deltaX = secondTouch.clientX - firstTouch.clientX;
          const deltaY = secondTouch.clientY - firstTouch.clientY;

          return {
            distance: Math.hypot(deltaX, deltaY),
            midpointX: (firstTouch.clientX + secondTouch.clientX) / 2 - containerRect.left,
            midpointY: (firstTouch.clientY + secondTouch.clientY) / 2 - containerRect.top,
          };
        }

        graphContainerElement.addEventListener(
          'touchstart',
          function onContainerTouchStart(event) {
            if (event.touches.length === 2) {
              activePinchState = measureTouchPinch(event.touches);
              event.preventDefault();
              event.stopPropagation();
            } else {
              activePinchState = null;
            }
          },
          {capture: true, passive: false},
        );

        graphContainerElement.addEventListener(
          'touchmove',
          function onContainerTouchMove(event) {
            if (event.touches.length !== 2) {
              return;
            }

            event.preventDefault();
            event.stopPropagation();

            const currentPinch = measureTouchPinch(event.touches);
            if (!activePinchState || activePinchState.distance <= 0) {
              activePinchState = currentPinch;
              return;
            }

            const rawRatio = currentPinch.distance / activePinchState.distance;
            const dampedZoom = Math.min(1.08, Math.max(0.92, Math.pow(rawRatio, 0.8)));

            if (Math.abs(dampedZoom - 1) > 0.002) {
              chartInstance.dispatchAction({
                type: 'graphRoam',
                seriesIndex: 0,
                zoom: dampedZoom,
                originX: currentPinch.midpointX,
                originY: currentPinch.midpointY,
              });
            }

            const panDeltaX = currentPinch.midpointX - activePinchState.midpointX;
            const panDeltaY = currentPinch.midpointY - activePinchState.midpointY;
            if (Math.abs(panDeltaX) > 0.5 || Math.abs(panDeltaY) > 0.5) {
              chartInstance.dispatchAction({
                type: 'graphRoam',
                seriesIndex: 0,
                dx: panDeltaX,
                dy: panDeltaY,
              });
            }

            activePinchState = currentPinch;
          },
          {capture: true, passive: false},
        );

        function clearActivePinch(event) {
          if (event.touches.length < 2) {
            activePinchState = null;
          }
        }

        graphContainerElement.addEventListener('touchend', clearActivePinch, {capture: true});
        graphContainerElement.addEventListener('touchcancel', clearActivePinch, {capture: true});
      }

      window.addEventListener('resize', function onWindowResize() {
        chartInstance.resize();
        scheduleSolarSystemGuideSync();
        if (pendingResizeTimer !== null) {
          window.clearTimeout(pendingResizeTimer);
        }
        pendingResizeTimer = window.setTimeout(function rerenderAfterResize() {
          pendingResizeTimer = null;
          renderChart();
        }, 150);
      });

      installTouchPinchHandler();
      void fetchDependencyGraphData();
      connectLiveUpdates();
    })();
  </script>
</body>
</html>
`;
}

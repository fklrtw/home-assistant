import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import {afterEach, describe, it} from 'node:test';
import {
  type API,
  ComputedEntity,
  Entity,
  type EntityArea,
  Registry,
  Schedule,
  Trigger,
} from '@fklrtw/has';
import pino from 'pino';
import {
  buildDependencyGraphData,
  classifyEntityRole,
  computeTopologicalDepths,
  DEPENDENCY_GRAPH_CATEGORIES,
  renderDependencyGraphHtml,
  resolveEchartsScriptPath,
} from './dependency-graph.js';

/**
 * Create a {@link Registry} instance backed by a silent logger and a minimal mock API
 * so dependency graph serialization can be tested in isolation.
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
 * Create a lightweight {@link EntityArea} stub containing only the fields read by
 * {@link buildDependencyGraphData}.
 *
 * @param areaIdentifier - Unique area identifier.
 * @param areaName - Human-readable area name.
 * @returns Minimal {@link EntityArea} metadata object.
 */
function createAreaStub(areaIdentifier: string, areaName: string): EntityArea {
  return {
    id: areaIdentifier,
    name: areaName,
  };
}

describe('resolveEchartsScriptPath', () => {
  it('resolves the local Apache ECharts bundle path in the workspace layout', () => {
    const resolvedPath = resolveEchartsScriptPath();
    assert.ok(resolvedPath.endsWith('echarts.min.js'));
    assert.equal(fs.existsSync(resolvedPath), true);
  });
});

describe('dependency graph metadata fields', () => {
  const registries: Registry[] = [];

  afterEach(() => {
    while (registries.length > 0) {
      registries.pop()?.destroy();
    }
  });

  it('includes hassDomain, stateClass, icon, and snake-cased custom attributes in graph snapshots', () => {
    const registry = createTestRegistry();
    registries.push(registry);
    const silentLogger = pino({level: 'silent'});
    const area = createAreaStub('living_room', 'Living Room');

    const entity = new Entity<boolean>(
      'haic_living_room_alert',
      'Living Room Alert',
      registry,
      silentLogger,
      {
        area,
        hassDomain: 'binary_sensor',
        stateClass: null,
        icon: 'mdi:bullhorn',
        attributes: {alertThreshold: 0.7},
      },
    );
    entity.value = true;

    const graphData = buildDependencyGraphData(registry);
    const alertNode = graphData.nodes.find((node) => node.id === 'haic_living_room_alert');

    assert.ok(alertNode);
    assert.equal(alertNode.hassDomain, 'binary_sensor');
    assert.equal(alertNode.stateClass, null);
    assert.equal(alertNode.icon, 'mdi:bullhorn');
    assert.deepEqual(alertNode.attributes, {alert_threshold: 0.7});
    assert.equal(alertNode.value, 'on');

    const renderedHtml = renderDependencyGraphHtml();
    assert.ok(renderedHtml.includes('HA Domain'));
    assert.ok(renderedHtml.includes('State Class'));
    assert.ok(renderedHtml.includes('Icon'));
  });
});

describe('buildDependencyGraphData and classifyEntityRole', () => {
  const activeRegistries: Registry[] = [];

  afterEach(() => {
    while (activeRegistries.length > 0) {
      activeRegistries.pop()!.destroy();
    }
  });

  it('classifies entities into Sensor, Computed, Trigger, Schedule, and Internal roles', () => {
    const registry = createTestRegistry();
    const silentLogger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const sensorEntity = new Entity<number>('sensor.outdoor_temperature', 'Outdoor Temperature', registry, silentLogger);
    const computedEntity = new ComputedEntity<number>(
      'haic_living_room_absolute_humidity',
      'Living Room Absolute Humidity',
      registry,
      () => 8.5,
      {},
      silentLogger,
    );
    const triggerEntity = new Trigger(
      'haic_living_room_alert',
      'Living Room Alert',
      registry,
      () => false,
      {},
      silentLogger,
    );
    const scheduleEntity = new Schedule('schedule.living_room_heating_schedule', 'Heating Schedule', registry, silentLogger);
    const internalEntity = new Entity<string>('#time', 'Time', registry, silentLogger);

    assert.equal(classifyEntityRole(sensorEntity, sensorEntity.id), 'Sensor');
    assert.equal(classifyEntityRole(computedEntity, computedEntity.id), 'Computed');
    assert.equal(classifyEntityRole(triggerEntity, triggerEntity.id), 'Trigger');
    assert.equal(classifyEntityRole(scheduleEntity, scheduleEntity.id), 'Schedule');
    assert.equal(classifyEntityRole(internalEntity, internalEntity.id), 'Internal');
    assert.equal(classifyEntityRole(undefined, '#unregistered_internal'), 'Internal');
    assert.equal(classifyEntityRole(undefined, 'sensor.unregistered'), 'Sensor');
  });

  it('builds directed edges, degree counts, area metadata, and symbol sizes accurately', () => {
    const registry = createTestRegistry();
    const silentLogger = pino({level: 'silent'});
    activeRegistries.push(registry);

    const livingRoomArea = createAreaStub('living_room', 'Living Room');

    const temperatureSensor = new Entity<number>(
      'sensor.living_room_temperature',
      'Living Room Temperature',
      registry,
      silentLogger,
      {
        area: livingRoomArea,
        deviceClass: 'temperature',
        unitOfMeasurement: '°C',
      },
    );
    temperatureSensor.value = 21.5;

    const internalClock = new Entity<string>('#time', 'Time', registry, silentLogger);
    internalClock.value = '12:00';

    const derivedComfort = new ComputedEntity<number>(
      'haic_living_room_comfort',
      'Living Room Comfort',
      registry,
      () => (temperatureSensor.value ?? 0) + (internalClock.value ? 1 : 0),
      {
        area: livingRoomArea,
        minimumLatency: 0,
      },
      silentLogger,
    );

    new Trigger(
      'haic_living_room_comfort_alert',
      'Living Room Comfort Alert',
      registry,
      () => (derivedComfort.value ?? 0) > 20,
      {
        area: livingRoomArea,
        minimumLatency: 0,
      },
      silentLogger,
    );

    registry.initializeComputedEntities();

    const graphData = buildDependencyGraphData(registry);

    assert.equal(graphData.nodeCount, 4);
    assert.equal(graphData.edgeCount, 3);
    assert.deepEqual(graphData.categories, DEPENDENCY_GRAPH_CATEGORIES);
    assert.deepEqual(graphData.areas, [
      {id: '__global__', name: 'Home / Global'},
      {id: 'living_room', name: 'Living Room'},
    ]);

    assert.deepEqual(graphData.links, [
      {source: '#time', target: 'haic_living_room_comfort'},
      {source: 'haic_living_room_comfort', target: 'haic_living_room_comfort_alert'},
      {source: 'sensor.living_room_temperature', target: 'haic_living_room_comfort'},
    ]);

    const temperatureNode = graphData.nodes.find((node) => node.id === 'sensor.living_room_temperature');
    assert.ok(temperatureNode);
    assert.equal(temperatureNode.role, 'Sensor');
    assert.equal(temperatureNode.areaId, 'living_room');
    assert.equal(temperatureNode.areaName, 'Living Room');
    assert.equal(temperatureNode.deviceClass, 'temperature');
    assert.equal(temperatureNode.unitOfMeasurement, '°C');
    assert.equal(temperatureNode.value, '21.5');
    assert.equal(temperatureNode.isStale, false);
    assert.equal(temperatureNode.dependencyCount, 0);
    assert.equal(temperatureNode.dependentCount, 1);
    assert.equal(temperatureNode.depth, 0);
    assert.equal(temperatureNode.symbolSize, 20.5);

    const comfortNode = graphData.nodes.find((node) => node.id === 'haic_living_room_comfort');
    assert.ok(comfortNode);
    assert.equal(comfortNode.role, 'Computed');
    assert.equal(comfortNode.dependencyCount, 2);
    assert.equal(comfortNode.dependentCount, 1);
    assert.equal(comfortNode.depth, 1);
    assert.equal(comfortNode.symbolSize, 25.5);

    const alertNode = graphData.nodes.find((node) => node.id === 'haic_living_room_comfort_alert');
    assert.ok(alertNode);
    assert.equal(alertNode.role, 'Trigger');
    assert.equal(alertNode.dependencyCount, 1);
    assert.equal(alertNode.dependentCount, 0);
    assert.equal(alertNode.depth, 2);

    const internalClockNode = graphData.nodes.find((node) => node.id === '#time');
    assert.ok(internalClockNode);
    assert.equal(internalClockNode.role, 'Internal');
    assert.equal(internalClockNode.areaId, null);
    assert.equal(internalClockNode.areaName, 'Home / Global');
    assert.equal(internalClockNode.depth, 0);
  });

  it('has zero side effects and does not trigger ComputedEntity recomputation or dependency recording', () => {
    const registry = createTestRegistry();
    const silentLogger = pino({level: 'silent'});
    activeRegistries.push(registry);

    let computationInvocationCount = 0;

    const rawSensor = new Entity<number>('sensor.raw_counter', 'Raw Counter', registry, silentLogger);
    rawSensor.value = 10;

    new ComputedEntity<number>(
      'haic_computed_counter',
      'Computed Counter',
      registry,
      () => {
        computationInvocationCount += 1;
        return (rawSensor.value ?? 0) * 2;
      },
      {minimumLatency: 0},
      silentLogger,
    );

    assert.equal(computationInvocationCount, 0);

    const graphData = buildDependencyGraphData(registry);

    assert.equal(computationInvocationCount, 0);
    assert.equal(registry.isRecordingDependencies(), false);
    assert.equal(registry.getDependencyMap().size, 0);
    assert.equal(graphData.nodeCount, 2);
  });

  it('defensively includes unregistered entity identifiers referenced in the dependency map', () => {
    const registry = createTestRegistry();
    activeRegistries.push(registry);

    registry.startRecordingDependencies('haic_virtual_target');
    registry.recordDependency('sensor.unregistered_source');
    registry.stopRecordingDependencies('haic_virtual_target');

    const graphData = buildDependencyGraphData(registry);

    assert.equal(graphData.nodeCount, 2);
    assert.equal(graphData.edgeCount, 1);
    assert.deepEqual(graphData.links, [
      {source: 'sensor.unregistered_source', target: 'haic_virtual_target'},
    ]);

    const sourceNode = graphData.nodes.find((node) => node.id === 'sensor.unregistered_source');
    assert.ok(sourceNode);
    assert.equal(sourceNode.name, 'sensor.unregistered_source');
    assert.equal(sourceNode.value, null);
    assert.equal(sourceNode.lastUpdated, null);
  });
});

describe('computeTopologicalDepths', () => {
  it('assigns longest-path depths across linear chains, diamond DAGs, and isolated nodes', () => {
    const entityIdentifiers = [
      'sensor.isolated',
      'sensor.root',
      'computed.short_branch',
      'computed.long_step_one',
      'computed.long_step_two',
      'trigger.final_join',
    ];
    const links = [
      {source: 'sensor.root', target: 'computed.short_branch'},
      {source: 'sensor.root', target: 'computed.long_step_one'},
      {source: 'computed.long_step_one', target: 'computed.long_step_two'},
      {source: 'computed.short_branch', target: 'trigger.final_join'},
      {source: 'computed.long_step_two', target: 'trigger.final_join'},
    ];

    const depthsByIdentifier = computeTopologicalDepths(entityIdentifiers, links);

    assert.equal(depthsByIdentifier.get('sensor.isolated'), 0);
    assert.equal(depthsByIdentifier.get('sensor.root'), 0);
    assert.equal(depthsByIdentifier.get('computed.short_branch'), 1);
    assert.equal(depthsByIdentifier.get('computed.long_step_one'), 1);
    assert.equal(depthsByIdentifier.get('computed.long_step_two'), 2);
    assert.equal(depthsByIdentifier.get('trigger.final_join'), 3);
  });
});

describe('renderDependencyGraphHtml', () => {
  it('renders an HTML page referencing the local ECharts bundle, data endpoint, and UI controls', () => {
    const htmlDocument = renderDependencyGraphHtml();

    assert.match(htmlDocument, /^<!DOCTYPE html>/i);
    assert.ok(htmlDocument.includes('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />'));
    assert.ok(htmlDocument.includes('/registry/dependency-graph/echarts.min.js'));
    assert.ok(htmlDocument.includes('/registry/dependency-graph/data'));
    assert.ok(htmlDocument.includes('/registry/dependency-graph/events'));
    assert.ok(htmlDocument.includes('id="search-input"'));
    assert.ok(htmlDocument.includes('id="area-filter"'));
    assert.ok(htmlDocument.includes('id="layout-select"'));
    assert.ok(htmlDocument.includes('value="swimlanes"'));
    assert.ok(htmlDocument.includes('value="layered"'));
    assert.ok(htmlDocument.includes('id="global-toggle"'));
    assert.ok(htmlDocument.includes('id="config-toggle"'));
    assert.ok(htmlDocument.includes('id="physics-toggle"'));
    assert.ok(htmlDocument.includes('id="isolated-toggle"'));
    assert.ok(htmlDocument.includes('id="live-toggle"'));
    assert.ok(htmlDocument.includes('id="inspector-panel"'));
    assert.ok(htmlDocument.includes('id="isolate-lineage-button"'));
    assert.ok(htmlDocument.includes('nodeScaleRatio: 0.15'));
    assert.ok(htmlDocument.includes("roamTrigger: 'global'"));
    assert.ok(htmlDocument.includes('touch-action: none'));
    assert.ok(htmlDocument.includes('installTouchPinchHandler'));
    assert.ok(htmlDocument.includes("type: 'graphRoam'"));
    assert.ok(htmlDocument.includes('id="graph-legend"'));
    assert.ok(htmlDocument.includes('class="graph-legend"'));
    assert.ok(htmlDocument.includes('legend-item'));
    assert.ok(htmlDocument.includes('scaleLimit'));

    const ingressHtmlDocument = renderDependencyGraphHtml('/api/hassio_ingress/demo');
    assert.ok(
      ingressHtmlDocument.includes(
        '<link rel="icon" type="image/svg+xml" href="/api/hassio_ingress/demo/favicon.svg" />',
      ),
    );
    assert.ok(ingressHtmlDocument.includes('/api/hassio_ingress/demo/registry/dependency-graph/echarts.min.js'));
    assert.ok(ingressHtmlDocument.includes('/api/hassio_ingress/demo/registry/dependency-graph/data'));
    assert.ok(ingressHtmlDocument.includes('/api/hassio_ingress/demo/registry/dependency-graph/events'));
  });

  it('renders a collapsible controls toolbar that defaults to collapsed on narrow viewports', () => {
    const htmlDocument = renderDependencyGraphHtml();

    assert.ok(htmlDocument.includes('id="controls-toggle"'));
    assert.ok(htmlDocument.includes('aria-controls="toolbar-controls"'));
    assert.ok(htmlDocument.includes('id="toolbar-controls" class="toolbar-controls"'));
    assert.ok(htmlDocument.includes('.toolbar-controls.collapsed'));
    assert.ok(htmlDocument.includes('function applyControlsCollapsedState('));

    const startIndex = htmlDocument.indexOf('function loadInitialControlsCollapsedState(');
    const endIndex = htmlDocument.indexOf('const applicationState = {');
    assert.ok(startIndex !== -1 && endIndex !== -1 && endIndex > startIndex);

    const extractedSource = htmlDocument.slice(startIndex, endIndex);
    const createLoader = new Function(
      'window',
      'CONTROLS_COLLAPSED_STORAGE_KEY',
      `${extractedSource}\nreturn loadInitialControlsCollapsedState;`,
    ) as (mockWindow: unknown, storageKey: string) => () => boolean;

    const storageKey = 'haui.dependencyGraph.controlsCollapsed';
    assert.ok(htmlDocument.includes(`"${storageKey}"`));
    const customHtmlDocument = renderDependencyGraphHtml('', {storageKeyPrefix: 'haic'});
    assert.ok(customHtmlDocument.includes('"haic.dependencyGraph.controlsCollapsed"'));
    assert.ok(customHtmlDocument.includes('"haic-theme"'));

    const narrowScreenLoader = createLoader(
      {
        localStorage: {getItem: () => null},
        matchMedia: (query: string) => ({matches: query.includes('768px')}),
      },
      storageKey,
    );
    assert.equal(narrowScreenLoader(), true);

    const wideScreenLoader = createLoader(
      {
        localStorage: {getItem: () => null},
        matchMedia: () => ({matches: false}),
      },
      storageKey,
    );
    assert.equal(wideScreenLoader(), false);

    const persistedExpandedLoader = createLoader(
      {
        localStorage: {getItem: () => 'false'},
        matchMedia: () => ({matches: true}),
      },
      storageKey,
    );
    assert.equal(persistedExpandedLoader(), false);
  });
});

interface SolarSystemLayoutResult {
  positionByIdentifier: Map<string, {x: number; y: number}>;
  sunHubNodes: Array<{
    id: string;
    name: string;
    x: number;
    y: number;
    isLaneHeader: boolean;
  }>;
  solarSystemGuides: {
    systems: Array<{
      areaKey: string;
      centerX: number;
      centerY: number;
      orbitRadii: number[];
      outerRadius: number;
    }>;
    asteroidBelt: {
      centerX: number;
      centerY: number;
      innerRadius: number;
      outerRadius: number;
    } | null;
  };
}

/**
 * Extract and compile the inline browser `computeSolarSystemLayout` function from
 * {@link renderDependencyGraphHtml} so unit tests exercise the exact client-side implementation.
 */
function extractComputeSolarSystemLayout(): (
  visibleNodes: Array<{
    id: string;
    name: string;
    role: string;
    areaId: string | null;
    areaName: string;
  }>,
  visibleLinks: Array<{source: string; target: string}>,
  stylingTokens: {
    textPrimary: string;
    elevatedColor: string;
    borderColor: string;
    isDarkTheme: boolean;
  },
) => SolarSystemLayoutResult {
  const html = renderDependencyGraphHtml();
  const startIndex = html.indexOf('function computeDeterministicUnitHash(');
  const endIndex = html.indexOf('function computeCoordinateFitScale(');
  assert.ok(startIndex !== -1 && endIndex !== -1 && endIndex > startIndex);

  const extractedSource = html.slice(startIndex, endIndex);
  const factory = new Function(`${extractedSource}\nreturn computeSolarSystemLayout;`) as () => (
    visibleNodes: Array<{
      id: string;
      name: string;
      role: string;
      areaId: string | null;
      areaName: string;
    }>,
    visibleLinks: Array<{source: string; target: string}>,
    stylingTokens: {
      textPrimary: string;
      elevatedColor: string;
      borderColor: string;
      isDarkTheme: boolean;
    },
  ) => SolarSystemLayoutResult;

  return factory();
}

describe('Solar Systems layout', () => {
  const defaultStylingTokens = {
    textPrimary: '#212121',
    elevatedColor: '#f5f5f5',
    borderColor: '#e0e0e0',
    isDarkTheme: false,
  };

  it('includes solar-systems option while keeping swimlanes selected by default', () => {
    const html = renderDependencyGraphHtml();

    assert.ok(html.includes('<option value="swimlanes" selected>Layout: Area Swimlanes</option>'));
    assert.ok(html.includes('<option value="solar-systems">Layout: Solar Systems</option>'));
    assert.ok(html.includes('function computeSolarSystemLayout('));
    assert.ok(html.includes('function syncSolarSystemGuides('));
  });

  it('places area nodes on inward orbits with sensors outermost and triggers innermost', () => {
    const computeSolarSystemLayout = extractComputeSolarSystemLayout();

    const nodes = [
      {
        id: 'sensor.kitchen_temp',
        name: 'Kitchen Temperature',
        role: 'Sensor',
        areaId: 'kitchen',
        areaName: 'Kitchen',
      },
      {
        id: 'haic_kitchen_abs_humidity',
        name: 'Kitchen Absolute Humidity',
        role: 'Computed',
        areaId: 'kitchen',
        areaName: 'Kitchen',
      },
      {
        id: 'haic_kitchen_alert',
        name: 'Kitchen Alert',
        role: 'Trigger',
        areaId: 'kitchen',
        areaName: 'Kitchen',
      },
    ];
    const links = [
      {source: 'sensor.kitchen_temp', target: 'haic_kitchen_abs_humidity'},
      {source: 'haic_kitchen_abs_humidity', target: 'haic_kitchen_alert'},
    ];

    const result = computeSolarSystemLayout(nodes, links, defaultStylingTokens);

    assert.equal(result.solarSystemGuides.systems.length, 1);
    assert.equal(result.solarSystemGuides.asteroidBelt, null);

    const kitchenSystem = result.solarSystemGuides.systems[0]!;
    assert.equal(kitchenSystem.centerX, 0);
    assert.equal(kitchenSystem.centerY, 0);

    const sensorPosition = result.positionByIdentifier.get('sensor.kitchen_temp')!;
    const computedPosition = result.positionByIdentifier.get('haic_kitchen_abs_humidity')!;
    const triggerPosition = result.positionByIdentifier.get('haic_kitchen_alert')!;

    const sensorRadius = Math.hypot(sensorPosition.x, sensorPosition.y);
    const computedRadius = Math.hypot(computedPosition.x, computedPosition.y);
    const triggerRadius = Math.hypot(triggerPosition.x, triggerPosition.y);

    assert.ok(triggerRadius < computedRadius, 'trigger should orbit closer to the Sun than computed');
    assert.ok(computedRadius < sensorRadius, 'computed should orbit closer to the Sun than sensor');
    assert.equal(result.sunHubNodes.length, 1);
    assert.equal(result.sunHubNodes[0]!.isLaneHeader, true);
  });

  it('packs multiple area solar systems without overlap and places globals in an outer asteroid belt', () => {
    const computeSolarSystemLayout = extractComputeSolarSystemLayout();

    for (const areaCount of [1, 4, 8]) {
      const nodes: Array<{
        id: string;
        name: string;
        role: string;
        areaId: string | null;
        areaName: string;
      }> = [];
      const links: Array<{source: string; target: string}> = [];

      for (let areaIndex = 0; areaIndex < areaCount; areaIndex += 1) {
        const areaId = `room_${areaIndex}`;
        const areaName = `Room ${areaIndex}`;
        const sensorId = `sensor.${areaId}_temp`;
        const computedId = `haic_${areaId}_metric`;

        nodes.push(
          {
            id: sensorId,
            name: `${areaName} Temp`,
            role: 'Sensor',
            areaId,
            areaName,
          },
          {
            id: computedId,
            name: `${areaName} Metric`,
            role: 'Computed',
            areaId,
            areaName,
          },
        );
        links.push({source: sensorId, target: computedId});
      }

      const globalEntities = [
        {id: 'sensor.outdoor_temp', name: 'Outdoor Temp', role: 'Sensor'},
        {id: '#time', name: 'Current Time', role: 'Internal'},
        {id: '#config_mode', name: 'Config Mode', role: 'Config'},
        {id: 'schedule.quiet_hours', name: 'Quiet Hours', role: 'Schedule'},
      ];

      for (const globalEntity of globalEntities) {
        nodes.push({
          ...globalEntity,
          areaId: null,
          areaName: 'Home / Global',
        });
        links.push({source: globalEntity.id, target: 'haic_room_0_metric'});
      }

      const firstRun = computeSolarSystemLayout(nodes, links, defaultStylingTokens);
      const secondRun = computeSolarSystemLayout(nodes, links, defaultStylingTokens);

      // Verify determinism across repeated layout calls.
      for (const node of nodes) {
        assert.deepEqual(
          firstRun.positionByIdentifier.get(node.id),
          secondRun.positionByIdentifier.get(node.id),
        );
      }

      // Verify no two area solar systems overlap.
      const systems = firstRun.solarSystemGuides.systems;
      assert.equal(systems.length, areaCount);

      for (let firstIndex = 0; firstIndex < systems.length; firstIndex += 1) {
        for (let secondIndex = firstIndex + 1; secondIndex < systems.length; secondIndex += 1) {
          const firstSystem = systems[firstIndex]!;
          const secondSystem = systems[secondIndex]!;
          const centerDistance = Math.hypot(
            firstSystem.centerX - secondSystem.centerX,
            firstSystem.centerY - secondSystem.centerY,
          );
          assert.ok(
            centerDistance >= firstSystem.outerRadius + secondSystem.outerRadius - 0.01,
            `systems ${firstSystem.areaKey} and ${secondSystem.areaKey} must not overlap`,
          );
        }
      }

      // Verify asteroid belt lies strictly outside every area solar system.
      const belt = firstRun.solarSystemGuides.asteroidBelt;
      assert.ok(belt !== null);

      let farthestSystemBoundary = 0;
      for (const system of systems) {
        const boundary = Math.hypot(system.centerX, system.centerY) + system.outerRadius;
        if (boundary > farthestSystemBoundary) {
          farthestSystemBoundary = boundary;
        }
      }

      assert.ok(belt.innerRadius > farthestSystemBoundary);

      for (const globalEntity of globalEntities) {
        const asteroidPosition = firstRun.positionByIdentifier.get(globalEntity.id)!;
        const asteroidRadius = Math.hypot(asteroidPosition.x, asteroidPosition.y);
        assert.ok(
          asteroidRadius >= belt.innerRadius - 0.01 && asteroidRadius <= belt.outerRadius + 0.01,
          `global node ${globalEntity.id} must lie inside the asteroid belt`,
        );
      }
    }
  });

  it('renders a clean asteroid belt when only global nodes are visible', () => {
    const computeSolarSystemLayout = extractComputeSolarSystemLayout();

    const globalOnlyNodes = [
      {
        id: 'sensor.outdoor_temp',
        name: 'Outdoor Temp',
        role: 'Sensor',
        areaId: null,
        areaName: 'Home / Global',
      },
      {
        id: '#time',
        name: 'Current Time',
        role: 'Internal',
        areaId: null,
        areaName: 'Home / Global',
      },
    ];

    const result = computeSolarSystemLayout(globalOnlyNodes, [], defaultStylingTokens);

    assert.equal(result.solarSystemGuides.systems.length, 0);
    assert.equal(result.sunHubNodes.length, 0);
    assert.ok(result.solarSystemGuides.asteroidBelt !== null);
    assert.equal(result.positionByIdentifier.size, 2);
  });
});

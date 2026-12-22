import type {Area} from './area.js';
import type {AreaDiscovery, HomeDiscovery} from './discovery.js';
import type {Home} from './home.js';

/**
 * Composable, isolated domain module mounted onto a {@link Home} via {@link Home.use}.
 *
 * Features share the host `Home`'s single WebSocket connection, startup discovery snapshot,
 * and reactive {@link Registry}, while remaining isolated from one another (cross-feature
 * interaction flows exclusively through `Registry` signals).
 *
 * @typeParam HOME_SLICE - Value returned by {@link setupHome} and exposed via `handle.home`.
 * @typeParam AREA_SLICE - Value returned by {@link setupArea} and exposed via `handle.area(id)`.
 */
export interface HomeFeature<HOME_SLICE, AREA_SLICE> {
  /**
   * Register home-level entities, configs, and derived signals.
   * Executed automatically inside `runInEntityContext({registry, logger})`.
   */
  setupHome(home: Home, discovery: HomeDiscovery): HOME_SLICE;

  /**
   * Register area-level entities, configs, and derived signals for each included {@link Area}.
   * Executed automatically inside `runInEntityContext({registry, logger, area})`.
   */
  setupArea(area: Area, homeSlice: HOME_SLICE, discovery: AreaDiscovery): AREA_SLICE;

  /**
   * Optional asynchronous hook executed after all home and area root entities are hydrated
   * from initial Home Assistant states, before computed entities are initialized.
   */
  afterHydrate?(
    home: Home,
    homeSlice: HOME_SLICE,
    areaSlices: ReadonlyMap<string, AREA_SLICE>,
  ): Promise<void> | void;

  /**
   * Optional teardown hook executed by {@link Home.destroy} before `registry.destroy()`.
   */
  destroy?(
    home: Home,
    homeSlice: HOME_SLICE,
    areaSlices: ReadonlyMap<string, AREA_SLICE>,
  ): void;
}

/**
 * Typed handle returned by {@link Home.use} giving the host application access to
 * a feature's initialized home-level and per-area slices.
 *
 * @typeParam HOME_SLICE - Value returned by `feature.setupHome`.
 * @typeParam AREA_SLICE - Value returned by `feature.setupArea`.
 */
export interface HomeFeatureHandle<HOME_SLICE, AREA_SLICE> {
  /**
   * Feature's home-level slice. Throws if accessed before {@link Home.init} executes `setupHome`.
   */
  readonly home: HOME_SLICE;

  /**
   * Read-only map of area ID to feature area slice populated during {@link Home.init}.
   */
  readonly areas: ReadonlyMap<string, AREA_SLICE>;

  /**
   * Convenience lookup returning the area slice for `areaId`, or `undefined`.
   */
  area(areaId: string): AREA_SLICE | undefined;
}

/**
 * Identity helper providing full TypeScript inference when defining a {@link HomeFeature}.
 *
 * @param definition - Feature lifecycle implementation.
 * @returns The same {@link HomeFeature} definition with inferred slice types.
 */
export function defineHomeFeature<HOME_SLICE, AREA_SLICE>(
  definition: HomeFeature<HOME_SLICE, AREA_SLICE>,
): HomeFeature<HOME_SLICE, AREA_SLICE> {
  return definition;
}

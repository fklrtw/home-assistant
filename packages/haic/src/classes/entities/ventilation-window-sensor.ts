import {
  createFacade,
  currentEntityContext,
  type HassState,
  type Registry,
  type SensorPresetOptions,
  type Signal,
  WindowSensor,
} from '@fklrtw/has';
import type {Logger} from 'pino';
import type {IndoorClimateArea} from '../../features/indoor-climate.js';
import {VentilationEvent} from '../ventilation/ventilation-event.js';

/**
 * HAIC-specific window sensor extending the generic {@link WindowSensor} with
 * open/close {@link VentilationEvent} recording on Home Assistant `state_changed` events.
 */
export class VentilationWindowSensor extends WindowSensor {
  #ventilationEvents: VentilationEvent[] = [];

  /**
   * Owning HAIC {@link Area} receiving recorded ventilation events.
   */
  readonly ventilationArea: IndoorClimateArea;

  /**
   * Create a {@link VentilationWindowSensor}.
   *
   * @param id - Home Assistant window binary sensor entity ID.
   * @param friendlyName - Human-readable friendly name.
   * @param registry - Registry managing dependency tracking.
   * @param parentLogger - Parent Pino logger instance.
   * @param area - Owning HAIC {@link Area}.
   */
  constructor(
    id: string,
    friendlyName: string,
    registry: Registry,
    parentLogger: Logger,
    area: IndoorClimateArea,
  ) {
    super(id, friendlyName, registry, parentLogger, area);
    this.ventilationArea = area;
  }

  /**
   * Record a Home Assistant state transition as a {@link VentilationEvent}
   * on this sensor and its owning {@link Area}.
   *
   * @param state - Home Assistant state snapshot representing the transition.
   */
  addVentilationEvent(state: HassState): void {
    const ventilationEvent = new VentilationEvent(this, state);

    this.#ventilationEvents.push(ventilationEvent);
    this.ventilationArea.addVentilationEvent(ventilationEvent);
  }

  /**
   * Invoked by {@link Registry} after applying a `state_changed` event.
   *
   * @param newState - Newly received Home Assistant state object.
   */
  override onStateChange(newState: HassState): void {
    this.addVentilationEvent(newState);
  }
}

/**
 * Typed signal facade wrapping a HAIC {@link VentilationWindowSensor}.
 */
export type VentilationWindowSignal = Signal<boolean, VentilationWindowSensor> & {
  /**
   * Record a Home Assistant state transition as a ventilation event on this window and its area.
   */
  addVentilationEvent(state: HassState): void;
};

/**
 * Create a typed {@link VentilationWindowSignal} facade wrapping a
 * {@link VentilationWindowSensor} in the active {@link EntityContext}.
 *
 * @param entityId - Home Assistant window binary sensor entity ID.
 * @param area - Owning HAIC {@link Area}.
 * @param options - Friendly name options.
 * @returns Frozen {@link VentilationWindowSignal} facade.
 */
export function ventilationWindowSensor(
  entityId: string,
  area: IndoorClimateArea,
  options: SensorPresetOptions,
): VentilationWindowSignal {
  const {registry, logger} = currentEntityContext();
  const entity = new VentilationWindowSensor(entityId, options.friendlyName, registry, logger, area);

  return createFacade(entity, {
    addVentilationEvent(state: HassState): void {
      entity.addVentilationEvent(state);
    },
  });
}

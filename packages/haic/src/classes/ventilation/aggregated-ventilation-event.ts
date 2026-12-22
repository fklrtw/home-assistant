import {DateTime} from 'luxon';
import type {IndoorClimateArea} from '../../features/indoor-climate.js';
import {VentilationEvent} from './ventilation-event.js';

export class AggregatedVentilationEvent {
  #state: boolean;

  constructor(
    public area: IndoorClimateArea,
    public ventilationEvents: VentilationEvent[],
    public timestamp: DateTime,
    state?: boolean,
  ) {
    if (typeof state === 'boolean') {
      this.#state = state;
    } else {
      this.#state = ventilationEvents.some((ventilationEvent) => ventilationEvent.value);
    }
  }

  get value() {
    return this.#state;
  }
}
import {DateTime} from 'luxon';
import type {Entity, HassState} from '@fklrtw/has';
import {booleanCoercion} from '@fklrtw/has';

export class VentilationEvent {
  timestamp: DateTime;

  constructor(
    public sensor: Entity<boolean>,
    public state: HassState,
  ) {
    this.timestamp = typeof state.last_changed === 'string' ? DateTime.fromISO(state.last_changed) : DateTime.now();
  }

  get value() {
    return booleanCoercion(this.state.state);
  }
}
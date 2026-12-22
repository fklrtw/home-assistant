import {readFile} from 'node:fs/promises';
import type {HassState} from '@fklrtw/has';

const buffer = await readFile('./data/states.json');
const states = JSON.parse(buffer.toString()) as HassState[];

const deviceClasses = new Set<null | string | undefined>();
const domains = new Set<string>();
const stateStates = new Set<null | string | undefined>();
const stateClasses = new Set<null | string | undefined>();
const typesOfStates = new Set<string>();
const unitsOfMeasurement = new Set<null | string | undefined>();

for (const state of states) {
  deviceClasses.add(state.attributes.device_class);
  domains.add(state.entity_id.split('.')[0]!);
  stateStates.add(state.state);
  stateClasses.add(state.attributes.state_class);
  typesOfStates.add(typeof state.state);
  unitsOfMeasurement.add(state.attributes.unit_of_measurement);
}

console.info('deviceClasses', [...deviceClasses].sort());
console.info('stateClasses', [...deviceClasses].sort());
console.info('stateStates', [...stateStates].sort());
console.info('typesOfStates', [...typesOfStates].sort());
console.info('unitsOfMeasurement', [...unitsOfMeasurement].sort());
console.info('domains', [...domains].sort());

export {};
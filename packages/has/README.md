# @fklrtw/has

Headless signalized Home Assistant reactive entity graph engine for TypeScript / Node.js (`>=22`, ESM).

Part of the [`fklrtw/home-assistant`](https://github.com/fklrtw/home-assistant) monorepo.

## Installation

```bash
npm install @fklrtw/has
```

## Quick Start

```ts
import pino from 'pino';
import {
  API,
  computed,
  haEntity,
  Registry,
  runInEntityContext,
  trigger,
} from '@fklrtw/has';

const logger = pino();
const api = new API(process.env.HASS_URL!, process.env.HASS_TOKEN!, {}, logger);
const registry = new Registry(api, logger, {virtualEntityPrefix: 'app_'});

runInEntityContext({registry, logger}, () => {
  const temperature = haEntity<number>('sensor.living_room_temperature', {
    friendlyName: 'Living Room Temperature',
  });

  const isWarm = computed(
    () => (temperature() ?? 0) > 23,
    {id: 'living_room_warm', friendlyName: 'Living Room Warm'},
  );

  trigger({
    id: 'living_room_warm_alert',
    friendlyName: 'Living Room Warm Alert',
    when: () => Boolean(isWarm()),
    then: () => {
      logger.info('Living room exceeded 23°C.');
    },
  });
});
```

## Key Exports

- **Core engine:** `API`, `Registry`, `Home`, `Area`, `ConfigStore`, `HomeManager`, `defineHomeFeature`, `stitchHassSnapshot`, `EntityIndex`
- **Signals & ambient context:** `runInEntityContext`, `currentEntityContext`, `haEntity`, `configSignal`, `computed`, `effect`, `trigger`, `untracked`, `entityOf`, `isSignal`
- **Home Assistant presets:** `temperatureSensor`, `relativeHumiditySensor`, `carbonDioxideSensor`, `airQualityIndexSensor`, `nextAlarmSensor`, `windowSensor`, `weatherSensor`, `thermostat`, `light`, `schedule`, `timeSensor`
- **Coercions & utilities:** `booleanCoercion`, `dateTimeCoercion`, `numberCoercion`, `clamp`, `normalize`, `round`, `snakify`, `createSafeReplacer`, `sendVoiceAnnouncement`

## License

MIT © 2026 fklrtw

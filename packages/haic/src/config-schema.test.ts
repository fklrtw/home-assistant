import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {describe, it} from 'node:test';
import {resolve} from 'node:path';
import type {AppConfig} from './config.js';
import {CONFIG_FIELD_METADATA, diffAppConfig, validateAppConfig} from './config-schema.js';

/**
 * Create a baseline valid {@link AppConfig} fixture for unit tests.
 *
 * @returns Valid configuration object matching `config.yaml` schema constraints.
 */
function createValidConfigFixture(): AppConfig {
  return {
    outdoor_temperature_sensor: 'sensor.outdoor_temperature',
    outdoor_relative_humidity_sensor: 'sensor.outdoor_humidity',
    weather_sensor: 'weather.home',
    outdoor_air_quality_index_sensor: 'sensor.outdoor_aqi',
    next_alarm_sensor: null,
    indoor_target_temperature: 20,
    thermal_resistance: 0.13,
    thermal_transmittance: 1.8,
    carbon_dioxide_problem_threshold: 750,
    carbon_dioxide_critical_threshold: 1800,
    relative_humidity_problem_threshold: 60,
    relative_humidity_critical_threshold: 75,
    minimum_ventilation_duration: 5,
    ventilation_recency_inhibition_hours: 6,
    ventilation_enforcement_hours: 24,
    exclude_rooms: ['hallway', 'balcony'],
    rooms_unaffected_by_bad_weather: ['bathroom'],
    room_overrides: [
      {
        id: 'living_room',
        thermal_transmittance: 2.5,
        indoor_target_temperature: 21,
      },
    ],
    notification_script: null,
    notification_schedule: null,
    notification_cooldown: 15,
    announcement_triggers: [
      {
        id: 'ventilation_necessity_alert',
        operator: 'equal_or_greater_than',
        threshold: 0.75,
        debounce_seconds: 300,
        message: 'Bitte unbedingt lüften',
      },
      {
        id: 'close_window_warning',
        operator: 'equal_or_lower_than',
        threshold: -0.5,
        debounce_seconds: 30,
        message: 'Bitte Fenster schließen!',
      },
    ],
    api_minimum_queue_delay: 500,
  };
}

/**
 * Extract top-level keys under a given YAML section (for example `options:` or `schema:`)
 * from `config.yaml` without adding a runtime YAML parser dependency.
 *
 * @param yamlContent - Raw text content of `config.yaml`.
 * @param sectionName - Top-level YAML section name.
 * @returns Sorted array of two-space-indented key names under the section.
 */
function extractTopLevelYamlSectionKeys(yamlContent: string, sectionName: string): string[] {
  const lines = yamlContent.split(/\r?\n/);
  const extractedKeys: string[] = [];
  let insideTargetSection = false;

  for (const line of lines) {
    if (line.trim() === `${sectionName}:`) {
      insideTargetSection = true;
      continue;
    }

    if (insideTargetSection) {
      // A non-indented non-comment line ends the current top-level YAML block.
      if (/^[a-zA-Z0-9_-]+:/.test(line)) {
        break;
      }

      const keyMatch = /^  ([a-zA-Z0-9_]+):/.exec(line);
      if (keyMatch) {
        extractedKeys.push(keyMatch[1]!);
      }
    }
  }

  return extractedKeys.sort();
}

describe('CONFIG_FIELD_METADATA', () => {
  it('stays strictly synchronized with options and schema keys in config.yaml', async () => {
    const configYamlPath = resolve(import.meta.dirname, '..', 'config.yaml');
    const configYamlContent = await readFile(configYamlPath, 'utf8');

    const optionKeys = extractTopLevelYamlSectionKeys(configYamlContent, 'options');
    const schemaKeys = extractTopLevelYamlSectionKeys(configYamlContent, 'schema');
    const metadataKeys = Object.keys(CONFIG_FIELD_METADATA).sort();

    assert.deepEqual(metadataKeys, optionKeys);
    assert.deepEqual(metadataKeys, schemaKeys);
  });
});

describe('validateAppConfig', () => {
  it('accepts a valid configuration and normalizes empty optional sensors to null', () => {
    const candidateConfig = {
      ...createValidConfigFixture(),
      weather_sensor: '   ',
      outdoor_air_quality_index_sensor: '',
      room_overrides: [
        {id: 'empty_override'},
        {id: 'bedroom', indoor_target_temperature: 18},
      ],
    };

    const result = validateAppConfig(candidateConfig);

    assert.equal(result.valid, true);
    if (result.valid) {
      assert.equal(result.config.weather_sensor, null);
      assert.equal(result.config.outdoor_air_quality_index_sensor, null);
      assert.deepEqual(result.config.room_overrides, [
        {id: 'bedroom', indoor_target_temperature: 18},
      ]);
    }
  });

  it('rejects out-of-range numbers, non-integers, invalid sensor prefixes, and unknown keys', () => {
    const invalidCandidate = {
      ...createValidConfigFixture(),
      outdoor_temperature_sensor: 'binary_sensor.wrong_domain',
      weather_sensor: 'sensor.not_a_weather_entity',
      indoor_target_temperature: 20.5,
      thermal_resistance: 1.5,
      carbon_dioxide_problem_threshold: 450,
      unexpected_extra_key: true,
    };

    const result = validateAppConfig(invalidCandidate);

    assert.equal(result.valid, false);
    if (!result.valid) {
      assert.ok(result.errors.outdoor_temperature_sensor);
      assert.ok(result.errors.weather_sensor);
      assert.ok(result.errors.indoor_target_temperature);
      assert.ok(result.errors.thermal_resistance);
      assert.ok(result.errors.carbon_dioxide_problem_threshold);
      assert.ok(result.errors.unexpected_extra_key);
    }
  });

  it('rejects duplicate or invalid room_overrides entries', () => {
    const invalidCandidate = {
      ...createValidConfigFixture(),
      room_overrides: [
        {id: 'bedroom', thermal_transmittance: 2.0},
        {id: 'bedroom', indoor_target_temperature: 19},
        {id: 'kitchen', thermal_transmittance: 9.0, indoor_target_temperature: 19.5},
      ],
    };

    const result = validateAppConfig(invalidCandidate);

    assert.equal(result.valid, false);
    if (!result.valid) {
      assert.ok(result.errors['room_overrides.1.id']);
      assert.ok(result.errors['room_overrides.2.thermal_transmittance']);
      assert.ok(result.errors['room_overrides.2.indoor_target_temperature']);
    }
  });
  it('accepts valid notification_script and notification_schedule and normalizes empty values to null', () => {
    const validWithNotifications = validateAppConfig({
      ...createValidConfigFixture(),
      notification_script: 'script.notification_send',
      notification_schedule: 'schedule.voice_announcements',
    });

    assert.equal(validWithNotifications.valid, true);
    if (validWithNotifications.valid) {
      assert.equal(validWithNotifications.config.notification_script, 'script.notification_send');
      assert.equal(validWithNotifications.config.notification_schedule, 'schedule.voice_announcements');
    }

    const validWithWhitespace = validateAppConfig({
      ...createValidConfigFixture(),
      notification_script: '   ',
      notification_schedule: '',
    });

    assert.equal(validWithWhitespace.valid, true);
    if (validWithWhitespace.valid) {
      assert.equal(validWithWhitespace.config.notification_script, null);
      assert.equal(validWithWhitespace.config.notification_schedule, null);
    }
  });

  it('rejects invalid notification_script and notification_schedule values', () => {
    const invalidNotifications = validateAppConfig({
      ...createValidConfigFixture(),
      notification_script: 'sensor.not_a_script',
      notification_schedule: 'binary_sensor.not_a_schedule',
    });

    assert.equal(invalidNotifications.valid, false);
    if (!invalidNotifications.valid) {
      assert.ok(invalidNotifications.errors.notification_script);
      assert.ok(invalidNotifications.errors.notification_schedule);
    }

    const nonStringNotifications = validateAppConfig({
      ...createValidConfigFixture(),
      notification_script: 123,
      notification_schedule: true,
    });

    assert.equal(nonStringNotifications.valid, false);
    if (!nonStringNotifications.valid) {
      assert.ok(nonStringNotifications.errors.notification_script);
      assert.ok(nonStringNotifications.errors.notification_schedule);
    }
  });

  it('accepts valid next_alarm_sensor and notification_cooldown and rejects invalid values', () => {
    const validResult = validateAppConfig({
      ...createValidConfigFixture(),
      next_alarm_sensor: 'sensor.pixel_9a_next_alarm',
      notification_cooldown: 0,
    });

    assert.equal(validResult.valid, true);
    if (validResult.valid) {
      assert.equal(validResult.config.next_alarm_sensor, 'sensor.pixel_9a_next_alarm');
      assert.equal(validResult.config.notification_cooldown, 0);
    }

    const whitespaceAlarmResult = validateAppConfig({
      ...createValidConfigFixture(),
      next_alarm_sensor: '   ',
      notification_cooldown: 1440,
    });

    assert.equal(whitespaceAlarmResult.valid, true);
    if (whitespaceAlarmResult.valid) {
      assert.equal(whitespaceAlarmResult.config.next_alarm_sensor, null);
      assert.equal(whitespaceAlarmResult.config.notification_cooldown, 1440);
    }

    const invalidResult = validateAppConfig({
      ...createValidConfigFixture(),
      next_alarm_sensor: 'binary_sensor.wrong_domain',
      notification_cooldown: -1,
    });

    assert.equal(invalidResult.valid, false);
    if (!invalidResult.valid) {
      assert.ok(invalidResult.errors.next_alarm_sensor);
      assert.ok(invalidResult.errors.notification_cooldown);
    }

    const outOfBoundsCooldownResult = validateAppConfig({
      ...createValidConfigFixture(),
      notification_cooldown: 1441,
    });

    assert.equal(outOfBoundsCooldownResult.valid, false);
    if (!outOfBoundsCooldownResult.valid) {
      assert.ok(outOfBoundsCooldownResult.errors.notification_cooldown);
    }

    const nonIntegerCooldownResult = validateAppConfig({
      ...createValidConfigFixture(),
      notification_cooldown: 5.5,
    });

    assert.equal(nonIntegerCooldownResult.valid, false);
    if (!nonIntegerCooldownResult.valid) {
      assert.ok(nonIntegerCooldownResult.errors.notification_cooldown);
    }
  });

  it('accepts valid and empty announcement_triggers and normalizes trimmed strings', () => {
    const emptyTriggersResult = validateAppConfig({
      ...createValidConfigFixture(),
      announcement_triggers: [],
    });

    assert.equal(emptyTriggersResult.valid, true);
    if (emptyTriggersResult.valid) {
      assert.deepEqual(emptyTriggersResult.config.announcement_triggers, []);
    }

    const trimmedTriggersResult = validateAppConfig({
      ...createValidConfigFixture(),
      announcement_triggers: [
        {
          id: '  custom_alert_1  ',
          operator: 'equal_or_greater_than',
          threshold: 0.65,
          debounce_seconds: 120,
          message: '  Open the window  ',
        },
      ],
    });

    assert.equal(trimmedTriggersResult.valid, true);
    if (trimmedTriggersResult.valid) {
      assert.deepEqual(trimmedTriggersResult.config.announcement_triggers, [
        {
          id: 'custom_alert_1',
          operator: 'equal_or_greater_than',
          threshold: 0.65,
          debounce_seconds: 120,
          message: 'Open the window',
        },
      ]);
    }
  });

  it('rejects invalid announcement_triggers entries', () => {
    const nonArrayResult = validateAppConfig({
      ...createValidConfigFixture(),
      announcement_triggers: 'not_an_array',
    });

    assert.equal(nonArrayResult.valid, false);
    if (!nonArrayResult.valid) {
      assert.ok(nonArrayResult.errors.announcement_triggers);
    }

    const invalidEntriesResult = validateAppConfig({
      ...createValidConfigFixture(),
      announcement_triggers: [
        {
          id: 'Invalid-ID',
          operator: 'greater_than',
          threshold: 1.5,
          debounce_seconds: 12.5,
          message: '   ',
          extra_key: true,
        },
        {
          id: 'valid_trigger',
          operator: 'equal_or_lower_than',
          threshold: -0.5,
          debounce_seconds: 30,
          message: 'Close window',
        },
        {
          id: 'valid_trigger',
          operator: 'equal_or_lower_than',
          threshold: -1.1,
          debounce_seconds: 4000,
          message: 'Duplicate id',
        },
      ],
    });

    assert.equal(invalidEntriesResult.valid, false);
    if (!invalidEntriesResult.valid) {
      assert.ok(invalidEntriesResult.errors['announcement_triggers.0.id']);
      assert.ok(invalidEntriesResult.errors['announcement_triggers.0.operator']);
      assert.ok(invalidEntriesResult.errors['announcement_triggers.0.threshold']);
      assert.ok(invalidEntriesResult.errors['announcement_triggers.0.debounce_seconds']);
      assert.ok(invalidEntriesResult.errors['announcement_triggers.0.message']);
      assert.ok(invalidEntriesResult.errors['announcement_triggers.0.extra_key']);
      assert.ok(invalidEntriesResult.errors['announcement_triggers.2.id']);
      assert.ok(invalidEntriesResult.errors['announcement_triggers.2.threshold']);
      assert.ok(invalidEntriesResult.errors['announcement_triggers.2.debounce_seconds']);
    }
  });
});

describe('diffAppConfig', () => {
  it('treats reordered arrays as unchanged', () => {
    const firstConfig = createValidConfigFixture();
    const secondConfig: AppConfig = {
      ...createValidConfigFixture(),
      exclude_rooms: ['balcony', 'hallway'],
    };

    const diffResult = diffAppConfig(firstConfig, secondConfig);

    assert.deepEqual(diffResult.changedKeys, []);
    assert.equal(diffResult.requiresStructuralReload, false);
    assert.equal(diffResult.requiresReactiveUpdate, false);
    assert.equal(diffResult.requiresApiUpdate, false);
  });

  it('classifies reactive, api, and structural changes accurately', () => {
    const baselineConfig = createValidConfigFixture();

    const reactiveOnlyDiff = diffAppConfig(baselineConfig, {
      ...baselineConfig,
      indoor_target_temperature: 22,
    });
    assert.deepEqual(reactiveOnlyDiff.changedKeys, ['indoor_target_temperature']);
    assert.equal(reactiveOnlyDiff.requiresReactiveUpdate, true);
    assert.equal(reactiveOnlyDiff.requiresStructuralReload, false);
    assert.equal(reactiveOnlyDiff.requiresApiUpdate, false);

    const apiOnlyDiff = diffAppConfig(baselineConfig, {
      ...baselineConfig,
      api_minimum_queue_delay: 250,
    });
    assert.deepEqual(apiOnlyDiff.changedKeys, ['api_minimum_queue_delay']);
    assert.equal(apiOnlyDiff.requiresApiUpdate, true);
    assert.equal(apiOnlyDiff.requiresReactiveUpdate, false);
    assert.equal(apiOnlyDiff.requiresStructuralReload, false);

    const structuralDiff = diffAppConfig(baselineConfig, {
      ...baselineConfig,
      exclude_rooms: ['hallway'],
    });
    assert.deepEqual(structuralDiff.changedKeys, ['exclude_rooms']);
    assert.equal(structuralDiff.requiresStructuralReload, true);

    const notificationScriptDiff = diffAppConfig(baselineConfig, {
      ...baselineConfig,
      notification_script: 'script.notification_send',
    });
    assert.deepEqual(notificationScriptDiff.changedKeys, ['notification_script']);
    assert.equal(notificationScriptDiff.requiresApiUpdate, true);
    assert.equal(notificationScriptDiff.requiresReactiveUpdate, false);
    assert.equal(notificationScriptDiff.requiresStructuralReload, false);

    const notificationScheduleDiff = diffAppConfig(baselineConfig, {
      ...baselineConfig,
      notification_schedule: 'schedule.voice_announcements',
    });
    assert.deepEqual(notificationScheduleDiff.changedKeys, ['notification_schedule']);
    assert.equal(notificationScheduleDiff.requiresStructuralReload, true);
    assert.equal(notificationScheduleDiff.requiresReactiveUpdate, false);
    assert.equal(notificationScheduleDiff.requiresApiUpdate, false);

    const nextAlarmDiff = diffAppConfig(baselineConfig, {
      ...baselineConfig,
      next_alarm_sensor: 'sensor.pixel_9a_next_alarm',
    });
    assert.deepEqual(nextAlarmDiff.changedKeys, ['next_alarm_sensor']);
    assert.equal(nextAlarmDiff.requiresStructuralReload, true);
    assert.equal(nextAlarmDiff.requiresReactiveUpdate, false);
    assert.equal(nextAlarmDiff.requiresApiUpdate, false);

    const cooldownDiff = diffAppConfig(baselineConfig, {
      ...baselineConfig,
      notification_cooldown: 30,
    });
    assert.deepEqual(cooldownDiff.changedKeys, ['notification_cooldown']);
    assert.equal(cooldownDiff.requiresApiUpdate, true);
    assert.equal(cooldownDiff.requiresReactiveUpdate, false);
    assert.equal(cooldownDiff.requiresStructuralReload, false);

    const reorderedTriggersDiff = diffAppConfig(baselineConfig, {
      ...baselineConfig,
      announcement_triggers: [...baselineConfig.announcement_triggers].reverse(),
    });
    assert.deepEqual(reorderedTriggersDiff.changedKeys, []);
    assert.equal(reorderedTriggersDiff.requiresStructuralReload, false);

    const modifiedTriggersDiff = diffAppConfig(baselineConfig, {
      ...baselineConfig,
      announcement_triggers: [
        {
          id: 'ventilation_necessity_alert',
          operator: 'equal_or_greater_than',
          threshold: 0.8,
          debounce_seconds: 300,
          message: 'Bitte unbedingt lüften',
        },
      ],
    });
    assert.deepEqual(modifiedTriggersDiff.changedKeys, ['announcement_triggers']);
    assert.equal(modifiedTriggersDiff.requiresStructuralReload, true);
    assert.equal(modifiedTriggersDiff.requiresReactiveUpdate, false);
    assert.equal(modifiedTriggersDiff.requiresApiUpdate, false);
  });

  it('validates minimum_ventilation_duration, ventilation_recency_inhibition_hours, and ventilation_enforcement_hours', () => {
    const validBoundaryResult = validateAppConfig({
      ...createValidConfigFixture(),
      minimum_ventilation_duration: 1,
      ventilation_recency_inhibition_hours: 0,
      ventilation_enforcement_hours: 168,
    });

    assert.equal(validBoundaryResult.valid, true);

    const outOfRangeResult = validateAppConfig({
      ...createValidConfigFixture(),
      minimum_ventilation_duration: 0,
      ventilation_recency_inhibition_hours: 25,
      ventilation_enforcement_hours: 169,
    });

    assert.equal(outOfRangeResult.valid, false);
    if (!outOfRangeResult.valid) {
      assert.ok(outOfRangeResult.errors.minimum_ventilation_duration);
      assert.ok(outOfRangeResult.errors.ventilation_recency_inhibition_hours);
      assert.ok(outOfRangeResult.errors.ventilation_enforcement_hours);
    }

    const equalInhibitionAndEnforcementResult = validateAppConfig({
      ...createValidConfigFixture(),
      ventilation_recency_inhibition_hours: 12,
      ventilation_enforcement_hours: 12,
    });

    assert.equal(equalInhibitionAndEnforcementResult.valid, false);
    if (!equalInhibitionAndEnforcementResult.valid) {
      assert.ok(equalInhibitionAndEnforcementResult.errors.ventilation_recency_inhibition_hours);
    }

    const greaterInhibitionThanEnforcementResult = validateAppConfig({
      ...createValidConfigFixture(),
      ventilation_recency_inhibition_hours: 18,
      ventilation_enforcement_hours: 12,
    });

    assert.equal(greaterInhibitionThanEnforcementResult.valid, false);
    if (!greaterInhibitionThanEnforcementResult.valid) {
      assert.ok(greaterInhibitionThanEnforcementResult.errors.ventilation_recency_inhibition_hours);
    }
  });

  it('classifies ventilation time config options as reactive in diffAppConfig', () => {
    const baselineConfig = createValidConfigFixture();
    const diff = diffAppConfig(baselineConfig, {
      ...baselineConfig,
      minimum_ventilation_duration: 10,
      ventilation_recency_inhibition_hours: 4,
      ventilation_enforcement_hours: 18,
    });

    assert.deepEqual(diff.changedKeys, [
      'minimum_ventilation_duration',
      'ventilation_recency_inhibition_hours',
      'ventilation_enforcement_hours',
    ]);
    assert.equal(diff.requiresReactiveUpdate, true);
    assert.equal(diff.requiresStructuralReload, false);
    assert.equal(diff.requiresApiUpdate, false);
  });
});

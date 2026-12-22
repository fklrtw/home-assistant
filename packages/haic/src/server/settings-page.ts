import {
  renderAppNavigationHtml,
  renderFaviconLinkHtml,
  renderSharedUiStyles,
  renderThemeSyncScript,
} from '@fklrtw/haui';
import {HAIC_NAVIGATION_ITEMS} from './ui-config.js';

/**
 * Render the self-contained HTML5 Settings UI page for HAIC.
 *
 * The page shares the same CSS theme tokens, toolbar, and navigation shell as the
 * dependency graph view, fetches live Home Assistant areas/sensors and current
 * configuration from `GET ${ingressBasePath}/api/settings`, validates changes inline,
 * previews whether saving will apply live or re-initialize `Home`, and persists via
 * `PUT ${ingressBasePath}/api/settings`.
 *
 * @param ingressBasePath - Optional normalized Ingress path prefix (defaults to `''`).
 * @returns Complete HTML document string.
 */
export function renderSettingsPageHtml(ingressBasePath = ''): string {
  const settingsEndpointUrl = `${ingressBasePath}/api/settings`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>HAIC Settings</title>
  ${renderFaviconLinkHtml(ingressBasePath)}
  <style>
    ${renderSharedUiStyles()}

    .settings-workspace {
      flex: 1;
      overflow-y: auto;
      padding: 20px 16px 88px;
      position: relative;
    }

    .settings-container {
      max-width: 1080px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }

    #settings-form {
      display: flex;
      flex-direction: column;
      gap: 20px;
    }

    .settings-card {
      background-color: var(--background-surface);
      border: 1px solid var(--card-border-color, var(--border-subtle));
      border-radius: var(--card-border-radius, 12px);
      padding: 20px 24px;
      box-shadow: var(--shadow-surface);
    }

    .card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 14px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border-subtle);
    }

    .card-title {
      margin: 0;
      font-size: 16px;
      font-weight: 500;
    }

    .card-subtitle {
      margin: 4px 0 0;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .fields-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 16px 20px;
    }

    .field-group {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .field-label-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .field-label {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .reload-badge {
      font-size: 11px;
      font-weight: 500;
      padding: 2px 7px;
      border-radius: 999px;
      white-space: nowrap;
    }

    .reload-badge.reactive {
      background-color: var(--success-background);
      color: var(--success-text);
    }

    .reload-badge.structural {
      background-color: var(--warning-background);
      color: var(--warning-text);
    }

    .reload-badge.api {
      background-color: var(--badge-background);
      color: var(--badge-text);
    }

    .input-with-unit {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .input-with-unit .control-input,
    .input-with-unit .control-select {
      flex: 1;
      min-width: 0;
      width: 100%;
    }

    .unit-suffix {
      font-size: 12px;
      font-weight: 500;
      color: var(--text-secondary);
      min-width: 48px;
    }

    .field-description {
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.4;
    }

    .field-code-hint {
      margin-top: 4px;
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      background-color: var(--background-elevated);
      padding: 8px 10px;
      font-size: 12px;
    }

    .field-code-hint summary {
      cursor: pointer;
      font-weight: 600;
      color: var(--text-primary);
    }

    .field-code-hint pre {
      margin: 8px 0 0;
      overflow-x: auto;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
      line-height: 1.45;
      color: var(--text-primary);
    }

    .field-error {
      font-size: 12px;
      color: var(--danger-text);
      min-height: 16px;
    }

    .control-input.invalid,
    .control-select.invalid {
      border-color: #d32f2f;
    }

    .rooms-table-wrapper {
      overflow-x: auto;
    }

    .rooms-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }

    .rooms-table th,
    .rooms-table td {
      text-align: left;
      padding: 10px 8px;
      border-bottom: 1px solid var(--border-subtle);
      vertical-align: middle;
    }

    .rooms-table th {
      font-size: 12px;
      font-weight: 600;
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }

    .rooms-table tr.excluded-row {
      opacity: 0.55;
    }

    .room-name {
      font-weight: 600;
    }

    .room-id {
      font-size: 11px;
      color: var(--text-secondary);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    .room-number-input {
      width: 110px;
      min-width: 90px;
    }

    .triggers-subsection {
      margin-top: 20px;
      padding-top: 16px;
      border-top: 1px solid var(--border-subtle);
    }

    .triggers-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 10px;
    }

    .triggers-title-group {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .triggers-title {
      margin: 0;
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .trigger-id-input {
      min-width: 180px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    .trigger-operator-select {
      min-width: 110px;
    }

    .trigger-number-input {
      width: 96px;
      min-width: 80px;
    }

    .trigger-message-input {
      min-width: 220px;
      width: 100%;
    }

    .checkbox-cell {
      text-align: center !important;
    }

    .action-bar {
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 20px;
      background-color: var(--background-surface);
      border-top: 1px solid var(--border-subtle);
      box-shadow: var(--shadow-floating);
      z-index: 15;
    }

    .action-bar-status {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      font-size: 13px;
    }

    .impact-pill {
      display: inline-flex;
      align-items: center;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      background-color: var(--background-elevated);
      color: var(--text-secondary);
    }

    .impact-pill.reactive {
      background-color: var(--success-background);
      color: var(--success-text);
    }

    .impact-pill.structural {
      background-color: var(--warning-background);
      color: var(--warning-text);
    }

    .action-bar-buttons {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .status-toast {
      padding: 10px 14px;
      border-radius: 10px;
      font-size: 13px;
      font-weight: 500;
      display: none;
    }

    .status-toast.success {
      display: block;
      background-color: var(--success-background);
      color: var(--success-text);
      border: 1px solid var(--success-text);
    }

    .status-toast.error {
      display: block;
      background-color: var(--danger-background);
      color: var(--danger-text);
      border: 1px solid var(--danger-text);
    }
  </style>
</head>
<body>
  <div class="app-shell">
    <header class="toolbar">
      <div class="toolbar-title-group">
        ${renderAppNavigationHtml('settings', ingressBasePath, {navigationItems: HAIC_NAVIGATION_ITEMS})}
        <span id="mode-badge" class="stats-badge">Loading…</span>
      </div>
      <div class="toolbar-controls">
        <button id="refresh-settings" class="control-button" type="button" title="Reload settings and Home Assistant entities">
          Reload
        </button>
        <button id="theme-toggle" class="control-button" type="button" title="Switch light or dark theme">
          Theme
        </button>
      </div>
    </header>

    <main class="settings-workspace">
      <div id="error-banner" class="error-banner" role="alert"></div>
      <div class="settings-container">
        <div id="status-toast" class="status-toast" role="status"></div>
        <form id="settings-form" novalidate>
          <section class="settings-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Sensors</h2>
                <p class="card-subtitle">Changing configured sensors re-initializes the home graph with the selected entities.</p>
              </div>
            </div>
            <div id="section-sensors" class="fields-grid"></div>
          </section>

          <section class="settings-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Thermal Parameters</h2>
                <p class="card-subtitle">Defaults applied to wall surface temperature and target temperature calculations.</p>
              </div>
            </div>
            <div id="section-thermal" class="fields-grid"></div>
          </section>

          <section class="settings-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Ventilation Thresholds</h2>
                <p class="card-subtitle">CO₂ and relative humidity problem/critical thresholds apply live without restarting.</p>
              </div>
            </div>
            <div id="section-thresholds" class="fields-grid"></div>
          </section>

          <section class="settings-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Rooms</h2>
                <p class="card-subtitle">Exclude rooms or configure per-room weather behavior and thermal overrides.</p>
              </div>
            </div>
            <div class="rooms-table-wrapper">
              <table class="rooms-table">
                <thead>
                  <tr>
                    <th>Room</th>
                    <th class="checkbox-cell">Exclude</th>
                    <th class="checkbox-cell">Ignore Bad Weather</th>
                    <th>Target Temp Override (°C)</th>
                    <th>U-Value Override (W/(m²K))</th>
                  </tr>
                </thead>
                <tbody id="rooms-table-body"></tbody>
              </table>
            </div>
          </section>

          <section class="settings-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Notifications</h2>
                <p class="card-subtitle">Configure the voice announcement script, per-room announcement cooldown, notification light schedule, and announcement triggers.</p>
              </div>
            </div>
            <div id="section-notifications" class="fields-grid"></div>
            <div class="triggers-subsection">
              <div class="triggers-header">
                <div class="triggers-title-group">
                  <h3 class="triggers-title">Announcement Triggers</h3>
                  <span class="reload-badge structural">Re-init</span>
                </div>
                <button id="add-announcement-trigger" class="control-button" type="button">+ Add Trigger</button>
              </div>
              <div class="rooms-table-wrapper">
                <table class="rooms-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Condition</th>
                      <th>Threshold (-1..1)</th>
                      <th>Debounce (s)</th>
                      <th>Message</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody id="announcement-triggers-table-body"></tbody>
                </table>
              </div>
              <div id="error-announcement_triggers" class="field-error"></div>
            </div>
          </section>

          <section class="settings-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Advanced</h2>
                <p class="card-subtitle">Home Assistant API queue pacing.</p>
              </div>
            </div>
            <div id="section-advanced" class="fields-grid"></div>
          </section>
        </form>
      </div>
    </main>

    <footer class="action-bar">
      <div class="action-bar-status">
        <span id="impact-pill" class="impact-pill">No unsaved changes</span>
        <span id="dirty-keys-summary" class="timestamp-text"></span>
      </div>
      <div class="action-bar-buttons">
        <button id="discard-button" class="control-button" type="button" disabled>Discard</button>
        <button id="save-button" class="control-button primary" type="button" disabled>Save Settings</button>
      </div>
    </footer>
  </div>

  ${renderThemeSyncScript({storageKeyPrefix: 'haic'})}
  <script>
    (function initializeSettingsApplication() {
      const SETTINGS_ENDPOINT_URL = '${settingsEndpointUrl}';

      const modeBadgeElement = document.getElementById('mode-badge');
      const refreshButton = document.getElementById('refresh-settings');
      const themeToggleButton = document.getElementById('theme-toggle');
      const errorBannerElement = document.getElementById('error-banner');
      const statusToastElement = document.getElementById('status-toast');
      const sensorsContainer = document.getElementById('section-sensors');
      const thermalContainer = document.getElementById('section-thermal');
      const thresholdsContainer = document.getElementById('section-thresholds');
      const notificationsContainer = document.getElementById('section-notifications');
      const announcementTriggersTableBody = document.getElementById('announcement-triggers-table-body');
      const addAnnouncementTriggerButton = document.getElementById('add-announcement-trigger');
      const announcementTriggersErrorElement = document.getElementById('error-announcement_triggers');
      const advancedContainer = document.getElementById('section-advanced');
      const roomsTableBody = document.getElementById('rooms-table-body');
      const impactPillElement = document.getElementById('impact-pill');
      const dirtyKeysSummaryElement = document.getElementById('dirty-keys-summary');
      const discardButton = document.getElementById('discard-button');
      const saveButton = document.getElementById('save-button');

      window.hauiTheme.initialize();

      const applicationState = {
        savedConfig: null,
        draftConfig: null,
        metadata: null,
        areas: [],
        sensors: [],
        inAppContainer: false,
        fieldErrors: {},
        isSaving: false,
      };

      function showErrorBanner(message) {
        errorBannerElement.textContent = message;
        errorBannerElement.style.display = 'block';
      }

      function hideErrorBanner() {
        errorBannerElement.style.display = 'none';
      }

      function showStatusToast(kind, message) {
        statusToastElement.className = 'status-toast ' + kind;
        statusToastElement.textContent = message;
      }

      function clearStatusToast() {
        statusToastElement.className = 'status-toast';
        statusToastElement.textContent = '';
      }

      function cloneConfig(configObject) {
        return JSON.parse(JSON.stringify(configObject));
      }

      function canonicalizeFieldValue(fieldKey, rawValue) {
        if (fieldKey === 'exclude_rooms' || fieldKey === 'rooms_unaffected_by_bad_weather') {
          return JSON.stringify((rawValue || []).slice().sort());
        }
        if (fieldKey === 'room_overrides') {
          const normalized = (rawValue || [])
            .map(function mapOverride(entry) {
              const result = {id: entry.id};
              if (typeof entry.indoor_target_temperature === 'number') {
                result.indoor_target_temperature = entry.indoor_target_temperature;
              }
              if (typeof entry.thermal_transmittance === 'number') {
                result.thermal_transmittance = entry.thermal_transmittance;
              }
              return result;
            })
            .sort(function sortById(firstEntry, secondEntry) {
              return firstEntry.id.localeCompare(secondEntry.id);
            });
          return JSON.stringify(normalized);
        }
        if (fieldKey === 'announcement_triggers') {
          const normalizedTriggers = (rawValue || [])
            .map(function mapTrigger(triggerEntry) {
              return {
                id: triggerEntry.id,
                operator: triggerEntry.operator,
                threshold: triggerEntry.threshold,
                debounce_seconds: triggerEntry.debounce_seconds,
                message: triggerEntry.message,
              };
            })
            .sort(function sortByTriggerId(firstTrigger, secondTrigger) {
              return String(firstTrigger.id).localeCompare(String(secondTrigger.id));
            });
          return JSON.stringify(normalizedTriggers);
        }
        return JSON.stringify(rawValue);
      }

      function computeDirtySummary() {
        if (!applicationState.savedConfig || !applicationState.draftConfig || !applicationState.metadata) {
          return {changedKeys: [], requiresStructuralReload: false, requiresReactiveUpdate: false};
        }

        const changedKeys = [];
        let requiresStructuralReload = false;
        let requiresReactiveUpdate = false;

        Object.keys(applicationState.metadata).forEach(function inspectKey(fieldKey) {
          const previousSerialized = canonicalizeFieldValue(fieldKey, applicationState.savedConfig[fieldKey]);
          const draftSerialized = canonicalizeFieldValue(fieldKey, applicationState.draftConfig[fieldKey]);
          if (previousSerialized !== draftSerialized) {
            changedKeys.push(fieldKey);
            const reloadMode = applicationState.metadata[fieldKey].reloadMode;
            if (reloadMode === 'structural') {
              requiresStructuralReload = true;
            } else if (reloadMode === 'reactive') {
              requiresReactiveUpdate = true;
            }
          }
        });

        return {changedKeys, requiresStructuralReload, requiresReactiveUpdate};
      }

      function validateDraftConfig() {
        const errors = {};
        const draftConfig = applicationState.draftConfig;
        const metadata = applicationState.metadata;
        if (!draftConfig || !metadata) {
          return errors;
        }

        Object.keys(metadata).forEach(function validateField(fieldKey) {
          const fieldMeta = metadata[fieldKey];
          const value = draftConfig[fieldKey];

          if (
            fieldMeta.inputType === 'sensor' ||
            fieldMeta.inputType === 'weather' ||
            fieldMeta.inputType === 'script' ||
            fieldMeta.inputType === 'schedule'
          ) {
            if (fieldMeta.required && (typeof value !== 'string' || !value.startsWith(fieldMeta.entityPrefix))) {
              errors[fieldKey] = 'Required entity starting with "' + fieldMeta.entityPrefix + '".';
            } else if (!fieldMeta.required && value !== null && value !== '' && (typeof value !== 'string' || !value.startsWith(fieldMeta.entityPrefix))) {
              errors[fieldKey] = 'Must start with "' + fieldMeta.entityPrefix + '".';
            }
          } else if (fieldMeta.inputType === 'number' || fieldMeta.inputType === 'integer') {
            if (typeof value !== 'number' || !Number.isFinite(value)) {
              errors[fieldKey] = 'Must be a valid number.';
            } else if (fieldMeta.inputType === 'integer' && !Number.isInteger(value)) {
              errors[fieldKey] = 'Must be a whole integer.';
            } else if (value < fieldMeta.min || value > fieldMeta.max) {
              errors[fieldKey] = 'Must be between ' + fieldMeta.min + ' and ' + fieldMeta.max + '.';
            }
          }
        });

        (draftConfig.room_overrides || []).forEach(function validateOverride(overrideEntry) {
          if (typeof overrideEntry.indoor_target_temperature !== 'undefined') {
            const temp = overrideEntry.indoor_target_temperature;
            if (typeof temp !== 'number' || !Number.isInteger(temp) || temp < 0 || temp > 50) {
              errors['room_' + overrideEntry.id + '_target_temp'] = 'Target temperature must be an integer 0..50.';
            }
          }
          if (typeof overrideEntry.thermal_transmittance !== 'undefined') {
            const transmittance = overrideEntry.thermal_transmittance;
            if (typeof transmittance !== 'number' || !Number.isFinite(transmittance) || transmittance < 0 || transmittance > 5) {
              errors['room_' + overrideEntry.id + '_u_value'] = 'U-value must be between 0 and 5.';
            }
          }
        });

        const seenTriggerIds = new Set();
        (draftConfig.announcement_triggers || []).forEach(function validateTrigger(triggerEntry, triggerIndex) {
          const trimmedTriggerId = typeof triggerEntry.id === 'string' ? triggerEntry.id.trim() : '';
          if (!/^[a-z0-9][a-z0-9_]*$/.test(trimmedTriggerId)) {
            errors['announcement_trigger_' + triggerIndex + '_id'] =
              'Trigger ID must be lowercase alphanumeric/underscore and start with a letter or digit.';
          } else if (seenTriggerIds.has(trimmedTriggerId)) {
            errors['announcement_trigger_' + triggerIndex + '_id'] =
              'Duplicate trigger ID "' + trimmedTriggerId + '".';
          } else {
            seenTriggerIds.add(trimmedTriggerId);
          }

          if (
            triggerEntry.operator !== 'equal_or_greater_than' &&
            triggerEntry.operator !== 'equal_or_lower_than'
          ) {
            errors['announcement_trigger_' + triggerIndex + '_operator'] =
              'Operator must be >= or <=.';
          }

          if (
            typeof triggerEntry.threshold !== 'number' ||
            !Number.isFinite(triggerEntry.threshold) ||
            triggerEntry.threshold < -1 ||
            triggerEntry.threshold > 1
          ) {
            errors['announcement_trigger_' + triggerIndex + '_threshold'] =
              'Threshold must be between -1 and 1.';
          }

          if (
            typeof triggerEntry.debounce_seconds !== 'number' ||
            !Number.isInteger(triggerEntry.debounce_seconds) ||
            triggerEntry.debounce_seconds < 0 ||
            triggerEntry.debounce_seconds > 3600
          ) {
            errors['announcement_trigger_' + triggerIndex + '_debounce_seconds'] =
              'Debounce must be an integer between 0 and 3600 seconds.';
          }

          if (typeof triggerEntry.message !== 'string' || triggerEntry.message.trim().length === 0) {
            errors['announcement_trigger_' + triggerIndex + '_message'] =
              'Message must be non-empty.';
          }
        });

        applicationState.fieldErrors = errors;
        return errors;
      }

      function updateActionBar() {
        const errors = validateDraftConfig();
        const hasErrors = Object.keys(errors).length > 0;
        const summary = computeDirtySummary();
        const isDirty = summary.changedKeys.length > 0;

        discardButton.disabled = !isDirty || applicationState.isSaving;
        saveButton.disabled = !isDirty || hasErrors || applicationState.isSaving;

        if (!isDirty) {
          impactPillElement.className = 'impact-pill';
          impactPillElement.textContent = 'No unsaved changes';
          dirtyKeysSummaryElement.textContent = '';
          return;
        }

        if (summary.requiresStructuralReload) {
          impactPillElement.className = 'impact-pill structural';
          impactPillElement.textContent = 'Will re-initialize Home';
        } else {
          impactPillElement.className = 'impact-pill reactive';
          impactPillElement.textContent = 'Applies live (no restart)';
        }

        dirtyKeysSummaryElement.textContent =
          summary.changedKeys.length + ' changed setting' + (summary.changedKeys.length === 1 ? '' : 's');
      }

      function renderScalarField(fieldMeta) {
        const fieldGroup = document.createElement('div');
        fieldGroup.className = 'field-group';

        const labelRow = document.createElement('div');
        labelRow.className = 'field-label-row';

        const labelElement = document.createElement('label');
        labelElement.className = 'field-label';
        labelElement.htmlFor = 'field-' + fieldMeta.key;
        labelElement.textContent = fieldMeta.label;

        const reloadBadge = document.createElement('span');
        reloadBadge.className = 'reload-badge ' + fieldMeta.reloadMode;
        reloadBadge.textContent = fieldMeta.reloadMode === 'structural' ? 'Re-init' : 'Live';

        labelRow.appendChild(labelElement);
        labelRow.appendChild(reloadBadge);
        fieldGroup.appendChild(labelRow);

        const inputWrapper = document.createElement('div');
        inputWrapper.className = 'input-with-unit';

        const errorElement = document.createElement('div');
        errorElement.className = 'field-error';
        errorElement.id = 'error-' + fieldMeta.key;

        if (
          fieldMeta.inputType === 'sensor' ||
          fieldMeta.inputType === 'weather' ||
          fieldMeta.inputType === 'script' ||
          fieldMeta.inputType === 'schedule'
        ) {
          const selectElement = document.createElement('select');
          selectElement.className = 'control-select';
          selectElement.id = 'field-' + fieldMeta.key;

          if (!fieldMeta.required) {
            const noneOption = document.createElement('option');
            noneOption.value = '';
            noneOption.textContent = '(None)';
            selectElement.appendChild(noneOption);
          }

          const domainPrefix = fieldMeta.entityPrefix;
          const matchingDomainSensors = applicationState.sensors.filter(function filterDomain(sensor) {
            return sensor.id.startsWith(domainPrefix);
          });

          const recommendedSensors = fieldMeta.optionalDeviceClass
            ? matchingDomainSensors.filter(function filterDeviceClass(sensor) {
                return sensor.deviceClass === fieldMeta.optionalDeviceClass;
              })
            : [];
          const otherSensors = matchingDomainSensors.filter(function filterOther(sensor) {
            return !fieldMeta.optionalDeviceClass || sensor.deviceClass !== fieldMeta.optionalDeviceClass;
          });

          function appendOptions(containerElement, sensorList) {
            sensorList.forEach(function appendOption(sensor) {
              const optionElement = document.createElement('option');
              optionElement.value = sensor.id;
              optionElement.textContent = sensor.name + ' (' + sensor.id + ')';
              containerElement.appendChild(optionElement);
            });
          }

          if (recommendedSensors.length > 0) {
            const recommendedGroup = document.createElement('optgroup');
            recommendedGroup.label = 'Recommended (' + fieldMeta.optionalDeviceClass + ')';
            appendOptions(recommendedGroup, recommendedSensors);
            selectElement.appendChild(recommendedGroup);

            const allOtherGroup = document.createElement('optgroup');
            allOtherGroup.label = 'All ' + domainPrefix + ' entities';
            appendOptions(allOtherGroup, otherSensors);
            selectElement.appendChild(allOtherGroup);
          } else {
            appendOptions(selectElement, matchingDomainSensors);
          }

          const currentValue = applicationState.draftConfig[fieldMeta.key];
          if (typeof currentValue === 'string' && currentValue.length > 0) {
            const existsInList = matchingDomainSensors.some(function checkExists(sensor) {
              return sensor.id === currentValue;
            });
            if (!existsInList) {
              const customOption = document.createElement('option');
              customOption.value = currentValue;
              customOption.textContent = currentValue + ' (configured)';
              selectElement.appendChild(customOption);
            }
          }

          selectElement.value = currentValue || '';
          selectElement.addEventListener('change', function onSelectChange() {
            applicationState.draftConfig[fieldMeta.key] =
              selectElement.value === '' ? (fieldMeta.required ? '' : null) : selectElement.value;
            updateActionBar();
            errorElement.textContent = applicationState.fieldErrors[fieldMeta.key] || '';
            selectElement.classList.toggle('invalid', Boolean(applicationState.fieldErrors[fieldMeta.key]));
          });

          inputWrapper.appendChild(selectElement);
        } else {
          const numberInput = document.createElement('input');
          numberInput.type = 'number';
          numberInput.className = 'control-input';
          numberInput.id = 'field-' + fieldMeta.key;
          if (typeof fieldMeta.min === 'number') {
            numberInput.min = String(fieldMeta.min);
          }
          if (typeof fieldMeta.max === 'number') {
            numberInput.max = String(fieldMeta.max);
          }
          if (typeof fieldMeta.step === 'number') {
            numberInput.step = String(fieldMeta.step);
          }
          numberInput.value = String(applicationState.draftConfig[fieldMeta.key]);

          numberInput.addEventListener('input', function onNumberInput() {
            const parsedNumber = numberInput.value === '' ? NaN : Number(numberInput.value);
            applicationState.draftConfig[fieldMeta.key] = parsedNumber;
            updateActionBar();
            errorElement.textContent = applicationState.fieldErrors[fieldMeta.key] || '';
            numberInput.classList.toggle('invalid', Boolean(applicationState.fieldErrors[fieldMeta.key]));
          });

          inputWrapper.appendChild(numberInput);

          if (fieldMeta.unit) {
            const unitElement = document.createElement('span');
            unitElement.className = 'unit-suffix';
            unitElement.textContent = fieldMeta.unit;
            inputWrapper.appendChild(unitElement);
          }
        }

        fieldGroup.appendChild(inputWrapper);

        const descriptionElement = document.createElement('div');
        descriptionElement.className = 'field-description';
        descriptionElement.textContent = fieldMeta.description;
        fieldGroup.appendChild(descriptionElement);

        if (fieldMeta.codeHint) {
          const hintDetailsElement = document.createElement('details');
          hintDetailsElement.className = 'field-code-hint';

          const hintSummaryElement = document.createElement('summary');
          hintSummaryElement.textContent = fieldMeta.codeHintSummary || 'Details';
          hintDetailsElement.appendChild(hintSummaryElement);

          const hintPreElement = document.createElement('pre');
          const hintCodeElement = document.createElement('code');
          hintCodeElement.textContent = fieldMeta.codeHint;
          hintPreElement.appendChild(hintCodeElement);
          hintDetailsElement.appendChild(hintPreElement);

          fieldGroup.appendChild(hintDetailsElement);
        }

        fieldGroup.appendChild(errorElement);

        return fieldGroup;
      }

      function renderRoomsTable() {
        roomsTableBody.innerHTML = '';
        const draftConfig = applicationState.draftConfig;
        if (!draftConfig) {
          return;
        }

        const areaMap = new Map();
        applicationState.areas.forEach(function registerArea(area) {
          areaMap.set(area.id, area);
        });
        (draftConfig.exclude_rooms || []).forEach(function ensureExcludedArea(roomId) {
          if (!areaMap.has(roomId)) {
            areaMap.set(roomId, {id: roomId, name: roomId});
          }
        });
        (draftConfig.rooms_unaffected_by_bad_weather || []).forEach(function ensureWeatherArea(roomId) {
          if (!areaMap.has(roomId)) {
            areaMap.set(roomId, {id: roomId, name: roomId});
          }
        });
        (draftConfig.room_overrides || []).forEach(function ensureOverrideArea(overrideEntry) {
          if (!areaMap.has(overrideEntry.id)) {
            areaMap.set(overrideEntry.id, {id: overrideEntry.id, name: overrideEntry.id});
          }
        });

        const sortedAreas = Array.from(areaMap.values()).sort(function sortAreas(firstArea, secondArea) {
          return firstArea.name.localeCompare(secondArea.name);
        });

        sortedAreas.forEach(function renderRoomRow(area) {
          const isExcluded = draftConfig.exclude_rooms.includes(area.id);
          const isUnaffected = draftConfig.rooms_unaffected_by_bad_weather.includes(area.id);
          const existingOverride = draftConfig.room_overrides.find(function findOverride(entry) {
            return entry.id === area.id;
          });

          const tableRow = document.createElement('tr');
          if (isExcluded) {
            tableRow.className = 'excluded-row';
          }

          const nameCell = document.createElement('td');
          const roomNameDiv = document.createElement('div');
          roomNameDiv.className = 'room-name';
          roomNameDiv.textContent = area.name;
          const roomIdDiv = document.createElement('div');
          roomIdDiv.className = 'room-id';
          roomIdDiv.textContent = area.id;
          nameCell.appendChild(roomNameDiv);
          nameCell.appendChild(roomIdDiv);
          tableRow.appendChild(nameCell);

          const excludeCell = document.createElement('td');
          excludeCell.className = 'checkbox-cell';
          const excludeCheckbox = document.createElement('input');
          excludeCheckbox.type = 'checkbox';
          excludeCheckbox.className = 'ha-switch';
          excludeCheckbox.checked = isExcluded;
          excludeCheckbox.setAttribute('aria-label', 'Exclude ' + area.name);
          excludeCheckbox.addEventListener('change', function onToggleExclude() {
            const nextExcluded = new Set(draftConfig.exclude_rooms);
            if (excludeCheckbox.checked) {
              nextExcluded.add(area.id);
            } else {
              nextExcluded.delete(area.id);
            }
            draftConfig.exclude_rooms = Array.from(nextExcluded);
            renderRoomsTable();
            updateActionBar();
          });
          excludeCell.appendChild(excludeCheckbox);
          tableRow.appendChild(excludeCell);

          const weatherCell = document.createElement('td');
          weatherCell.className = 'checkbox-cell';
          const weatherCheckbox = document.createElement('input');
          weatherCheckbox.type = 'checkbox';
          weatherCheckbox.className = 'ha-switch';
          weatherCheckbox.checked = isUnaffected;
          weatherCheckbox.disabled = isExcluded;
          weatherCheckbox.setAttribute('aria-label', 'Ignore bad weather for ' + area.name);
          weatherCheckbox.addEventListener('change', function onToggleWeather() {
            const nextUnaffected = new Set(draftConfig.rooms_unaffected_by_bad_weather);
            if (weatherCheckbox.checked) {
              nextUnaffected.add(area.id);
            } else {
              nextUnaffected.delete(area.id);
            }
            draftConfig.rooms_unaffected_by_bad_weather = Array.from(nextUnaffected);
            updateActionBar();
          });
          weatherCell.appendChild(weatherCheckbox);
          tableRow.appendChild(weatherCell);

          function upsertOverride(propertyName, numericValue) {
            const filteredOverrides = draftConfig.room_overrides.filter(function keepOther(entry) {
              return entry.id !== area.id;
            });
            const updatedOverride = Object.assign({id: area.id}, existingOverride || {});
            if (numericValue === null) {
              delete updatedOverride[propertyName];
            } else {
              updatedOverride[propertyName] = numericValue;
            }
            if (
              typeof updatedOverride.indoor_target_temperature !== 'undefined' ||
              typeof updatedOverride.thermal_transmittance !== 'undefined'
            ) {
              filteredOverrides.push(updatedOverride);
            }
            draftConfig.room_overrides = filteredOverrides;
          }

          const targetTempCell = document.createElement('td');
          const targetTempInput = document.createElement('input');
          targetTempInput.type = 'number';
          targetTempInput.className = 'control-input room-number-input';
          targetTempInput.min = '0';
          targetTempInput.max = '50';
          targetTempInput.step = '1';
          targetTempInput.disabled = isExcluded;
          targetTempInput.placeholder = String(draftConfig.indoor_target_temperature);
          targetTempInput.value =
            existingOverride && typeof existingOverride.indoor_target_temperature === 'number'
              ? String(existingOverride.indoor_target_temperature)
              : '';
          targetTempInput.addEventListener('input', function onTargetTempInput() {
            const nextValue = targetTempInput.value === '' ? null : Number(targetTempInput.value);
            upsertOverride('indoor_target_temperature', nextValue);
            updateActionBar();
            targetTempInput.classList.toggle(
              'invalid',
              Boolean(applicationState.fieldErrors['room_' + area.id + '_target_temp']),
            );
          });
          targetTempCell.appendChild(targetTempInput);
          tableRow.appendChild(targetTempCell);

          const transmittanceCell = document.createElement('td');
          const transmittanceInput = document.createElement('input');
          transmittanceInput.type = 'number';
          transmittanceInput.className = 'control-input room-number-input';
          transmittanceInput.min = '0';
          transmittanceInput.max = '5';
          transmittanceInput.step = '0.1';
          transmittanceInput.disabled = isExcluded;
          transmittanceInput.placeholder = String(draftConfig.thermal_transmittance);
          transmittanceInput.value =
            existingOverride && typeof existingOverride.thermal_transmittance === 'number'
              ? String(existingOverride.thermal_transmittance)
              : '';
          transmittanceInput.addEventListener('input', function onTransmittanceInput() {
            const nextValue = transmittanceInput.value === '' ? null : Number(transmittanceInput.value);
            upsertOverride('thermal_transmittance', nextValue);
            updateActionBar();
            transmittanceInput.classList.toggle(
              'invalid',
              Boolean(applicationState.fieldErrors['room_' + area.id + '_u_value']),
            );
          });
          transmittanceCell.appendChild(transmittanceInput);
          tableRow.appendChild(transmittanceCell);

          roomsTableBody.appendChild(tableRow);
        });
      }

      function updateAnnouncementTriggersErrorBanner() {
        const triggerErrors = Object.keys(applicationState.fieldErrors)
          .filter(function filterTriggerErrorKey(errorKey) {
            return errorKey.startsWith('announcement_trigger_');
          })
          .map(function mapTriggerErrorMessage(errorKey) {
            return applicationState.fieldErrors[errorKey];
          });
        announcementTriggersErrorElement.textContent = triggerErrors.length > 0 ? triggerErrors[0] : '';
      }

      function renderAnnouncementTriggersTable() {
        announcementTriggersTableBody.innerHTML = '';
        const draftConfig = applicationState.draftConfig;
        if (!draftConfig) {
          return;
        }

        const triggersList = draftConfig.announcement_triggers || [];
        triggersList.forEach(function renderTriggerRow(triggerEntry, triggerIndex) {
          const tableRow = document.createElement('tr');

          const idCell = document.createElement('td');
          const idInput = document.createElement('input');
          idInput.type = 'text';
          idInput.className = 'control-input trigger-id-input';
          idInput.value = triggerEntry.id || '';
          idInput.placeholder = 'trigger_id';
          idInput.setAttribute('aria-label', 'Trigger ID');
          idInput.addEventListener('input', function onTriggerIdInput() {
            triggerEntry.id = idInput.value;
            updateActionBar();
            idInput.classList.toggle(
              'invalid',
              Boolean(applicationState.fieldErrors['announcement_trigger_' + triggerIndex + '_id']),
            );
            updateAnnouncementTriggersErrorBanner();
          });
          idCell.appendChild(idInput);
          tableRow.appendChild(idCell);

          const operatorCell = document.createElement('td');
          const operatorSelect = document.createElement('select');
          operatorSelect.className = 'control-select trigger-operator-select';
          operatorSelect.setAttribute('aria-label', 'Trigger operator');

          const greaterOption = document.createElement('option');
          greaterOption.value = 'equal_or_greater_than';
          greaterOption.textContent = '>= (at or above)';
          operatorSelect.appendChild(greaterOption);

          const lowerOption = document.createElement('option');
          lowerOption.value = 'equal_or_lower_than';
          lowerOption.textContent = '<= (at or below)';
          operatorSelect.appendChild(lowerOption);

          operatorSelect.value = triggerEntry.operator || 'equal_or_greater_than';
          operatorSelect.addEventListener('change', function onTriggerOperatorChange() {
            triggerEntry.operator = operatorSelect.value;
            updateActionBar();
            updateAnnouncementTriggersErrorBanner();
          });
          operatorCell.appendChild(operatorSelect);
          tableRow.appendChild(operatorCell);

          const thresholdCell = document.createElement('td');
          const thresholdInput = document.createElement('input');
          thresholdInput.type = 'number';
          thresholdInput.className = 'control-input trigger-number-input';
          thresholdInput.min = '-1';
          thresholdInput.max = '1';
          thresholdInput.step = '0.05';
          thresholdInput.value =
            typeof triggerEntry.threshold === 'number' && Number.isFinite(triggerEntry.threshold)
              ? String(triggerEntry.threshold)
              : '';
          thresholdInput.setAttribute('aria-label', 'Trigger threshold');
          thresholdInput.addEventListener('input', function onTriggerThresholdInput() {
            triggerEntry.threshold = thresholdInput.value === '' ? NaN : Number(thresholdInput.value);
            updateActionBar();
            thresholdInput.classList.toggle(
              'invalid',
              Boolean(applicationState.fieldErrors['announcement_trigger_' + triggerIndex + '_threshold']),
            );
            updateAnnouncementTriggersErrorBanner();
          });
          thresholdCell.appendChild(thresholdInput);
          tableRow.appendChild(thresholdCell);

          const debounceCell = document.createElement('td');
          const debounceInput = document.createElement('input');
          debounceInput.type = 'number';
          debounceInput.className = 'control-input trigger-number-input';
          debounceInput.min = '0';
          debounceInput.max = '3600';
          debounceInput.step = '1';
          debounceInput.value =
            typeof triggerEntry.debounce_seconds === 'number' && Number.isFinite(triggerEntry.debounce_seconds)
              ? String(triggerEntry.debounce_seconds)
              : '';
          debounceInput.setAttribute('aria-label', 'Trigger debounce seconds');
          debounceInput.addEventListener('input', function onTriggerDebounceInput() {
            triggerEntry.debounce_seconds = debounceInput.value === '' ? NaN : Number(debounceInput.value);
            updateActionBar();
            debounceInput.classList.toggle(
              'invalid',
              Boolean(applicationState.fieldErrors['announcement_trigger_' + triggerIndex + '_debounce_seconds']),
            );
            updateAnnouncementTriggersErrorBanner();
          });
          debounceCell.appendChild(debounceInput);
          tableRow.appendChild(debounceCell);

          const messageCell = document.createElement('td');
          const messageInput = document.createElement('input');
          messageInput.type = 'text';
          messageInput.className = 'control-input trigger-message-input';
          messageInput.value = triggerEntry.message || '';
          messageInput.placeholder = 'Announcement message';
          messageInput.setAttribute('aria-label', 'Trigger announcement message');
          messageInput.addEventListener('input', function onTriggerMessageInput() {
            triggerEntry.message = messageInput.value;
            updateActionBar();
            messageInput.classList.toggle(
              'invalid',
              Boolean(applicationState.fieldErrors['announcement_trigger_' + triggerIndex + '_message']),
            );
            updateAnnouncementTriggersErrorBanner();
          });
          messageCell.appendChild(messageInput);
          tableRow.appendChild(messageCell);

          const actionsCell = document.createElement('td');
          const removeButton = document.createElement('button');
          removeButton.type = 'button';
          removeButton.className = 'control-button';
          removeButton.textContent = 'Remove';
          removeButton.addEventListener('click', function onRemoveTrigger() {
            draftConfig.announcement_triggers = (draftConfig.announcement_triggers || []).filter(
              function keepOtherTrigger(_entry, entryIndex) {
                return entryIndex !== triggerIndex;
              },
            );
            renderAnnouncementTriggersTable();
            updateActionBar();
            updateAnnouncementTriggersErrorBanner();
          });
          actionsCell.appendChild(removeButton);
          tableRow.appendChild(actionsCell);

          announcementTriggersTableBody.appendChild(tableRow);
        });

        updateActionBar();
        updateAnnouncementTriggersErrorBanner();
      }

      function renderAllSections() {
        sensorsContainer.innerHTML = '';
        thermalContainer.innerHTML = '';
        thresholdsContainer.innerHTML = '';
        notificationsContainer.innerHTML = '';
        advancedContainer.innerHTML = '';

        const sectionContainers = {
          sensors: sensorsContainer,
          thermal: thermalContainer,
          thresholds: thresholdsContainer,
          notifications: notificationsContainer,
          advanced: advancedContainer,
        };

        Object.keys(applicationState.metadata).forEach(function renderMetadataField(fieldKey) {
          const fieldMeta = applicationState.metadata[fieldKey];
          if (fieldMeta.inputType === 'announcement-triggers') {
            return;
          }
          const targetContainer = sectionContainers[fieldMeta.section];
          if (targetContainer) {
            targetContainer.appendChild(renderScalarField(fieldMeta));
          }
        });

        renderRoomsTable();
        renderAnnouncementTriggersTable();
        updateActionBar();
      }

      async function loadSettings() {
        hideErrorBanner();
        clearStatusToast();
        modeBadgeElement.textContent = 'Loading…';

        try {
          const response = await fetch(SETTINGS_ENDPOINT_URL);
          if (!response.ok) {
            throw new Error('HTTP ' + response.status);
          }

          const payload = await response.json();
          applicationState.savedConfig = cloneConfig(payload.config);
          applicationState.draftConfig = cloneConfig(payload.config);
          applicationState.metadata = payload.metadata;
          applicationState.areas = payload.areas || [];
          applicationState.sensors = payload.sensors || [];
          applicationState.inAppContainer = Boolean(payload.inAppContainer);

          modeBadgeElement.textContent = applicationState.inAppContainer
            ? 'Home Assistant Add-on'
            : 'Local Dev (config.json)';

          renderAllSections();
        } catch (error) {
          modeBadgeElement.textContent = 'Unavailable';
          showErrorBanner('Failed to load settings: ' + error.message);
        }
      }

      async function saveSettings() {
        clearStatusToast();
        hideErrorBanner();
        applicationState.isSaving = true;
        updateActionBar();

        try {
          const response = await fetch(SETTINGS_ENDPOINT_URL, {
            method: 'PUT',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(applicationState.draftConfig),
          });

          const payload = await response.json();

          if (!response.ok) {
            throw new Error(payload.error || ('HTTP ' + response.status));
          }

          applicationState.savedConfig = cloneConfig(payload.config);
          applicationState.draftConfig = cloneConfig(payload.config);
          renderAllSections();

          if (payload.reloadMode === 'structural') {
            showStatusToast('success', 'Saved to Home Assistant and re-initialized Home.');
          } else if (payload.reloadMode === 'reactive') {
            showStatusToast(
              'success',
              'Saved and applied live (' + payload.updatedConfigEntities.length + ' config parameter(s) updated).',
            );
          } else if (payload.reloadMode === 'api') {
            showStatusToast('success', 'Saved and applied live.');
          } else {
            showStatusToast('success', 'Settings saved (no changes detected).');
          }
        } catch (error) {
          showStatusToast('error', 'Failed to save settings: ' + error.message);
        } finally {
          applicationState.isSaving = false;
          updateActionBar();
        }
      }

      addAnnouncementTriggerButton.addEventListener('click', function onAddAnnouncementTrigger() {
        const draftConfig = applicationState.draftConfig;
        if (!draftConfig) {
          return;
        }
        const existingIds = new Set(
          (draftConfig.announcement_triggers || []).map(function extractTriggerId(entry) {
            return String(entry.id || '').trim();
          }),
        );
        let suffixNumber = 1;
        while (existingIds.has('custom_trigger_' + suffixNumber)) {
          suffixNumber++;
        }
        if (!Array.isArray(draftConfig.announcement_triggers)) {
          draftConfig.announcement_triggers = [];
        }
        draftConfig.announcement_triggers.push({
          id: 'custom_trigger_' + suffixNumber,
          operator: 'equal_or_greater_than',
          threshold: 0.5,
          debounce_seconds: 60,
          message: '',
        });
        renderAnnouncementTriggersTable();
      });

      discardButton.addEventListener('click', function onDiscardChanges() {
        if (!applicationState.savedConfig) {
          return;
        }
        applicationState.draftConfig = cloneConfig(applicationState.savedConfig);
        clearStatusToast();
        renderAllSections();
      });

      saveButton.addEventListener('click', function onSaveChanges() {
        void saveSettings();
      });

      refreshButton.addEventListener('click', function onRefreshSettings() {
        void loadSettings();
      });

      themeToggleButton.addEventListener('click', function onToggleTheme() {
        window.hauiTheme.toggle();
      });

      void loadSettings();
    })();
  </script>
</body>
</html>
`;
}

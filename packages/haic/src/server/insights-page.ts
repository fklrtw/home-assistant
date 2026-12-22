import {
  renderAppNavigationHtml,
  renderFaviconLinkHtml,
  renderSharedUiStyles,
  renderThemeSyncScript,
} from '@fklrtw/haui';
import {HAIC_NAVIGATION_ITEMS} from './ui-config.js';

/**
 * Render the self-contained HAIC Insights Dashboard HTML page powered by Apache ECharts,
 * live Server-Sent Events updates, and on-demand Home Assistant Recorder history queries.
 *
 * Organized into two clearly separated sections:
 * 1. **Whole-Home Overview** (all rooms & outdoor conditions)
 * 2. **Room Deep-Dive** (single selected room, including a grouped Ventilation Sessions &
 *    Effectiveness sub-section)
 *
 * @param ingressBasePath - Normalized Ingress base path (or `''` for root-relative URLs).
 * @returns Complete HTML document string.
 */
export function renderInsightsPageHtml(ingressBasePath = ''): string {
  const escapedBasePathLiteral = JSON.stringify(ingressBasePath);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>HAIC — Insights</title>
  ${renderFaviconLinkHtml(ingressBasePath)}
  <style>
    ${renderSharedUiStyles()}

    body.insights-page {
      height: 100vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      background-color: var(--background-primary);
      color: var(--text-primary);
    }

    .insights-workspace {
      flex: 1;
      overflow-y: auto;
      position: relative;
    }

    .insights-main {
      width: 100%;
      max-width: 1520px;
      margin: 0 auto;
      padding: 20px 20px 56px;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }

    .outdoor-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px 18px;
      padding: 12px 18px;
      background-color: var(--background-surface);
      border: 1px solid var(--card-border-color);
      border-radius: var(--card-border-radius);
    }

    .outdoor-strip {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px 20px;
      font-size: 13px;
    }

    .outdoor-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--text-secondary);
    }

    .outdoor-chip strong {
      color: var(--text-primary);
      font-weight: 600;
    }

    .room-control-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px 18px;
      padding: 14px 18px;
      background-color: var(--background-surface);
      border: 1px solid var(--accent-primary);
      border-radius: var(--card-border-radius);
    }

    .controls-group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px 18px;
    }

    .control-field {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      color: var(--text-secondary);
    }

    .control-select {
      height: 34px;
      padding: 0 10px;
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      background-color: var(--background-elevated);
      color: var(--text-primary);
      font-size: 13px;
      font-family: inherit;
    }

    .segmented-group {
      display: inline-flex;
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      overflow: hidden;
      background-color: var(--background-elevated);
    }

    .segmented-button {
      height: 34px;
      padding: 0 12px;
      border: none;
      background: transparent;
      color: var(--text-secondary);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: background-color 0.15s ease, color 0.15s ease;
    }

    .segmented-button.active {
      background-color: var(--accent-primary);
      color: #ffffff;
    }

    .section-heading {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px 12px;
      padding-top: 4px;
      border-bottom: 1px solid var(--border-subtle);
      padding-bottom: 8px;
    }

    .section-heading h2 {
      margin: 0;
      font-size: 17px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .section-subtitle {
      font-size: 12px;
      color: var(--text-secondary);
    }

    .insights-grid {
      display: grid;
      grid-template-columns: repeat(12, minmax(0, 1fr));
      gap: 16px;
    }

    .chart-card {
      grid-column: span 6;
      background-color: var(--background-surface);
      border: 1px solid var(--card-border-color);
      border-radius: var(--card-border-radius);
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      min-width: 0;
      position: relative;
    }

    .chart-card.full-width {
      grid-column: span 12;
    }

    .sessions-group-card {
      grid-column: span 12;
      background-color: var(--background-surface);
      border: 1px solid var(--card-border-color);
      border-radius: var(--card-border-radius);
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      min-width: 0;
    }

    .sessions-group-header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border-subtle);
    }

    .sessions-subpanel {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding-top: 6px;
      position: relative;
    }

    .sessions-effectiveness-split {
      display: grid;
      grid-template-columns: minmax(0, 1.3fr) minmax(280px, 0.9fr);
      gap: 16px;
      align-items: start;
    }

    .session-detail-panel {
      border: 1px solid var(--border-subtle);
      border-radius: 10px;
      background-color: var(--background-elevated);
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      font-size: 13px;
    }

    .session-detail-title {
      font-weight: 600;
      font-size: 13px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .session-detail-meta {
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.45;
    }

    .session-metrics-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
    }

    .session-metric-box {
      background-color: var(--background-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }

    .session-metric-label {
      font-size: 11px;
      color: var(--text-secondary);
    }

    .session-metric-delta {
      font-size: 14px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .session-metric-range {
      font-size: 11px;
      color: var(--text-secondary);
    }

    .chart-card-header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .chart-card-title-row {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }

    .chart-card-title {
      font-size: 14px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .chart-card-subtitle {
      font-size: 12px;
      color: var(--text-secondary);
    }

    .chart-header-actions {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .help-anchor {
      position: relative;
      display: inline-flex;
      align-items: center;
    }

    .help-icon-button {
      width: 20px;
      height: 20px;
      border-radius: 50%;
      border: 1px solid var(--border-subtle);
      background-color: var(--background-elevated);
      color: var(--text-secondary);
      font-size: 12px;
      font-weight: 700;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
    }

    .help-icon-button:hover,
    .help-icon-button[aria-expanded="true"] {
      border-color: var(--accent-primary);
      color: var(--accent-primary);
    }

    .help-popover {
      position: absolute;
      top: 26px;
      left: 0;
      width: 310px;
      max-width: 80vw;
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid var(--border-subtle);
      background-color: var(--background-surface);
      color: var(--text-primary);
      box-shadow: var(--shadow-floating);
      font-size: 12px;
      line-height: 1.5;
      z-index: 30;
      display: none;
    }

    .help-popover.open {
      display: block;
    }

    .chart-legend-strip {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px 16px;
      font-size: 11px;
      color: var(--text-secondary);
    }

    .legend-item {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .legend-swatch {
      width: 10px;
      height: 10px;
      border-radius: 3px;
      display: inline-block;
    }

    .chart-container {
      width: 100%;
      height: 320px;
    }

    .chart-container.tall {
      height: 360px;
    }

    .gauges-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(215px, 1fr));
      gap: 12px;
    }

    .room-gauge-card {
      border: 1px solid var(--border-subtle);
      border-radius: 10px;
      padding: 10px 12px 12px;
      background-color: var(--background-elevated);
      cursor: pointer;
      transition: border-color 0.15s ease;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .room-gauge-card.selected {
      border-color: var(--accent-primary);
      box-shadow: 0 0 0 1px var(--accent-primary);
    }

    .room-gauge-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 13px;
      font-weight: 600;
    }

    .room-gauge-canvas {
      width: 100%;
      height: 165px;
    }

    .room-gauge-meta {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 6px;
      font-size: 11px;
      color: var(--text-secondary);
    }

    .pill-badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background-color: var(--badge-background);
      color: var(--badge-text);
    }

    .pill-badge.open {
      background-color: var(--success-background);
      color: var(--success-text);
    }

    .pill-badge.warn {
      background-color: var(--warning-background);
      color: var(--warning-text);
    }

    .pill-badge.danger {
      background-color: var(--danger-background);
      color: var(--danger-text);
    }

    .radar-room-picker {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 12px;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .radar-room-option {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      cursor: pointer;
    }

    .heating-decision-strip {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px 14px;
      padding: 10px 14px;
      margin-bottom: 12px;
      border-radius: 10px;
      background-color: var(--background-primary);
      border: 1px solid var(--border-subtle);
    }

    .heating-pills-group,
    .heating-toggles-group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 12px;
    }

    .heating-toggle-option {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 12px;
      color: var(--text-secondary);
      cursor: pointer;
    }

    .status-banner {
      padding: 10px 14px;
      border-radius: 10px;
      font-size: 13px;
      background-color: var(--danger-background);
      color: var(--danger-text);
      display: none;
    }

    @media (max-width: 980px) {
      .chart-card {
        grid-column: span 12;
      }

      .sessions-effectiveness-split {
        grid-template-columns: 1fr;
      }

      .session-metrics-grid {
        grid-template-columns: 1fr;
      }
    }
  </style>
  ${renderThemeSyncScript({storageKeyPrefix: 'haic'})}
</head>
<body class="insights-page">
  <header class="toolbar">
    <div class="toolbar-title-group">
      ${renderAppNavigationHtml('insights', ingressBasePath, {navigationItems: HAIC_NAVIGATION_ITEMS})}
      <span id="live-connection-badge" class="stats-badge">Connecting…</span>
    </div>
    <div class="toolbar-controls">
      <button id="theme-toggle-button" class="control-button" type="button" title="Switch light or dark theme">
        Theme
      </button>
    </div>
  </header>

  <main class="insights-workspace">
    <div class="insights-main">
      <div id="insights-error-banner" class="status-banner" role="alert"></div>

      <!-- SECTION 1: WHOLE-HOME OVERVIEW -->
      <div class="section-heading">
        <div>
          <h2>Whole-Home Overview</h2>
          <span class="section-subtitle">Live status across all monitored rooms and outdoor conditions</span>
        </div>
        <span id="live-updated-timestamp" class="section-subtitle">Waiting for snapshot…</span>
      </div>

      <section class="outdoor-bar" aria-label="Outdoor conditions">
        <div id="outdoor-summary-strip" class="outdoor-strip">
          <span class="outdoor-chip">Loading outdoor conditions…</span>
        </div>
      </section>

      <section class="insights-grid" aria-label="Whole-home charts">
        <article class="chart-card full-width">
          <div class="chart-card-header">
            <div>
              <div class="chart-card-title-row">
                <span class="chart-card-title">Room Status Gauges</span>
                <span class="help-anchor">
                  <button type="button" class="help-icon-button" aria-expanded="false" aria-label="Help: Room Status Gauges">?</button>
                  <span class="help-popover" role="tooltip">
                    Shows each room's live <strong>Ventilation Necessity</strong> on a <code>-1</code> to <code>+1</code> scale.
                    Negative values (blue) mean keep windows closed; near <code>0</code> (green) is comfortable; positive values (amber/red) mean ventilate now.
                    Click any room card to jump to its Room Deep-Dive below.
                  </span>
                </span>
              </div>
              <div class="chart-card-subtitle">Click any room to inspect it in the Room Deep-Dive section</div>
            </div>
          </div>
          <div id="room-gauges-grid" class="gauges-grid"></div>
        </article>

        <article class="chart-card full-width">
          <div class="chart-card-header">
            <div>
              <div class="chart-card-title-row">
                <span class="chart-card-title">Whole-Home Air Quality Matrix</span>
                <span class="help-anchor">
                  <button type="button" class="help-icon-button" aria-expanded="false" aria-label="Help: Whole-Home Air Quality Matrix">?</button>
                  <span class="help-popover" role="tooltip">
                    Compares every room side-by-side across 6 key metrics. Cell colors run from green (optimal) to red (critical),
                    while labels show exact live values. <strong>Temp Δ</strong> is <em>Current Temperature − Target Temperature (°C)</em>
                    (negative = cooler than target, positive = warmer). <strong>Stale Time</strong> tracks how long since the last qualifying
                    ventilation session (≥ 5 min open) within HAIC's 7-day startup window.
                  </span>
                </span>
              </div>
              <div class="chart-card-subtitle">Normalized severity across all monitored rooms</div>
            </div>
          </div>
          <div id="chart-whole-home-matrix" class="chart-container"></div>
        </article>

        <article class="chart-card">
          <div class="chart-card-header">
            <div>
              <div class="chart-card-title-row">
                <span class="chart-card-title">Building Physics Scatter</span>
                <span class="help-anchor">
                  <button type="button" class="help-icon-button" aria-expanded="false" aria-label="Help: Building Physics Scatter">?</button>
                  <span class="help-popover" role="tooltip">
                    <strong>Condensation mode:</strong> plots each room's Dew Point against its Outer Wall Inner Surface Temperature.
                    Rooms below the red <code>Wall = Dew Point</code> line are actively condensing moisture (high mold risk);
                    keep rooms in the green <code>&gt; 3 °C</code> safety zone.<br/><br/>
                    <strong>Indoor vs. Outdoor mode:</strong> compares indoor Temperature &amp; Absolute Humidity against outdoor air.
                    Rooms above the blue outdoor AH line will dry out when ventilated; rooms below it would gain moisture.
                  </span>
                </span>
              </div>
              <div id="physics-subtitle" class="chart-card-subtitle">Condensation safety margin (Wall Surface vs. Dew Point)</div>
            </div>
            <div class="chart-header-actions">
              <div class="segmented-group" role="group" aria-label="Physics scatter mode">
                <button type="button" class="segmented-button active" data-physics-mode="condensation">Condensation</button>
                <button type="button" class="segmented-button" data-physics-mode="moisture">Indoor vs. Outdoor</button>
              </div>
            </div>
          </div>
          <div id="physics-legend-strip" class="chart-legend-strip"></div>
          <div id="chart-building-physics" class="chart-container"></div>
        </article>

        <article class="chart-card">
          <div class="chart-card-header">
            <div>
              <div class="chart-card-title-row">
                <span class="chart-card-title">Multi-Room Radar Comparison</span>
                <span class="help-anchor">
                  <button type="button" class="help-icon-button" aria-expanded="false" aria-label="Help: Multi-Room Radar Comparison">?</button>
                  <span class="help-popover" role="tooltip">
                    Overlays up to several rooms on 6 normalized axes so you can spot why rooms differ—for example,
                    high <strong>CO₂</strong> in occupied offices/bedrooms versus high <strong>Humidity / Mold Risk</strong> in bathrooms.
                  </span>
                </span>
              </div>
              <div class="chart-card-subtitle">Compare air-quality profiles across selected rooms</div>
            </div>
          </div>
          <div id="radar-room-picker" class="radar-room-picker"></div>
          <div id="chart-room-radar" class="chart-container"></div>
        </article>

        <article class="chart-card full-width">
          <div class="chart-card-header">
            <div>
              <div class="chart-card-title-row">
                <span class="chart-card-title">Window &amp; Ventilation Timeline</span>
                <span class="help-anchor">
                  <button type="button" class="help-icon-button" aria-expanded="false" aria-label="Help: Window & Ventilation Timeline">?</button>
                  <span class="help-popover" role="tooltip">
                    Shows recorded open-window intervals across all rooms. HAIC requires a window to stay open at least
                    <strong>5 minutes</strong> to reset <em>Time Since Last Ventilation</em>; shorter openings appear muted
                    so you can tell brief door/window checks apart from full ventilations.
                  </span>
                </span>
              </div>
              <div class="chart-card-subtitle">All recorded open-window events across every room</div>
            </div>
            <div class="chart-legend-strip">
              <span class="legend-item"><span class="legend-swatch" style="background:#03a9f4"></span>Full ventilation (≥ 5 min)</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#9e9e9e"></span>Brief opening (&lt; 5 min)</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#43a047"></span>Currently open</span>
            </div>
          </div>
          <div id="chart-ventilation-gantt" class="chart-container"></div>
        </article>

        <article class="chart-card full-width">
          <div class="chart-card-header">
            <div>
              <div class="chart-card-title-row">
                <span class="chart-card-title">Heating &amp; Pre-Heat Schedule (Next 12h)</span>
                <span class="help-anchor">
                  <button type="button" class="help-icon-button" aria-expanded="false" aria-label="Help: Heating & Pre-Heat Schedule">?</button>
                  <span class="help-popover" role="tooltip">
                    Projects each room's active heating schedule, upcoming alarm pre-heat window, and any active
                    1-hour manual override over the next 12 hours, with the next alarm time marked across all rooms.
                  </span>
                </span>
              </div>
              <div class="chart-card-subtitle">Upcoming heating schedules, alarm pre-heat windows, and manual overrides</div>
            </div>
            <div class="chart-legend-strip">
              <span class="legend-item"><span class="legend-swatch" style="background:#fb8c00"></span>Schedule ON</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#8e24aa"></span>Alarm Pre-heat</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#ec407a"></span>Bridged (≤1h)</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#78909c"></span>Manual Override</span>
            </div>
          </div>
          <div id="chart-heating-gantt" class="chart-container"></div>
        </article>
      </section>

      <!-- SECTION 2: ROOM DEEP-DIVE -->
      <div id="room-deep-dive-section" class="section-heading">
        <div>
          <h2>Room Deep-Dive</h2>
          <span class="section-subtitle">Detailed live driver breakdown and Home Assistant Recorder history for a single room</span>
        </div>
        <span id="history-status-label" class="section-subtitle">Loading history…</span>
      </div>

      <section class="room-control-bar" aria-label="Room deep-dive controls">
        <div class="controls-group">
          <label class="control-field" for="selected-room-select">
            <span>Selected Room</span>
            <select id="selected-room-select" class="control-select"></select>
          </label>
          <div class="control-field">
            <span>History Window</span>
            <div class="segmented-group" role="group" aria-label="History window">
              <button type="button" class="segmented-button active" data-history-hours="24">24h</button>
              <button type="button" class="segmented-button" data-history-hours="72">3d</button>
              <button type="button" class="segmented-button" data-history-hours="168">7d</button>
            </div>
          </div>
        </div>
      </section>

      <section class="insights-grid" aria-label="Room-specific charts">
        <article class="chart-card">
          <div class="chart-card-header">
            <div>
              <div class="chart-card-title-row">
                <span class="chart-card-title">Ventilation Necessity Breakdown (Live)</span>
                <span class="help-anchor">
                  <button type="button" class="help-icon-button" aria-expanded="false" aria-label="Help: Ventilation Necessity Breakdown">?</button>
                  <span class="help-popover" role="tooltip">
                    Explains the selected room's current Ventilation Necessity score. Orange bars to the right push
                    <strong>toward opening</strong> (CO₂, humidity, mold risk, stale air); blue bars to the left push
                    <strong>toward keeping closed</strong> (bad weather, humid outdoor air, open-time limit).
                  </span>
                </span>
              </div>
              <div id="breakdown-subtitle" class="chart-card-subtitle">Positive drivers vs. negative inhibitors</div>
            </div>
            <span id="breakdown-score-badge" class="pill-badge">—</span>
          </div>
          <div id="chart-necessity-breakdown" class="chart-container"></div>
        </article>

        <article class="chart-card">
          <div class="chart-card-header">
            <div>
              <div class="chart-card-title-row">
                <span class="chart-card-title">Necessity Drivers Over Time</span>
                <span class="help-anchor">
                  <button type="button" class="help-icon-button" aria-expanded="false" aria-label="Help: Necessity Drivers Over Time">?</button>
                  <span class="help-popover" role="tooltip">
                    Shows how each sub-factor contributed to this room's Ventilation Necessity over the chosen history window,
                    making it easy to see whether CO₂ or humidity dominates at different times of day.
                  </span>
                </span>
              </div>
              <div class="chart-card-subtitle">Stacked sub-factor contributions over the selected window</div>
            </div>
          </div>
          <div id="chart-necessity-drivers-history" class="chart-container"></div>
        </article>

        <article class="sessions-group-card">
          <div class="sessions-group-header">
            <div>
              <div class="chart-card-title-row">
                <span class="chart-card-title">Ventilation Sessions &amp; Effectiveness</span>
                <span class="help-anchor">
                  <button type="button" class="help-icon-button" aria-expanded="false" aria-label="Help: Ventilation Sessions & Effectiveness">?</button>
                  <span class="help-popover" role="tooltip">
                    Pairs the room's sensor timeline (green bands = open windows) with measured before/after changes for every
                    ventilation session. Select a session in the dropdown or click a scatter dot to highlight that exact session
                    on the timeline and inspect its CO₂, humidity, and temperature deltas.
                  </span>
                </span>
              </div>
              <div class="chart-card-subtitle">Inspect how open-window sessions affected CO₂, humidity, and temperature</div>
            </div>
            <div class="chart-header-actions">
              <label class="control-field" for="effectiveness-session-select">
                <span>Session</span>
                <select id="effectiveness-session-select" class="control-select">
                  <option value="">All sessions</option>
                </select>
              </label>
            </div>
          </div>

          <div class="sessions-subpanel">
            <div class="chart-card-subtitle">Multi-Axis Room Timeline (shaded bands = open windows; amber highlight = selected session)</div>
            <div id="chart-history-timeline" class="chart-container tall"></div>
          </div>

          <div class="sessions-effectiveness-split">
            <div class="sessions-subpanel">
              <div class="chart-card-header">
                <div class="chart-card-subtitle">Session Duration vs. Measured Change (click a dot to inspect)</div>
                <select id="effectiveness-metric-select" class="control-select" aria-label="Effectiveness metric">
                  <option value="carbonDioxideDelta">Δ CO₂ (ppm)</option>
                  <option value="absoluteHumidityDelta">Δ Absolute Humidity (g/m³)</option>
                  <option value="temperatureDelta">Δ Temperature (°C)</option>
                </select>
              </div>
              <div id="chart-ventilation-effectiveness" class="chart-container"></div>
            </div>
            <div id="effectiveness-session-detail" class="session-detail-panel">
              <div class="session-detail-title">
                <span>Session Inspector</span>
                <span class="pill-badge">Select a session</span>
              </div>
              <div class="session-detail-meta">
                Choose a ventilation session from the dropdown or click any dot on the Effectiveness chart to view exact before/after sensor deltas and highlight it on the timeline.
              </div>
            </div>
          </div>
        </article>

        <article class="chart-card full-width">
          <div class="chart-card-header">
            <div>
              <div class="chart-card-title-row">
                <span class="chart-card-title">Heating &amp; Pre-Heating Timeline</span>
                <span class="help-anchor">
                  <button type="button" class="help-icon-button" aria-expanded="false" aria-label="Help: Heating & Pre-Heating Timeline">?</button>
                  <span class="help-popover" role="tooltip">
                    Correlates measured room temperature and setpoint against heating schedule bands, alarm pre-heat
                    windows, manual overrides, and the thermostat's actual preset &amp; active heating state (bottom lane),
                    extending 6 hours ahead to preview upcoming schedule and alarm pre-heat windows.
                  </span>
                </span>
              </div>
              <div class="chart-card-subtitle">Temperature curves, schedule &amp; pre-heat bands, and thermostat preset state</div>
            </div>
            <div class="chart-legend-strip">
              <span class="legend-item"><span class="legend-swatch" style="background:rgba(251,140,0,0.45)"></span>Schedule</span>
              <span class="legend-item"><span class="legend-swatch" style="background:rgba(142,36,170,0.45)"></span>Pre-heat</span>
              <span class="legend-item"><span class="legend-swatch" style="background:rgba(236,64,122,0.45)"></span>Bridged (≤1h)</span>
              <span class="legend-item"><span class="legend-swatch" style="background:rgba(120,144,156,0.45)"></span>Override</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#e53935"></span>Heating active</span>
            </div>
          </div>
          <div class="heating-decision-strip">
            <div id="heating-decision-strip" class="heating-pills-group">
              <span class="pill-badge">Loading heating status…</span>
            </div>
            <div class="heating-toggles-group">
              <label class="heating-toggle-option">
                <input type="checkbox" id="heating-toggle-outdoor" checked />
                <span>Outdoor Temp</span>
              </label>
              <label class="heating-toggle-option">
                <input type="checkbox" id="heating-toggle-windows" checked />
                <span>Open Windows</span>
              </label>
            </div>
          </div>
          <div id="chart-heating-timeline" class="chart-container tall"></div>
        </article>

        <article class="chart-card full-width">
          <div class="chart-card-header">
            <div>
              <div class="chart-card-title-row">
                <span class="chart-card-title">Hour-of-Day × Day-of-Week Heatmap</span>
                <span class="help-anchor">
                  <button type="button" class="help-icon-button" aria-expanded="false" aria-label="Help: Hour-of-Day × Day-of-Week Heatmap">?</button>
                  <span class="help-popover" role="tooltip">
                    Averages the selected metric for each hour (<code>00:00</code>–<code>23:00</code>) and weekday (<code>Mon</code>–<code>Sun</code>)
                    over the loaded history window. Useful for spotting recurring daily peaks (e.g. overnight bedroom CO₂ or morning showers)
                    to tune your Home Assistant heating and ventilation schedules. Tip: select <strong>7d</strong> to populate all weekdays.
                  </span>
                </span>
              </div>
              <div id="heatmap-subtitle" class="chart-card-subtitle">Recurring daily and weekly patterns for schedule tuning</div>
            </div>
            <select id="heatmap-metric-select" class="control-select" aria-label="Heatmap metric">
              <option value="ventilationNecessity">Ventilation Necessity</option>
              <option value="carbonDioxide">CO₂ (ppm)</option>
              <option value="relativeHumidity">Relative Humidity (%)</option>
            </select>
          </div>
          <div id="chart-hourly-heatmap" class="chart-container"></div>
        </article>
      </section>
    </div>
  </main>

  <script src="${ingressBasePath}/registry/dependency-graph/echarts.min.js"></script>
  <script>
    (function initializeHaicInsightsPage() {
      const INGRESS_BASE_PATH = ${escapedBasePathLiteral};

      let currentLiveSnapshot = null;
      let currentHistoryPayload = null;
      let selectedAreaId = null;
      let selectedHistoryHours = 24;
      let selectedPhysicsMode = 'condensation';
      let selectedRadarAreaIds = [];
      let selectedSessionIndex = null;
      let liveRefreshDebounceTimer = null;
      let eventSourceInstance = null;
      let activeHistoryAbortController = null;

      const chartInstances = new Map();
      const gaugeChartInstances = new Map();

      const errorBannerElement = document.getElementById('insights-error-banner');
      const connectionBadgeElement = document.getElementById('live-connection-badge');
      const liveTimestampElement = document.getElementById('live-updated-timestamp');
      const historyStatusElement = document.getElementById('history-status-label');
      const outdoorStripElement = document.getElementById('outdoor-summary-strip');
      const roomSelectElement = document.getElementById('selected-room-select');
      const gaugesGridElement = document.getElementById('room-gauges-grid');
      const radarPickerElement = document.getElementById('radar-room-picker');
      const effectivenessSessionSelect = document.getElementById('effectiveness-session-select');
      const effectivenessMetricSelect = document.getElementById('effectiveness-metric-select');
      const effectivenessDetailElement = document.getElementById('effectiveness-session-detail');
      const heatmapMetricSelect = document.getElementById('heatmap-metric-select');
      const heatmapSubtitleElement = document.getElementById('heatmap-subtitle');
      const physicsSubtitleElement = document.getElementById('physics-subtitle');
      const physicsLegendStripElement = document.getElementById('physics-legend-strip');
      const heatingDecisionStripElement = document.getElementById('heating-decision-strip');
      const heatingToggleOutdoor = document.getElementById('heating-toggle-outdoor');
      const heatingToggleWindows = document.getElementById('heating-toggle-windows');
      const themeToggleButton = document.getElementById('theme-toggle-button');

      function getThemeColors() {
        const computedStyle = window.getComputedStyle(document.documentElement);
        return {
          textPrimary: computedStyle.getPropertyValue('--text-primary').trim() || '#212121',
          textSecondary: computedStyle.getPropertyValue('--text-secondary').trim() || '#727272',
          borderSubtle: computedStyle.getPropertyValue('--border-subtle').trim() || '#e0e0e0',
          surfaceBackground: computedStyle.getPropertyValue('--background-surface').trim() || '#ffffff',
          elevatedBackground: computedStyle.getPropertyValue('--background-elevated').trim() || '#f5f5f5',
          accentPrimary: computedStyle.getPropertyValue('--accent-primary').trim() || '#03a9f4',
        };
      }

      function showErrorBanner(message) {
        errorBannerElement.textContent = message;
        errorBannerElement.style.display = 'block';
      }

      function clearErrorBanner() {
        errorBannerElement.style.display = 'none';
      }

      function getOrCreateChart(containerId) {
        const existingInstance = chartInstances.get(containerId);
        if (existingInstance) {
          return existingInstance;
        }
        const element = document.getElementById(containerId);
        if (!element || typeof window.echarts === 'undefined') {
          return null;
        }
        const chartInstance = window.echarts.init(element);
        chartInstances.set(containerId, chartInstance);
        return chartInstance;
      }

      function formatValue(value, unit, digits) {
        if (value === null || typeof value !== 'number' || Number.isNaN(value)) {
          return '—';
        }
        const precision = typeof digits === 'number' ? digits : 1;
        return value.toFixed(precision) + (unit ? ' ' + unit : '');
      }

      function formatDurationMinutes(minutes) {
        if (minutes === null || typeof minutes !== 'number' || Number.isNaN(minutes)) {
          return '—';
        }
        if (minutes < 60) {
          return Math.round(minutes) + 'm';
        }
        const hours = minutes / 60;
        if (hours < 24) {
          return hours.toFixed(1) + 'h';
        }
        const days = Math.floor(hours / 24);
        const remainingHours = Math.round(hours % 24);
        return days + 'd ' + remainingHours + 'h';
      }

      function buildMidnightMarkLines(startMs, endMs, themeColors) {
        if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
          return [];
        }
        const midnightLines = [];
        const cursorDate = new Date(startMs);
        cursorDate.setHours(24, 0, 0, 0);
        while (cursorDate.getTime() < endMs) {
          const midnightMs = cursorDate.getTime();
          const dateLabel = cursorDate.toLocaleDateString([], {month: 'short', day: 'numeric'});
          midnightLines.push({
            xAxis: midnightMs,
            lineStyle: {
              type: 'dashed',
              color: themeColors.textSecondary,
              width: 1,
              opacity: 0.55,
            },
            label: {
              show: true,
              position: 'insideEndTop',
              formatter: dateLabel,
              color: themeColors.textSecondary,
              fontSize: 11,
            },
          });
          cursorDate.setDate(cursorDate.getDate() + 1);
        }
        return midnightLines;
      }

      function closeAllHelpPopovers(exceptButton) {
        document.querySelectorAll('.help-popover.open').forEach(function (popoverElement) {
          const anchor = popoverElement.closest('.help-anchor');
          const button = anchor ? anchor.querySelector('.help-icon-button') : null;
          if (!exceptButton || button !== exceptButton) {
            popoverElement.classList.remove('open');
            if (button) {
              button.setAttribute('aria-expanded', 'false');
            }
          }
        });
      }

      document.querySelectorAll('.help-icon-button').forEach(function (buttonElement) {
        buttonElement.addEventListener('click', function (clickEvent) {
          clickEvent.stopPropagation();
          const anchor = buttonElement.closest('.help-anchor');
          const popoverElement = anchor ? anchor.querySelector('.help-popover') : null;
          if (!popoverElement) {
            return;
          }
          const willOpen = !popoverElement.classList.contains('open');
          closeAllHelpPopovers(buttonElement);
          popoverElement.classList.toggle('open', willOpen);
          buttonElement.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        });
      });

      document.addEventListener('click', function () {
        closeAllHelpPopovers(null);
      });

      document.addEventListener('keydown', function (keyboardEvent) {
        if (keyboardEvent.key === 'Escape') {
          closeAllHelpPopovers(null);
        }
      });

      function renderOutdoorSummary(snapshot) {
        const outdoor = snapshot.outdoor;
        const chips = [
          {label: 'Outdoor Temp', value: formatValue(outdoor.temperature, '°C', 1)},
          {label: 'Rel. Humidity', value: formatValue(outdoor.relativeHumidity, '%', 0)},
          {label: 'Abs. Humidity', value: formatValue(outdoor.absoluteHumidity, 'g/m³', 1)},
          {label: 'Dew Point', value: formatValue(outdoor.dewPointTemperature, '°C', 1)},
          {label: 'Weather', value: outdoor.weatherState || '—'},
        ];
        if (outdoor.airQualityIndex !== null) {
          chips.push({label: 'AQI', value: formatValue(outdoor.airQualityIndex, '', 0)});
        }
        outdoorStripElement.innerHTML = chips
          .map(function (chip) {
            return '<span class="outdoor-chip"><span>' + chip.label + ':</span><strong>' + chip.value + '</strong></span>';
          })
          .join('');
      }

      function syncRoomControls(snapshot) {
        const areas = snapshot.areas;
        if (areas.length === 0) {
          roomSelectElement.innerHTML = '<option value="">No rooms available</option>';
          selectedAreaId = null;
          return;
        }

        const existingSelectionValid = areas.some(function (area) {
          return area.areaId === selectedAreaId;
        });

        if (!existingSelectionValid) {
          let highestArea = areas[0];
          for (let index = 1; index < areas.length; index++) {
            const candidateArea = areas[index];
            const currentBestScore = highestArea.ventilationNecessity ?? -2;
            const candidateScore = candidateArea.ventilationNecessity ?? -2;
            if (candidateScore > currentBestScore) {
              highestArea = candidateArea;
            }
          }
          selectedAreaId = highestArea.areaId;
        }

        roomSelectElement.innerHTML = areas
          .map(function (area) {
            const selectedAttribute = area.areaId === selectedAreaId ? ' selected' : '';
            return '<option value="' + area.areaId + '"' + selectedAttribute + '>' + area.areaName + '</option>';
          })
          .join('');

        if (selectedRadarAreaIds.length === 0) {
          selectedRadarAreaIds = areas.slice(0, 4).map(function (area) {
            return area.areaId;
          });
        } else {
          selectedRadarAreaIds = selectedRadarAreaIds.filter(function (areaId) {
            return areas.some(function (area) {
              return area.areaId === areaId;
            });
          });
        }

        radarPickerElement.innerHTML = areas
          .map(function (area) {
            const checkedAttribute = selectedRadarAreaIds.includes(area.areaId) ? ' checked' : '';
            return (
              '<label class="radar-room-option">' +
              '<input type="checkbox" value="' + area.areaId + '"' + checkedAttribute + ' />' +
              '<span>' + area.areaName + '</span>' +
              '</label>'
            );
          })
          .join('');
      }

      function renderRoomGauges(snapshot) {
        const themeColors = getThemeColors();
        const activeAreaIds = new Set();

        for (let index = 0; index < snapshot.areas.length; index++) {
          const area = snapshot.areas[index];
          activeAreaIds.add(area.areaId);

          let cardElement = document.getElementById('gauge-card-' + area.areaId);
          if (!cardElement) {
            cardElement = document.createElement('div');
            cardElement.id = 'gauge-card-' + area.areaId;
            cardElement.className = 'room-gauge-card';
            cardElement.innerHTML =
              '<div class="room-gauge-header">' +
              '<span class="room-gauge-name"></span>' +
              '<span class="pill-badge room-gauge-window"></span>' +
              '</div>' +
              '<div class="room-gauge-canvas" id="gauge-canvas-' + area.areaId + '"></div>' +
              '<div class="room-gauge-meta">' +
              '<span class="room-gauge-mold"></span>' +
              '<span class="room-gauge-climate"></span>' +
              '</div>';
            cardElement.addEventListener('click', function () {
              const deepDiveSection = document.getElementById('room-deep-dive-section');
              if (selectedAreaId !== area.areaId) {
                selectedAreaId = area.areaId;
                roomSelectElement.value = area.areaId;
                renderAllLiveCharts();
                loadSelectedAreaHistory();
              }
              if (deepDiveSection) {
                deepDiveSection.scrollIntoView({behavior: 'smooth', block: 'start'});
              }
            });
            gaugesGridElement.appendChild(cardElement);
          }

          cardElement.classList.toggle('selected', area.areaId === selectedAreaId);
          cardElement.querySelector('.room-gauge-name').textContent = area.areaName;

          const windowBadge = cardElement.querySelector('.room-gauge-window');
          windowBadge.textContent = area.isVentilating ? 'Open' : 'Closed';
          windowBadge.className = 'pill-badge room-gauge-window' + (area.isVentilating ? ' open' : '');

          const moldRiskText = area.moldRisk === null ? 'Mold: —' : 'Mold: ' + (area.moldRisk * 100).toFixed(0) + '%';
          cardElement.querySelector('.room-gauge-mold').textContent = moldRiskText;
          cardElement.querySelector('.room-gauge-climate').textContent =
            formatValue(area.temperature, '°C', 1) + ' · ' + formatValue(area.relativeHumidity, '%', 0);

          const canvasElement = document.getElementById('gauge-canvas-' + area.areaId);
          let gaugeInstance = gaugeChartInstances.get(area.areaId);
          if (!gaugeInstance && canvasElement && typeof window.echarts !== 'undefined') {
            gaugeInstance = window.echarts.init(canvasElement);
            gaugeChartInstances.set(area.areaId, gaugeInstance);
          }

          if (gaugeInstance) {
            const necessityValue = area.ventilationNecessity ?? 0;
            gaugeInstance.setOption({
              animation: false,
              series: [
                {
                  type: 'gauge',
                  min: -1,
                  max: 1,
                  startAngle: 205,
                  endAngle: -25,
                  radius: '92%',
                  center: ['50%', '58%'],
                  axisLine: {
                    lineStyle: {
                      width: 10,
                      color: [
                        [0.35, '#0288d1'],
                        [0.65, '#43a047'],
                        [0.85, '#fb8c00'],
                        [1, '#e53935'],
                      ],
                    },
                  },
                  pointer: {
                    width: 4,
                    length: '55%',
                  },
                  axisTick: {show: false},
                  splitLine: {length: 6, lineStyle: {color: themeColors.borderSubtle}},
                  axisLabel: {
                    distance: 12,
                    fontSize: 10,
                    color: themeColors.textSecondary,
                    formatter: function (value) {
                      if (value === -1 || value === 0 || value === 1) {
                        return String(value);
                      }
                      return '';
                    },
                  },
                  detail: {
                    valueAnimation: false,
                    fontSize: 18,
                    fontWeight: 600,
                    color: themeColors.textPrimary,
                    offsetCenter: [0, '42%'],
                    formatter: function (value) {
                      return area.ventilationNecessity === null ? '—' : value.toFixed(2);
                    },
                  },
                  data: [{value: necessityValue}],
                },
              ],
            });
          }
        }

        for (const [areaId, gaugeInstance] of gaugeChartInstances.entries()) {
          if (!activeAreaIds.has(areaId)) {
            gaugeInstance.dispose();
            gaugeChartInstances.delete(areaId);
            const staleCard = document.getElementById('gauge-card-' + areaId);
            if (staleCard) {
              staleCard.remove();
            }
          }
        }
      }

      function renderWholeHomeMatrix(snapshot) {
        const chartInstance = getOrCreateChart('chart-whole-home-matrix');
        if (!chartInstance) {
          return;
        }
        const themeColors = getThemeColors();
        const metricColumns = ['Necessity', 'CO₂', 'Humidity', 'Mold Risk', 'Temp Δ', 'Stale Time'];
        const areas = snapshot.areas;
        const areaNames = areas.map(function (area) {
          return area.areaName;
        });

        const matrixData = [];
        const thresholds = snapshot.thresholds;

        for (let rowIndex = 0; rowIndex < areas.length; rowIndex++) {
          const area = areas[rowIndex];
          const normalizedValues = [
            area.ventilationNecessity === null ? null : Math.max(0, Math.min(1, (area.ventilationNecessity + 1) / 2)),
            area.carbonDioxide === null
              ? null
              : Math.max(0, Math.min(1, (area.carbonDioxide - 400) / Math.max(200, thresholds.carbonDioxideCritical - 400))),
            area.relativeHumidity === null
              ? null
              : Math.max(0, Math.min(1, (area.relativeHumidity - 30) / Math.max(15, thresholds.relativeHumidityCritical - 30))),
            area.moldRisk === null ? null : Math.max(0, Math.min(1, area.moldRisk)),
            area.temperature === null || area.targetTemperature === null
              ? null
              : Math.max(0, Math.min(1, Math.abs(area.temperature - area.targetTemperature) / 5)),
            area.minutesSinceLastVentilation === null
              ? null
              : Math.max(0, Math.min(1, area.minutesSinceLastVentilation / 360)),
          ];

          const rawLabels = [
            formatValue(area.ventilationNecessity, '', 2),
            formatValue(area.carbonDioxide, 'ppm', 0),
            formatValue(area.relativeHumidity, '%', 0),
            area.moldRisk === null ? '—' : (area.moldRisk * 100).toFixed(0) + '%',
            area.temperature === null || area.targetTemperature === null
              ? '—'
              : formatValue(area.temperature - area.targetTemperature, '°C', 1),
            formatDurationMinutes(area.minutesSinceLastVentilation),
          ];

          const targetTemperatureLabel =
            area.targetTemperature !== null ? area.targetTemperature.toFixed(1) + ' °C' : '—';

          for (let columnIndex = 0; columnIndex < metricColumns.length; columnIndex++) {
            const normalizedValue = normalizedValues[columnIndex];
            if (normalizedValue !== null) {
              matrixData.push({
                value: [columnIndex, rowIndex, Number(normalizedValue.toFixed(2))],
                rawLabel: rawLabels[columnIndex],
                targetTemperatureLabel: targetTemperatureLabel,
              });
            }
          }
        }

        chartInstance.setOption({
          animation: false,
          tooltip: {
            position: 'top',
            formatter: function (params) {
              const areaName = areaNames[params.value[1]] || '';
              const columnIndex = params.value[0];
              const metricName = metricColumns[columnIndex] || '';
              if (columnIndex === 4) {
                return (
                  areaName + '<br/>Temp Δ (vs. target ' + params.data.targetTemperatureLabel + '): <strong>' +
                  params.data.rawLabel + '</strong>'
                );
              }
              return areaName + '<br/>' + metricName + ': <strong>' + params.data.rawLabel + '</strong>';
            },
          },
          grid: {top: 16, right: 24, bottom: 32, left: 120},
          xAxis: {
            type: 'category',
            data: metricColumns,
            axisLabel: {color: themeColors.textSecondary},
            splitArea: {show: true},
          },
          yAxis: {
            type: 'category',
            data: areaNames,
            axisLabel: {color: themeColors.textPrimary},
            splitArea: {show: true},
          },
          visualMap: {
            min: 0,
            max: 1,
            calculable: false,
            show: false,
            inRange: {
              color: ['#2e7d32', '#fbc02d', '#f57c00', '#d32f2f'],
            },
          },
          series: [
            {
              type: 'heatmap',
              data: matrixData,
              label: {
                show: true,
                color: '#ffffff',
                fontSize: 11,
                formatter: function (params) {
                  return params.data.rawLabel;
                },
              },
            },
          ],
        });
      }

      function renderNecessityBreakdown(snapshot) {
        const chartInstance = getOrCreateChart('chart-necessity-breakdown');
        if (!chartInstance) {
          return;
        }
        const themeColors = getThemeColors();
        const selectedArea = snapshot.areas.find(function (area) {
          return area.areaId === selectedAreaId;
        });

        const scoreBadge = document.getElementById('breakdown-score-badge');
        const subtitleElement = document.getElementById('breakdown-subtitle');

        if (!selectedArea) {
          scoreBadge.textContent = '—';
          chartInstance.clear();
          return;
        }

        subtitleElement.textContent = selectedArea.areaName + ' — positive drivers vs. negative inhibitors';
        scoreBadge.textContent = 'Score: ' + formatValue(selectedArea.ventilationNecessity, '', 2);

        const factors = selectedArea.necessityFactors.slice().sort(function (firstFactor, secondFactor) {
          return (firstFactor.value ?? 0) - (secondFactor.value ?? 0);
        });

        chartInstance.setOption({
          animation: false,
          tooltip: {
            trigger: 'axis',
            axisPointer: {type: 'shadow'},
          },
          grid: {top: 16, right: 32, bottom: 28, left: 155},
          xAxis: {
            type: 'value',
            min: -1,
            max: 1,
            axisLabel: {color: themeColors.textSecondary},
            splitLine: {lineStyle: {color: themeColors.borderSubtle}},
          },
          yAxis: {
            type: 'category',
            data: factors.map(function (factor) {
              return factor.label;
            }),
            axisLabel: {color: themeColors.textPrimary, fontSize: 12},
          },
          series: [
            {
              type: 'bar',
              data: factors.map(function (factor) {
                const factorValue = factor.value ?? 0;
                return {
                  value: factorValue,
                  itemStyle: {
                    color: factorValue >= 0 ? '#ef6c00' : '#0288d1',
                    borderRadius: factorValue >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4],
                  },
                };
              }),
              label: {
                show: true,
                position: 'outside',
                color: themeColors.textPrimary,
                formatter: function (params) {
                  return typeof params.value === 'number' ? params.value.toFixed(2) : '—';
                },
              },
            },
          ],
        });
      }

      function renderBuildingPhysicsScatter(snapshot) {
        const chartInstance = getOrCreateChart('chart-building-physics');
        if (!chartInstance) {
          return;
        }
        const themeColors = getThemeColors();

        if (selectedPhysicsMode === 'condensation') {
          physicsSubtitleElement.textContent = 'Condensation safety margin (Wall Surface vs. Dew Point)';
          physicsLegendStripElement.innerHTML =
            '<span class="legend-item"><span class="legend-swatch" style="background:#43a047"></span>Safe (&gt; 3 °C margin)</span>' +
            '<span class="legend-item"><span class="legend-swatch" style="background:#fb8c00"></span>Watch (1–3 °C margin)</span>' +
            '<span class="legend-item"><span class="legend-swatch" style="background:#e53935"></span>Risk (≤ 1 °C or condensing)</span>';

          const validAreas = snapshot.areas.filter(function (area) {
            return area.dewPointTemperature !== null && area.wallSurfaceTemperature !== null;
          });

          const scatterPoints = validAreas.map(function (area) {
            return {
              name: area.areaName,
              value: [area.dewPointTemperature, area.wallSurfaceTemperature, area.condensationMargin ?? 0],
            };
          });

          const allCoordinates = validAreas.flatMap(function (area) {
            return [area.dewPointTemperature, area.wallSurfaceTemperature];
          });
          const minBound = allCoordinates.length > 0 ? Math.floor(Math.min.apply(null, allCoordinates) - 2) : 0;
          const maxBound = allCoordinates.length > 0 ? Math.ceil(Math.max.apply(null, allCoordinates) + 2) : 25;

          chartInstance.setOption({
            animation: false,
            tooltip: {
              formatter: function (params) {
                const margin = params.value[2];
                const statusLabel = margin <= 1 ? 'Condensation Risk' : margin <= 3 ? 'Watch Margin' : 'Safe Margin';
                return (
                  '<strong>' + params.name + '</strong> (' + statusLabel + ')<br/>' +
                  'Dew Point: ' + params.value[0].toFixed(1) + ' °C<br/>' +
                  'Wall Surface: ' + params.value[1].toFixed(1) + ' °C<br/>' +
                  'Margin: <strong>' + margin.toFixed(2) + ' °C</strong>'
                );
              },
            },
            grid: {top: 28, right: 28, bottom: 44, left: 56},
            xAxis: {
              type: 'value',
              min: minBound,
              max: maxBound,
              name: 'Dew Point (°C)',
              nameLocation: 'middle',
              nameGap: 26,
              axisLabel: {color: themeColors.textSecondary},
              nameTextStyle: {color: themeColors.textSecondary},
              splitLine: {lineStyle: {color: themeColors.borderSubtle}},
            },
            yAxis: {
              type: 'value',
              min: minBound,
              max: maxBound,
              name: 'Wall Surface (°C)',
              axisLabel: {color: themeColors.textSecondary},
              nameTextStyle: {color: themeColors.textSecondary},
              splitLine: {lineStyle: {color: themeColors.borderSubtle}},
            },
            series: [
              {
                type: 'scatter',
                symbolSize: 16,
                data: scatterPoints,
                itemStyle: {
                  color: function (params) {
                    const margin = params.value[2];
                    if (margin <= 1) {
                      return '#e53935';
                    }
                    if (margin <= 3) {
                      return '#fb8c00';
                    }
                    return '#43a047';
                  },
                },
                label: {
                  show: true,
                  position: 'top',
                  color: themeColors.textPrimary,
                  formatter: function (params) {
                    return params.name;
                  },
                },
                markLine: {
                  silent: true,
                  symbol: 'none',
                  data: [
                    [
                      {
                        coord: [minBound, minBound],
                        lineStyle: {type: 'dashed', color: '#e53935', width: 2},
                        label: {show: true, position: 'insideEndTop', formatter: 'Condensation (Wall = Dew Point)', color: '#e53935'},
                      },
                      {coord: [maxBound, maxBound]},
                    ],
                    [
                      {
                        coord: [minBound, minBound + 3],
                        lineStyle: {type: 'dotted', color: '#43a047', width: 1.5},
                        label: {show: true, position: 'insideStartTop', formatter: '+3 °C Safe Margin', color: '#43a047'},
                      },
                      {coord: [maxBound - 3, maxBound]},
                    ],
                  ],
                },
              },
            ],
          }, true);
          return;
        }

        physicsSubtitleElement.textContent = 'Indoor rooms compared against outdoor temperature and absolute humidity';
        physicsLegendStripElement.innerHTML =
          '<span class="legend-item"><span class="legend-swatch" style="background:rgba(67,160,71,0.35)"></span>Above outdoor AH: ventilating dries room</span>' +
          '<span class="legend-item"><span class="legend-swatch" style="background:rgba(251,140,0,0.35)"></span>Below outdoor AH: ventilating adds moisture</span>';

        const outdoorTemperature = snapshot.outdoor.temperature;
        const outdoorAbsoluteHumidity = snapshot.outdoor.absoluteHumidity;
        const moisturePoints = snapshot.areas
          .filter(function (area) {
            return area.temperature !== null && area.absoluteHumidity !== null;
          })
          .map(function (area) {
            return {
              name: area.areaName,
              value: [area.temperature, area.absoluteHumidity],
            };
          });

        const markLines = [];
        if (outdoorTemperature !== null) {
          markLines.push({
            xAxis: outdoorTemperature,
            label: {formatter: 'Outdoor ' + outdoorTemperature.toFixed(1) + ' °C', color: '#0288d1'},
          });
        }
        if (outdoorAbsoluteHumidity !== null) {
          markLines.push({
            yAxis: outdoorAbsoluteHumidity,
            label: {formatter: 'Outdoor ' + outdoorAbsoluteHumidity.toFixed(1) + ' g/m³', color: '#0288d1'},
          });
        }

        const moistureMarkAreas = [];
        if (outdoorAbsoluteHumidity !== null) {
          moistureMarkAreas.push([
            {
              yAxis: outdoorAbsoluteHumidity,
              itemStyle: {color: 'rgba(67, 160, 71, 0.08)'},
              label: {show: true, position: 'insideTopLeft', formatter: 'Ventilating dries room', color: '#2e7d32'},
            },
            {yAxis: 30},
          ]);
          moistureMarkAreas.push([
            {
              yAxis: 0,
              itemStyle: {color: 'rgba(251, 140, 0, 0.08)'},
              label: {show: true, position: 'insideBottomLeft', formatter: 'Ventilating adds moisture', color: '#e65100'},
            },
            {yAxis: outdoorAbsoluteHumidity},
          ]);
        }

        chartInstance.setOption({
          animation: false,
          tooltip: {
            formatter: function (params) {
              const ahDeltaText =
                outdoorAbsoluteHumidity !== null
                  ? '<br/>vs. Outdoor AH: <strong>' + (params.value[1] - outdoorAbsoluteHumidity).toFixed(2) + ' g/m³</strong>'
                  : '';
              return (
                '<strong>' + params.name + '</strong><br/>' +
                'Temperature: ' + params.value[0].toFixed(1) + ' °C<br/>' +
                'Absolute Humidity: ' + params.value[1].toFixed(2) + ' g/m³' +
                ahDeltaText
              );
            },
          },
          grid: {top: 28, right: 28, bottom: 44, left: 56},
          xAxis: {
            type: 'value',
            name: 'Temperature (°C)',
            nameLocation: 'middle',
            nameGap: 26,
            axisLabel: {color: themeColors.textSecondary},
            nameTextStyle: {color: themeColors.textSecondary},
            splitLine: {lineStyle: {color: themeColors.borderSubtle}},
          },
          yAxis: {
            type: 'value',
            name: 'Abs. Humidity (g/m³)',
            axisLabel: {color: themeColors.textSecondary},
            nameTextStyle: {color: themeColors.textSecondary},
            splitLine: {lineStyle: {color: themeColors.borderSubtle}},
          },
          series: [
            {
              type: 'scatter',
              symbolSize: 16,
              data: moisturePoints,
              itemStyle: {color: themeColors.accentPrimary},
              label: {
                show: true,
                position: 'top',
                color: themeColors.textPrimary,
                formatter: function (params) {
                  return params.name;
                },
              },
              markLine: {
                silent: true,
                symbol: 'none',
                lineStyle: {type: 'dashed', color: '#0288d1'},
                data: markLines,
              },
              markArea: {
                silent: true,
                data: moistureMarkAreas,
              },
            },
          ],
        }, true);
      }

      function renderRadarComparison(snapshot) {
        const chartInstance = getOrCreateChart('chart-room-radar');
        if (!chartInstance) {
          return;
        }
        const themeColors = getThemeColors();
        const thresholds = snapshot.thresholds;
        const selectedAreas = snapshot.areas.filter(function (area) {
          return selectedRadarAreaIds.includes(area.areaId);
        });

        chartInstance.setOption({
          animation: false,
          tooltip: {},
          legend: {
            bottom: 0,
            textStyle: {color: themeColors.textSecondary},
          },
          radar: {
            radius: '62%',
            center: ['50%', '46%'],
            indicator: [
              {name: 'CO₂', max: thresholds.carbonDioxideCritical},
              {name: 'RH (%)', max: 100},
              {name: 'AH (g/m³)', max: 20},
              {name: 'Mold Risk', max: 1},
              {name: 'Temp Δ (°C)', max: 6},
              {name: 'Stale (min)', max: 360},
            ],
            axisName: {color: themeColors.textSecondary},
            splitLine: {lineStyle: {color: themeColors.borderSubtle}},
            splitArea: {show: false},
          },
          series: [
            {
              type: 'radar',
              data: selectedAreas.map(function (area) {
                const temperatureDelta =
                  area.temperature !== null && area.targetTemperature !== null
                    ? Math.abs(area.temperature - area.targetTemperature)
                    : 0;
                return {
                  name: area.areaName,
                  value: [
                    area.carbonDioxide ?? 0,
                    area.relativeHumidity ?? 0,
                    area.absoluteHumidity ?? 0,
                    area.moldRisk ?? 0,
                    Number(temperatureDelta.toFixed(2)),
                    Math.min(360, area.minutesSinceLastVentilation ?? 0),
                  ],
                };
              }),
            },
          ],
        });
      }

      function renderVentilationGantt(snapshot) {
        const chartInstance = getOrCreateChart('chart-ventilation-gantt');
        if (!chartInstance) {
          return;
        }
        const themeColors = getThemeColors();
        const areas = snapshot.areas;
        const areaNames = areas.map(function (area) {
          return area.areaName;
        });

        const ganttData = [];
        let minGanttMs = Infinity;
        let maxGanttMs = -Infinity;
        for (let rowIndex = 0; rowIndex < areas.length; rowIndex++) {
          const area = areas[rowIndex];
          for (let intervalIndex = 0; intervalIndex < area.ventilationIntervals.length; intervalIndex++) {
            const ventilationInterval = area.ventilationIntervals[intervalIndex];
            const startMs = Date.parse(ventilationInterval.startIso);
            const endMs = Date.parse(ventilationInterval.endIso);
            if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
              if (startMs < minGanttMs) {
                minGanttMs = startMs;
              }
              if (endMs > maxGanttMs) {
                maxGanttMs = endMs;
              }
              let barColor = '#9e9e9e';
              if (ventilationInterval.isOngoing) {
                barColor = '#43a047';
              } else if (ventilationInterval.meetsMinimumDuration) {
                barColor = themeColors.accentPrimary;
              }

              ganttData.push({
                name: area.areaName,
                meetsMinimumDuration: ventilationInterval.meetsMinimumDuration,
                isOngoing: ventilationInterval.isOngoing,
                value: [rowIndex, startMs, endMs, ventilationInterval.durationMinutes],
                itemStyle: {
                  color: barColor,
                  opacity: ventilationInterval.meetsMinimumDuration || ventilationInterval.isOngoing ? 1 : 0.65,
                },
              });
            }
          }
        }

        chartInstance.setOption({
          animation: false,
          tooltip: {
            formatter: function (params) {
              const startText = new Date(params.value[1]).toLocaleString();
              const endText = new Date(params.value[2]).toLocaleString();
              const qualificationText = params.data.isOngoing
                ? 'Currently open'
                : params.data.meetsMinimumDuration
                  ? 'Full ventilation (≥ 5 min)'
                  : 'Brief opening (< 5 min — ignored for stale time)';
              return (
                '<strong>' + params.name + '</strong><br/>' +
                startText + ' → ' + endText + '<br/>' +
                'Duration: <strong>' + params.value[3].toFixed(1) + ' min</strong><br/>' +
                qualificationText
              );
            },
          },
          grid: {top: 16, right: 24, bottom: 52, left: 120},
          dataZoom: [
            {type: 'slider', filterMode: 'weakFilter', height: 18, bottom: 6},
            {type: 'inside', filterMode: 'weakFilter'},
          ],
          xAxis: {
            type: 'time',
            axisLabel: {color: themeColors.textSecondary},
            splitLine: {lineStyle: {color: themeColors.borderSubtle}},
          },
          yAxis: {
            type: 'category',
            data: areaNames,
            axisLabel: {color: themeColors.textPrimary},
          },
          series: [
            {
              type: 'custom',
              renderItem: function (params, api) {
                const categoryIndex = api.value(0);
                const startCoordinate = api.coord([api.value(1), categoryIndex]);
                const endCoordinate = api.coord([api.value(2), categoryIndex]);
                const barHeight = api.size([0, 1])[1] * 0.55;
                const barWidth = Math.max(4, endCoordinate[0] - startCoordinate[0]);
                const rectangleShape = window.echarts.graphic.clipRectByRect(
                  {
                    x: startCoordinate[0],
                    y: startCoordinate[1] - barHeight / 2,
                    width: barWidth,
                    height: barHeight,
                  },
                  {
                    x: params.coordSys.x,
                    y: params.coordSys.y,
                    width: params.coordSys.width,
                    height: params.coordSys.height,
                  },
                );
                return (
                  rectangleShape && {
                    type: 'rect',
                    shape: rectangleShape,
                    style: api.style(),
                  }
                );
              },
              encode: {x: [1, 2], y: 0},
              data: ganttData,
              markLine: {
                silent: true,
                symbol: 'none',
                data: buildMidnightMarkLines(minGanttMs, maxGanttMs, themeColors),
              },
            },
          ],
        });
      }

      function renderHeatingGantt(snapshot) {
        const chartInstance = getOrCreateChart('chart-heating-gantt');
        if (!chartInstance) {
          return;
        }
        const themeColors = getThemeColors();
        const areas = snapshot.areas || [];
        const areaNames = areas.map(function (area) {
          return area.areaName;
        });

        const nowMs = Date.parse(snapshot.generatedAt) || Date.now();
        const horizonEndMs = nowMs + 12 * 3600 * 1000;
        const ganttData = [];

        for (let rowIndex = 0; rowIndex < areas.length; rowIndex++) {
          const area = areas[rowIndex];
          const heating = area.heating;
          if (!heating) {
            continue;
          }

          const scheduleIntervals = heating.upcomingScheduleIntervals || [];
          for (let index = 0; index < scheduleIntervals.length; index++) {
            const interval = scheduleIntervals[index];
            if (interval[1] > interval[0]) {
              ganttData.push({
                name: area.areaName,
                kind: 'Heating Schedule (Comfort)',
                value: [rowIndex, interval[0], interval[1]],
                itemStyle: {color: '#fb8c00', opacity: 0.78},
              });
            }
          }

          if (heating.preheatWindowStartIso && heating.preheatWindowEndIso) {
            const preheatStartMs = Math.max(nowMs, Date.parse(heating.preheatWindowStartIso));
            const preheatEndMs = Math.min(horizonEndMs, Date.parse(heating.preheatWindowEndIso));
            if (Number.isFinite(preheatStartMs) && Number.isFinite(preheatEndMs) && preheatEndMs > preheatStartMs) {
              ganttData.push({
                name: area.areaName,
                kind: 'Alarm Pre-heat (' + (heating.preheatOffsetMinutes ?? '?') + ' min)',
                value: [rowIndex, preheatStartMs, preheatEndMs],
                itemStyle: {color: '#8e24aa', opacity: 0.85},
              });
            }
          }

          const bridgedIntervals = heating.bridgedPreheatIntervals || [];
          for (let index = 0; index < bridgedIntervals.length; index++) {
            const interval = bridgedIntervals[index];
            const bridgeStartMs = Math.max(nowMs, interval[0]);
            const bridgeEndMs = Math.min(horizonEndMs, interval[1]);
            if (Number.isFinite(bridgeStartMs) && Number.isFinite(bridgeEndMs) && bridgeEndMs > bridgeStartMs) {
              ganttData.push({
                name: area.areaName,
                kind: 'Bridged Heating (≤ 1h gap)',
                value: [rowIndex, bridgeStartMs, bridgeEndMs],
                itemStyle: {color: '#ec407a', opacity: 0.82},
              });
            }
          }

          if (heating.manualOverrideEndsAtIso) {
            const overrideEndMs = Math.min(horizonEndMs, Date.parse(heating.manualOverrideEndsAtIso));
            if (Number.isFinite(overrideEndMs) && overrideEndMs > nowMs) {
              ganttData.push({
                name: area.areaName,
                kind: 'Manual Override (none)',
                value: [rowIndex, nowMs, overrideEndMs],
                itemStyle: {color: '#78909c', opacity: 0.85},
              });
            }
          }
        }

        const markLineData = [];
        const nextAlarmMs = snapshot.nextAlarm && snapshot.nextAlarm.valueIso
          ? Date.parse(snapshot.nextAlarm.valueIso)
          : NaN;
        if (Number.isFinite(nextAlarmMs) && nextAlarmMs >= nowMs && nextAlarmMs <= horizonEndMs) {
          const alarmLabel = new Date(nextAlarmMs).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
          markLineData.push({
            xAxis: nextAlarmMs,
            lineStyle: {color: '#ab47bc', width: 2, type: 'dashed'},
            label: {formatter: 'Alarm ' + alarmLabel, color: '#ab47bc', fontWeight: 'bold'},
          });
        }

        chartInstance.setOption({
          animation: false,
          tooltip: {
            formatter: function (params) {
              const startText = new Date(params.value[1]).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
              const endText = new Date(params.value[2]).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
              return (
                '<strong>' + params.name + '</strong><br/>' +
                params.data.kind + '<br/>' +
                startText + ' → ' + endText
              );
            },
          },
          grid: {top: 24, right: 24, bottom: 28, left: 120},
          xAxis: {
            type: 'time',
            min: nowMs,
            max: horizonEndMs,
            axisLabel: {color: themeColors.textSecondary},
            splitLine: {lineStyle: {color: themeColors.borderSubtle}},
          },
          yAxis: {
            type: 'category',
            data: areaNames,
            axisLabel: {color: themeColors.textPrimary},
          },
          series: [
            {
              type: 'custom',
              renderItem: function (params, api) {
                const categoryIndex = api.value(0);
                const startCoordinate = api.coord([api.value(1), categoryIndex]);
                const endCoordinate = api.coord([api.value(2), categoryIndex]);
                const barHeight = api.size([0, 1])[1] * 0.55;
                const barWidth = Math.max(4, endCoordinate[0] - startCoordinate[0]);
                const rectangleShape = window.echarts.graphic.clipRectByRect(
                  {
                    x: startCoordinate[0],
                    y: startCoordinate[1] - barHeight / 2,
                    width: barWidth,
                    height: barHeight,
                  },
                  {
                    x: params.coordSys.x,
                    y: params.coordSys.y,
                    width: params.coordSys.width,
                    height: params.coordSys.height,
                  },
                );
                return rectangleShape && {
                  type: 'rect',
                  transition: ['shape'],
                  shape: rectangleShape,
                  style: api.style(),
                };
              },
              encode: {x: [1, 2], y: 0},
              data: ganttData,
              markLine: {
                symbol: ['none', 'none'],
                silent: true,
                data: markLineData,
              },
            },
          ],
        }, true);
      }

      function renderHeatingDecisionStrip(snapshot) {
        if (!heatingDecisionStripElement) {
          return;
        }

        const area = (snapshot.areas || []).find(function (candidateArea) {
          return candidateArea.areaId === selectedAreaId;
        }) || null;
        if (!area || !area.heating) {
          heatingDecisionStripElement.innerHTML = '<span class="pill-badge">No room selected</span>';
          return;
        }

        const heating = area.heating;
        const pills = [];

        if (!heating.hasThermostat) {
          pills.push('<span class="pill-badge">No versatile thermostat in this room</span>');
          heatingDecisionStripElement.innerHTML = pills.join('');
          return;
        }

        let reasonText = 'Eco';
        let reasonClass = 'pill-badge';
        if (heating.activeReason === 'preheat') {
          const nowMs = Date.parse(snapshot.generatedAt) || Date.now();
          const bridgedIntervals = heating.bridgedPreheatIntervals || [];
          const inBridgedGap = bridgedIntervals.some(function (interval) {
            return nowMs >= interval[0] && nowMs < interval[1];
          });
          reasonText = inBridgedGap ? 'Reason: Bridged Pre-heat (≤1h gap)' : 'Reason: Alarm Pre-heat';
          reasonClass = 'pill-badge open';
        } else if (heating.activeReason === 'schedule') {
          reasonText = 'Reason: Heating Schedule';
          reasonClass = 'pill-badge open';
        } else if (heating.activeReason === 'manual_override') {
          let remainingMinutesText = '';
          if (heating.manualOverrideEndsAtIso) {
            const remainingMinutes = Math.max(
              0,
              Math.round((Date.parse(heating.manualOverrideEndsAtIso) - Date.now()) / 60000),
            );
            remainingMinutesText = ' (' + remainingMinutes + 'm left)';
          }
          reasonText = 'Reason: Manual Override' + remainingMinutesText;
          reasonClass = 'pill-badge warn';
        } else if (heating.activeReason === 'inactive') {
          reasonText = 'Reason: Inactive (missing schedule or thermostat state)';
          reasonClass = 'pill-badge warn';
        } else {
          reasonText = 'Reason: Eco';
        }
        pills.push('<span class="' + reasonClass + '">' + reasonText + '</span>');

        const nextAlarm = snapshot.nextAlarm || {};
        if (!nextAlarm.entityId) {
          pills.push('<span class="pill-badge">Next alarm: Not configured</span>');
        } else if (nextAlarm.isStale) {
          pills.push('<span class="pill-badge danger">Next alarm: Stale (' + (nextAlarm.rawState || 'unknown') + ')</span>');
        } else if (!nextAlarm.isValid || !nextAlarm.valueIso) {
          pills.push('<span class="pill-badge warn">Next alarm: None / ' + (nextAlarm.rawState || 'unavailable') + '</span>');
        } else {
          const alarmLabel = new Date(nextAlarm.valueIso).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
          if (heating.preheatOffsetStale) {
            pills.push('<span class="pill-badge danger">Alarm ' + alarmLabel + ' · Preheat offset stale!</span>');
          } else if (heating.preheatOffsetMinutes === null) {
            pills.push('<span class="pill-badge warn">Alarm ' + alarmLabel + ' · No preheat offset helper</span>');
          } else if (heating.preheatWindowStartIso) {
            const preheatLabel = new Date(heating.preheatWindowStartIso).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
            pills.push(
              '<span class="pill-badge">Alarm ' + alarmLabel + ' · Preheat ' + preheatLabel +
              ' (' + heating.preheatOffsetMinutes + 'm)</span>',
            );
          } else {
            pills.push('<span class="pill-badge">Alarm ' + alarmLabel + ' · Offset ' + heating.preheatOffsetMinutes + 'm</span>');
          }
        }

        const actualPreset = heating.currentPresetMode || 'unknown';
        const targetPreset = heating.targetPresetMode || 'unknown';
        const hvacMode = heating.hvacMode || 'unknown';
        const hvacAction = heating.hvacAction ? ' · ' + heating.hvacAction : '';
        const hasMismatch = actualPreset !== targetPreset || hvacMode !== 'heat' || heating.thermostatStale;
        const syncClass = heating.thermostatStale
          ? 'pill-badge danger'
          : hasMismatch
            ? 'pill-badge warn'
            : 'pill-badge open';
        pills.push(
          '<span class="' + syncClass + '">Target: ' + targetPreset + ' · Actual: ' + actualPreset +
          ' (' + hvacMode + hvacAction + ')</span>',
        );

        heatingDecisionStripElement.innerHTML = pills.join('');
      }

      function renderAllLiveCharts() {
        if (!currentLiveSnapshot) {
          return;
        }
        renderOutdoorSummary(currentLiveSnapshot);
        syncRoomControls(currentLiveSnapshot);
        renderRoomGauges(currentLiveSnapshot);
        renderWholeHomeMatrix(currentLiveSnapshot);
        renderNecessityBreakdown(currentLiveSnapshot);
        renderBuildingPhysicsScatter(currentLiveSnapshot);
        renderRadarComparison(currentLiveSnapshot);
        renderVentilationGantt(currentLiveSnapshot);
        renderHeatingGantt(currentLiveSnapshot);
        renderHeatingDecisionStrip(currentLiveSnapshot);
      }

      function syncSessionSelector(historyPayload) {
        const records = historyPayload.ventilationEffectiveness || [];
        if (selectedSessionIndex !== null && (selectedSessionIndex < 0 || selectedSessionIndex >= records.length)) {
          selectedSessionIndex = null;
        }

        const optionsHtml = ['<option value="">All sessions (' + records.length + ')</option>'];
        for (let index = 0; index < records.length; index++) {
          const record = records[index];
          const startLabel = new Date(record.startMs).toLocaleString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          });
          const statusSuffix = record.meetsMinimumDuration ? '✓' : '<5m';
          const selectedAttribute = selectedSessionIndex === index ? ' selected' : '';
          optionsHtml.push(
            '<option value="' + index + '"' + selectedAttribute + '>' +
            startLabel + ' · ' + record.durationMinutes.toFixed(1) + 'm (' + statusSuffix + ')' +
            '</option>',
          );
        }
        effectivenessSessionSelect.innerHTML = optionsHtml.join('');
      }

      function renderSessionDetailPanel(historyPayload) {
        const records = historyPayload.ventilationEffectiveness || [];
        if (selectedSessionIndex === null || !records[selectedSessionIndex]) {
          effectivenessDetailElement.innerHTML =
            '<div class="session-detail-title">' +
            '<span>Session Inspector</span>' +
            '<span class="pill-badge">' + records.length + ' sessions</span>' +
            '</div>' +
            '<div class="session-detail-meta">' +
            (records.length === 0
              ? 'No open-window sessions (≥ 1 min) were recorded in this window.'
              : 'Select a ventilation session from the dropdown or click any scatter dot to inspect its before/after CO₂, humidity, and temperature deltas and highlight it on the timeline.') +
            '</div>';
          return;
        }

        const record = records[selectedSessionIndex];
        const startText = new Date(record.startMs).toLocaleString();
        const endText = new Date(record.endMs).toLocaleString();
        const badgeClass = record.meetsMinimumDuration ? 'pill-badge open' : 'pill-badge warn';
        const badgeText = record.meetsMinimumDuration ? 'Full (≥ 5 min)' : 'Brief (< 5 min)';

        function formatDeltaBox(label, beforeValue, afterValue, deltaValue, unit, digits) {
          const deltaText = deltaValue === null ? '—' : (deltaValue > 0 ? '+' : '') + deltaValue.toFixed(digits) + ' ' + unit;
          const rangeText =
            beforeValue !== null && afterValue !== null
              ? beforeValue.toFixed(digits) + ' → ' + afterValue.toFixed(digits) + ' ' + unit
              : 'No data';
          return (
            '<div class="session-metric-box">' +
            '<span class="session-metric-label">' + label + '</span>' +
            '<span class="session-metric-delta">' + deltaText + '</span>' +
            '<span class="session-metric-range">' + rangeText + '</span>' +
            '</div>'
          );
        }

        effectivenessDetailElement.innerHTML =
          '<div class="session-detail-title">' +
          '<span>Session #' + (selectedSessionIndex + 1) + ' · ' + record.durationMinutes.toFixed(1) + ' min</span>' +
          '<span class="' + badgeClass + '">' + badgeText + '</span>' +
          '</div>' +
          '<div class="session-detail-meta">' + startText + '<br/>→ ' + endText + '</div>' +
          '<div class="session-metrics-grid">' +
          formatDeltaBox('CO₂', record.carbonDioxideBefore, record.carbonDioxideAfter, record.carbonDioxideDelta, 'ppm', 0) +
          formatDeltaBox('Abs. Humidity', record.absoluteHumidityBefore, record.absoluteHumidityAfter, record.absoluteHumidityDelta, 'g/m³', 2) +
          formatDeltaBox('Temperature', record.temperatureBefore, record.temperatureAfter, record.temperatureDelta, '°C', 1) +
          '</div>';
      }

      function renderHistoryTimeline(historyPayload) {
        const chartInstance = getOrCreateChart('chart-history-timeline');
        if (!chartInstance) {
          return;
        }
        const themeColors = getThemeColors();
        const timeline = historyPayload.timeline;
        const records = historyPayload.ventilationEffectiveness || [];
        const selectedRecord = selectedSessionIndex !== null ? records[selectedSessionIndex] : null;

        const windowMarkAreas = historyPayload.openWindowIntervals.map(function (intervalPair) {
          const isSelected =
            selectedRecord &&
            intervalPair[0] === selectedRecord.startMs &&
            intervalPair[1] === selectedRecord.endMs;
          return [
            {
              xAxis: intervalPair[0],
              itemStyle: {
                color: isSelected ? 'rgba(251, 140, 0, 0.34)' : 'rgba(67, 160, 71, 0.16)',
                borderColor: isSelected ? '#ef6c00' : 'transparent',
                borderWidth: isSelected ? 1.5 : 0,
              },
            },
            {xAxis: intervalPair[1]},
          ];
        });

        chartInstance.setOption({
          animation: false,
          tooltip: {trigger: 'axis'},
          legend: {
            top: 0,
            textStyle: {color: themeColors.textSecondary},
          },
          grid: {top: 40, right: 94, bottom: 54, left: 56},
          dataZoom: [
            {type: 'slider', height: 18, bottom: 6},
            {type: 'inside'},
          ],
          xAxis: {
            type: 'time',
            axisLabel: {color: themeColors.textSecondary},
          },
          yAxis: [
            {
              type: 'value',
              name: 'Necessity',
              min: -1,
              max: 1,
              axisLabel: {color: themeColors.textSecondary},
              splitLine: {lineStyle: {color: themeColors.borderSubtle}},
            },
            {
              type: 'value',
              name: 'CO₂ (ppm)',
              position: 'right',
              axisLabel: {color: themeColors.textSecondary},
              splitLine: {show: false},
            },
            {
              type: 'value',
              name: '°C / %',
              position: 'right',
              offset: 56,
              axisLabel: {color: themeColors.textSecondary},
              splitLine: {show: false},
            },
          ],
          series: [
            {
              name: 'Necessity',
              type: 'line',
              yAxisIndex: 0,
              showSymbol: false,
              data: timeline.ventilationNecessity,
              markArea: {
                silent: true,
                data: windowMarkAreas,
              },
              markLine: {
                silent: true,
                symbol: 'none',
                data: buildMidnightMarkLines(
                  Date.parse(historyPayload.startIso),
                  Date.parse(historyPayload.endIso),
                  themeColors,
                ),
              },
            },
            {name: 'CO₂ (ppm)', type: 'line', yAxisIndex: 1, showSymbol: false, data: timeline.carbonDioxide},
            {name: 'Temperature (°C)', type: 'line', yAxisIndex: 2, showSymbol: false, data: timeline.temperature},
            {name: 'Rel. Humidity (%)', type: 'line', yAxisIndex: 2, showSymbol: false, data: timeline.relativeHumidity},
            {name: 'Dew Point (°C)', type: 'line', yAxisIndex: 2, showSymbol: false, data: timeline.dewPointTemperature},
            {name: 'Wall Surface (°C)', type: 'line', yAxisIndex: 2, showSymbol: false, data: timeline.wallSurfaceTemperature},
          ],
        }, true);
      }

      function renderNecessityDriversHistory(historyPayload) {
        const chartInstance = getOrCreateChart('chart-necessity-drivers-history');
        if (!chartInstance) {
          return;
        }
        const themeColors = getThemeColors();

        chartInstance.setOption({
          animation: false,
          tooltip: {trigger: 'axis'},
          legend: {
            top: 0,
            textStyle: {color: themeColors.textSecondary},
          },
          grid: {top: 38, right: 24, bottom: 52, left: 52},
          dataZoom: [
            {type: 'slider', height: 18, bottom: 6},
            {type: 'inside'},
          ],
          xAxis: {
            type: 'time',
            axisLabel: {color: themeColors.textSecondary},
          },
          yAxis: {
            type: 'value',
            axisLabel: {color: themeColors.textSecondary},
            splitLine: {lineStyle: {color: themeColors.borderSubtle}},
          },
          series: historyPayload.necessityDriverSeries.map(function (driverSeries, seriesIndex) {
            const seriesConfig = {
              name: driverSeries.label,
              type: 'line',
              stack: 'drivers',
              areaStyle: {opacity: 0.45},
              showSymbol: false,
              data: driverSeries.points,
            };
            if (seriesIndex === 0) {
              seriesConfig.markLine = {
                silent: true,
                symbol: 'none',
                data: buildMidnightMarkLines(
                  Date.parse(historyPayload.startIso),
                  Date.parse(historyPayload.endIso),
                  themeColors,
                ),
              };
            }
            return seriesConfig;
          }),
        }, true);
      }

      function renderVentilationEffectiveness(historyPayload) {
        const chartInstance = getOrCreateChart('chart-ventilation-effectiveness');
        if (!chartInstance) {
          return;
        }
        const themeColors = getThemeColors();
        const metricKey = effectivenessMetricSelect.value;
        const metricLabel = effectivenessMetricSelect.options[effectivenessMetricSelect.selectedIndex].text;
        const records = historyPayload.ventilationEffectiveness || [];

        const scatterData = [];
        for (let index = 0; index < records.length; index++) {
          const record = records[index];
          if (record[metricKey] === null) {
            continue;
          }
          const isSelected = selectedSessionIndex === index;
          scatterData.push({
            sessionIndex: index,
            value: [record.durationMinutes, record[metricKey]],
            startText: new Date(record.startMs).toLocaleString(),
            meetsMinimumDuration: record.meetsMinimumDuration,
            symbolSize: isSelected ? 18 : 12,
            itemStyle: {
              color: isSelected ? '#ef6c00' : record.meetsMinimumDuration ? themeColors.accentPrimary : '#9e9e9e',
              borderColor: isSelected ? '#ffffff' : 'transparent',
              borderWidth: isSelected ? 2 : 0,
            },
          });
        }

        chartInstance.setOption({
          animation: false,
          tooltip: {
            formatter: function (params) {
              return (
                '<strong>Session #' + (params.data.sessionIndex + 1) + '</strong><br/>' +
                params.data.startText + '<br/>' +
                'Duration: <strong>' + params.value[0].toFixed(1) + ' min</strong><br/>' +
                metricLabel + ': <strong>' + params.value[1].toFixed(2) + '</strong>'
              );
            },
          },
          grid: {top: 24, right: 24, bottom: 44, left: 58},
          xAxis: {
            type: 'value',
            name: 'Open Duration (min)',
            nameLocation: 'middle',
            nameGap: 26,
            axisLabel: {color: themeColors.textSecondary},
            nameTextStyle: {color: themeColors.textSecondary},
            splitLine: {lineStyle: {color: themeColors.borderSubtle}},
          },
          yAxis: {
            type: 'value',
            name: metricLabel,
            axisLabel: {color: themeColors.textSecondary},
            nameTextStyle: {color: themeColors.textSecondary},
            splitLine: {lineStyle: {color: themeColors.borderSubtle}},
          },
          series: [
            {
              type: 'scatter',
              data: scatterData,
            },
          ],
        }, true);

        chartInstance.off('click');
        chartInstance.on('click', function (params) {
          if (params.data && typeof params.data.sessionIndex === 'number') {
            selectedSessionIndex = params.data.sessionIndex;
            effectivenessSessionSelect.value = String(selectedSessionIndex);
            renderSessionDetailPanel(historyPayload);
            renderHistoryTimeline(historyPayload);
            renderVentilationEffectiveness(historyPayload);
          }
        });
      }

      function renderHourlyHeatmap(historyPayload) {
        const chartInstance = getOrCreateChart('chart-hourly-heatmap');
        if (!chartInstance) {
          return;
        }
        const themeColors = getThemeColors();
        const metricKey = heatmapMetricSelect.value;
        const cells = historyPayload.hourlyHeatmap[metricKey] || [];
        const dayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
        const hourLabels = [];
        for (let hourIndex = 0; hourIndex < 24; hourIndex++) {
          hourLabels.push(String(hourIndex).padStart(2, '0'));
        }

        if (historyPayload.hours <= 24) {
          heatmapSubtitleElement.textContent =
            'Showing 24h window — switch History Window to 7d to populate all days of the week';
        } else {
          heatmapSubtitleElement.textContent =
            'Average per hour & weekday across the ' + historyPayload.hours + 'h window (for schedule tuning)';
        }

        let minValue = 0;
        let maxValue = 1;
        if (metricKey === 'ventilationNecessity') {
          minValue = -1;
          maxValue = 1;
        } else if (metricKey === 'carbonDioxide') {
          minValue = 400;
          maxValue = 2000;
        } else {
          minValue = 30;
          maxValue = 80;
        }

        chartInstance.setOption({
          animation: false,
          tooltip: {
            position: 'top',
            formatter: function (params) {
              const dayName = dayLabels[params.value[1]] || '';
              const hourName = hourLabels[params.value[0]] || '';
              return dayName + ' ' + hourName + ':00<br/>Average: <strong>' + params.value[2] + '</strong>';
            },
          },
          grid: {top: 16, right: 24, bottom: 38, left: 48},
          xAxis: {
            type: 'category',
            data: hourLabels,
            axisLabel: {color: themeColors.textSecondary, interval: 2},
          },
          yAxis: {
            type: 'category',
            data: dayLabels,
            axisLabel: {color: themeColors.textPrimary},
          },
          visualMap: {
            min: minValue,
            max: maxValue,
            show: false,
            inRange: {
              color: ['#0288d1', '#43a047', '#fbc02d', '#e53935'],
            },
          },
          series: [
            {
              type: 'heatmap',
              data: cells,
            },
          ],
        }, true);
      }

      function renderHeatingTimeline(historyPayload) {
        const chartInstance = getOrCreateChart('chart-heating-timeline');
        if (!chartInstance || !historyPayload.heating) {
          return;
        }

        const themeColors = getThemeColors();
        const heating = historyPayload.heating;
        const rangeStartMs = Date.parse(historyPayload.startIso);
        const nowMs = Date.parse(historyPayload.endIso);
        const forecastEndMs = Date.parse(heating.forecastEndIso) || nowMs;
        const showOutdoor = !heatingToggleOutdoor || heatingToggleOutdoor.checked;
        const showWindows = !heatingToggleWindows || heatingToggleWindows.checked;

        const markAreaData = [];
        for (let index = 0; index < (heating.scheduleOnIntervals || []).length; index++) {
          const interval = heating.scheduleOnIntervals[index];
          markAreaData.push([
            {xAxis: interval[0], itemStyle: {color: 'rgba(251, 140, 0, 0.14)'}},
            {xAxis: interval[1]},
          ]);
        }
        for (let index = 0; index < (heating.preheatIntervals || []).length; index++) {
          const interval = heating.preheatIntervals[index];
          markAreaData.push([
            {xAxis: interval[0], itemStyle: {color: 'rgba(142, 36, 170, 0.18)'}},
            {xAxis: interval[1]},
          ]);
        }
        for (let index = 0; index < (heating.bridgedPreheatIntervals || []).length; index++) {
          const interval = heating.bridgedPreheatIntervals[index];
          markAreaData.push([
            {xAxis: interval[0], itemStyle: {color: 'rgba(236, 64, 122, 0.20)'}},
            {xAxis: interval[1]},
          ]);
        }
        for (let index = 0; index < (heating.manualOverrideIntervals || []).length; index++) {
          const interval = heating.manualOverrideIntervals[index];
          markAreaData.push([
            {xAxis: interval[0], itemStyle: {color: 'rgba(120, 144, 156, 0.20)'}},
            {xAxis: interval[1]},
          ]);
        }
        if (showWindows) {
          const windowIntervals = historyPayload.openWindowIntervals || [];
          for (let index = 0; index < windowIntervals.length; index++) {
            const interval = windowIntervals[index];
            markAreaData.push([
              {xAxis: interval[0], itemStyle: {color: 'rgba(3, 169, 244, 0.14)'}},
              {xAxis: interval[1]},
            ]);
          }
        }

        const markLineData = [];
        if (Number.isFinite(nowMs)) {
          markLineData.push({
            xAxis: nowMs,
            lineStyle: {color: themeColors.textSecondary, width: 1.5, type: 'dotted'},
            label: {formatter: 'Now', color: themeColors.textSecondary},
          });
        }
        for (let index = 0; index < (heating.alarmTimestamps || []).length; index++) {
          const alarmMs = heating.alarmTimestamps[index];
          const alarmLabel = new Date(alarmMs).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
          markLineData.push({
            xAxis: alarmMs,
            lineStyle: {color: '#ab47bc', width: 2, type: 'dashed'},
            label: {formatter: 'Alarm ' + alarmLabel, color: '#ab47bc', fontWeight: 'bold'},
          });
        }

        const setpointSeries = (heating.thermostatSetpoint && heating.thermostatSetpoint.length > 0)
          ? heating.thermostatSetpoint
          : (heating.targetTemperature || []);

        const presetLaneData = [];
        const presetIntervals = heating.presetModeIntervals || [];
        for (let index = 0; index < presetIntervals.length; index++) {
          const interval = presetIntervals[index];
          let presetColor = '#78909c';
          if (interval.presetMode === 'comfort') {
            presetColor = '#fb8c00';
          } else if (interval.presetMode === 'eco') {
            presetColor = '#42a5f5';
          }
          presetLaneData.push({
            name: 'Preset: ' + interval.presetMode,
            value: [0, interval.startMs, interval.endMs, interval.presetMode],
            itemStyle: {color: presetColor, opacity: 0.72},
          });
        }

        const heatingLaneData = [];
        const heatingIntervals = heating.heatingActiveIntervals || [];
        for (let index = 0; index < heatingIntervals.length; index++) {
          const interval = heatingIntervals[index];
          heatingLaneData.push({
            name: 'Thermostat Heating Active',
            value: [0, interval[0], interval[1], 'heating'],
            itemStyle: {color: '#e53935', opacity: 0.95},
          });
        }

        const seriesList = [
          {
            name: 'Room Temp (°C)',
            type: 'line',
            xAxisIndex: 0,
            yAxisIndex: 0,
            showSymbol: false,
            smooth: true,
            lineStyle: {width: 2.2, color: '#ef5350'},
            itemStyle: {color: '#ef5350'},
            data: historyPayload.timeline.temperature || [],
            markArea: {silent: true, data: markAreaData},
            markLine: {symbol: ['none', 'none'], silent: true, data: markLineData},
          },
          {
            name: 'Setpoint (°C)',
            type: 'line',
            xAxisIndex: 0,
            yAxisIndex: 0,
            step: 'end',
            showSymbol: false,
            lineStyle: {width: 2, color: '#ffb300'},
            itemStyle: {color: '#ffb300'},
            data: setpointSeries,
          },
        ];

        if (showOutdoor) {
          seriesList.push({
            name: 'Outdoor Temp (°C)',
            type: 'line',
            xAxisIndex: 0,
            yAxisIndex: 0,
            showSymbol: false,
            smooth: true,
            lineStyle: {width: 1.5, type: 'dashed', color: '#78909c'},
            itemStyle: {color: '#78909c'},
            data: heating.outdoorTemperature || [],
          });
        }

        seriesList.push(
          {
            name: 'Thermostat Preset',
            type: 'custom',
            xAxisIndex: 1,
            yAxisIndex: 1,
            encode: {x: [1, 2], y: 0},
            data: presetLaneData,
            renderItem: function (params, api) {
              const startCoordinate = api.coord([api.value(1), 0]);
              const endCoordinate = api.coord([api.value(2), 0]);
              const barHeight = api.size([0, 1])[1] * 0.7;
              const rectangleShape = window.echarts.graphic.clipRectByRect(
                {
                  x: startCoordinate[0],
                  y: startCoordinate[1] - barHeight / 2,
                  width: Math.max(2, endCoordinate[0] - startCoordinate[0]),
                  height: barHeight,
                },
                {
                  x: params.coordSys.x,
                  y: params.coordSys.y,
                  width: params.coordSys.width,
                  height: params.coordSys.height,
                },
              );
              return rectangleShape && {
                type: 'rect',
                shape: rectangleShape,
                style: api.style(),
              };
            },
          },
          {
            name: 'Heating Active',
            type: 'custom',
            xAxisIndex: 1,
            yAxisIndex: 1,
            encode: {x: [1, 2], y: 0},
            data: heatingLaneData,
            renderItem: function (params, api) {
              const startCoordinate = api.coord([api.value(1), 0]);
              const endCoordinate = api.coord([api.value(2), 0]);
              const barHeight = api.size([0, 1])[1] * 0.28;
              const rectangleShape = window.echarts.graphic.clipRectByRect(
                {
                  x: startCoordinate[0],
                  y: startCoordinate[1] + barHeight * 0.65,
                  width: Math.max(2, endCoordinate[0] - startCoordinate[0]),
                  height: barHeight,
                },
                {
                  x: params.coordSys.x,
                  y: params.coordSys.y,
                  width: params.coordSys.width,
                  height: params.coordSys.height,
                },
              );
              return rectangleShape && {
                type: 'rect',
                shape: rectangleShape,
                style: api.style(),
              };
            },
          },
        );

        chartInstance.setOption({
          animation: false,
          tooltip: {
            trigger: 'axis',
            axisPointer: {type: 'cross'},
          },
          legend: {
            top: 2,
            textStyle: {color: themeColors.textSecondary, fontSize: 11},
          },
          axisPointer: {
            link: [{xAxisIndex: 'all'}],
          },
          grid: [
            {top: 34, right: 24, bottom: 100, left: 54},
            {height: 28, right: 24, bottom: 48, left: 54},
          ],
          dataZoom: [
            {type: 'slider', xAxisIndex: [0, 1], height: 18, bottom: 8},
            {type: 'inside', xAxisIndex: [0, 1]},
          ],
          xAxis: [
            {
              type: 'time',
              gridIndex: 0,
              min: rangeStartMs,
              max: forecastEndMs,
              axisLabel: {show: false},
              splitLine: {lineStyle: {color: themeColors.borderSubtle}},
            },
            {
              type: 'time',
              gridIndex: 1,
              min: rangeStartMs,
              max: forecastEndMs,
              axisLabel: {color: themeColors.textSecondary},
              splitLine: {lineStyle: {color: themeColors.borderSubtle}},
            },
          ],
          yAxis: [
            {
              type: 'value',
              gridIndex: 0,
              name: '°C',
              scale: true,
              nameTextStyle: {color: themeColors.textSecondary},
              axisLabel: {color: themeColors.textSecondary},
              splitLine: {lineStyle: {color: themeColors.borderSubtle}},
            },
            {
              type: 'category',
              gridIndex: 1,
              data: ['Preset'],
              axisLabel: {color: themeColors.textSecondary, fontSize: 11},
              axisTick: {show: false},
              axisLine: {show: false},
            },
          ],
          series: seriesList,
        }, true);
      }

      function renderAllHistoryCharts() {
        if (!currentHistoryPayload) {
          return;
        }
        syncSessionSelector(currentHistoryPayload);
        renderSessionDetailPanel(currentHistoryPayload);
        renderHistoryTimeline(currentHistoryPayload);
        renderNecessityDriversHistory(currentHistoryPayload);
        renderVentilationEffectiveness(currentHistoryPayload);
        renderHeatingTimeline(currentHistoryPayload);
        renderHourlyHeatmap(currentHistoryPayload);
      }

      async function loadLiveSnapshot() {
        try {
          const response = await fetch(INGRESS_BASE_PATH + '/api/insights/live');
          if (!response.ok) {
            throw new Error('HTTP ' + response.status);
          }
          currentLiveSnapshot = await response.json();
          clearErrorBanner();
          liveTimestampElement.textContent =
            'Updated ' + new Date(currentLiveSnapshot.generatedAt).toLocaleTimeString();
          const previousSelectedAreaId = selectedAreaId;
          renderAllLiveCharts();
          if (selectedAreaId && selectedAreaId !== previousSelectedAreaId) {
            await loadSelectedAreaHistory();
          }
        } catch (error) {
          showErrorBanner('Failed to load live Insights snapshot: ' + error.message);
        }
      }

      async function loadSelectedAreaHistory() {
        if (activeHistoryAbortController !== null) {
          activeHistoryAbortController.abort();
          activeHistoryAbortController = null;
        }

        if (!selectedAreaId) {
          historyStatusElement.textContent = 'No room selected';
          return;
        }

        const requestAbortController = new AbortController();
        activeHistoryAbortController = requestAbortController;

        historyStatusElement.textContent = 'Loading ' + selectedHistoryHours + 'h history…';
        try {
          const historyUrl =
            INGRESS_BASE_PATH +
            '/api/insights/history?areaId=' +
            encodeURIComponent(selectedAreaId) +
            '&hours=' +
            encodeURIComponent(String(selectedHistoryHours));

          const response = await fetch(historyUrl, {
            signal: requestAbortController.signal,
          });
          if (!response.ok) {
            throw new Error('HTTP ' + response.status);
          }
          const loadedHistoryPayload = await response.json();
          if (activeHistoryAbortController !== requestAbortController) {
            return;
          }
          selectedSessionIndex = null;
          currentHistoryPayload = loadedHistoryPayload;
          historyStatusElement.textContent =
            currentHistoryPayload.areaName + ' (' + currentHistoryPayload.hours + 'h)';
          renderAllHistoryCharts();
        } catch (error) {
          if (error && error.name === 'AbortError') {
            return;
          }
          historyStatusElement.textContent = 'History unavailable (' + error.message + ')';
        }
      }

      function scheduleLiveRefresh() {
        if (liveRefreshDebounceTimer !== null) {
          window.clearTimeout(liveRefreshDebounceTimer);
        }
        liveRefreshDebounceTimer = window.setTimeout(function () {
          liveRefreshDebounceTimer = null;
          loadLiveSnapshot();
        }, 1500);
      }

      function connectLiveEventStream() {
        if (eventSourceInstance !== null) {
          eventSourceInstance.close();
        }
        eventSourceInstance = new EventSource(INGRESS_BASE_PATH + '/registry/dependency-graph/events');
        eventSourceInstance.onopen = function () {
          connectionBadgeElement.textContent = 'Live';
        };
        eventSourceInstance.addEventListener('entity_updated', function () {
          scheduleLiveRefresh();
        });
        eventSourceInstance.addEventListener('reload', function () {
          scheduleLiveRefresh();
          loadSelectedAreaHistory();
        });
        eventSourceInstance.onerror = function () {
          connectionBadgeElement.textContent = 'Reconnecting…';
        };
      }

      roomSelectElement.addEventListener('change', function () {
        selectedAreaId = roomSelectElement.value || null;
        selectedSessionIndex = null;
        renderAllLiveCharts();
        loadSelectedAreaHistory();
      });

      document.querySelectorAll('[data-history-hours]').forEach(function (buttonElement) {
        buttonElement.addEventListener('click', function () {
          selectedHistoryHours = Number(buttonElement.getAttribute('data-history-hours')) || 24;
          document.querySelectorAll('[data-history-hours]').forEach(function (candidateButton) {
            candidateButton.classList.toggle('active', candidateButton === buttonElement);
          });
          loadSelectedAreaHistory();
        });
      });

      document.querySelectorAll('[data-physics-mode]').forEach(function (buttonElement) {
        buttonElement.addEventListener('click', function () {
          selectedPhysicsMode = buttonElement.getAttribute('data-physics-mode') || 'condensation';
          document.querySelectorAll('[data-physics-mode]').forEach(function (candidateButton) {
            candidateButton.classList.toggle('active', candidateButton === buttonElement);
          });
          if (currentLiveSnapshot) {
            renderBuildingPhysicsScatter(currentLiveSnapshot);
          }
        });
      });

      radarPickerElement.addEventListener('change', function () {
        const checkedInputs = radarPickerElement.querySelectorAll('input[type="checkbox"]:checked');
        selectedRadarAreaIds = Array.from(checkedInputs).map(function (inputElement) {
          return inputElement.value;
        });
        if (currentLiveSnapshot) {
          renderRadarComparison(currentLiveSnapshot);
        }
      });

      effectivenessSessionSelect.addEventListener('change', function () {
        const rawValue = effectivenessSessionSelect.value;
        selectedSessionIndex = rawValue === '' ? null : Number(rawValue);
        if (currentHistoryPayload) {
          renderSessionDetailPanel(currentHistoryPayload);
          renderHistoryTimeline(currentHistoryPayload);
          renderVentilationEffectiveness(currentHistoryPayload);
        }
      });

      effectivenessMetricSelect.addEventListener('change', function () {
        if (currentHistoryPayload) {
          renderVentilationEffectiveness(currentHistoryPayload);
        }
      });

      heatmapMetricSelect.addEventListener('change', function () {
        if (currentHistoryPayload) {
          renderHourlyHeatmap(currentHistoryPayload);
        }
      });

      if (heatingToggleOutdoor) {
        heatingToggleOutdoor.addEventListener('change', function () {
          if (currentHistoryPayload) {
            renderHeatingTimeline(currentHistoryPayload);
          }
        });
      }

      if (heatingToggleWindows) {
        heatingToggleWindows.addEventListener('change', function () {
          if (currentHistoryPayload) {
            renderHeatingTimeline(currentHistoryPayload);
          }
        });
      }

      if (window.hauiTheme) {
        window.hauiTheme.initialize(function () {
          renderAllLiveCharts();
          renderAllHistoryCharts();
        });
      }

      themeToggleButton.addEventListener('click', function () {
        if (window.hauiTheme) {
          window.hauiTheme.toggle();
        }
      });

      window.addEventListener('resize', function () {
        chartInstances.forEach(function (chartInstance) {
          chartInstance.resize();
        });
        gaugeChartInstances.forEach(function (gaugeInstance) {
          gaugeInstance.resize();
        });
      });

      loadLiveSnapshot().then(function () {
        connectLiveEventStream();
      });
    })();
  </script>
</body>
</html>
`;
}

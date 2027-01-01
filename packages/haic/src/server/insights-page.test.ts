import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {renderInsightsPageHtml} from './insights-page.js';

/**
 * Extract the bodies of all inline `<script>...</script>` elements from a
 * rendered HTML string using literal substring scanning instead of an HTML
 * regular expression, ignoring external `<script src="...">` tags.
 *
 * @param html - Rendered HTML document to inspect.
 * @returns Array of inline script bodies in document order.
 */
function extractInlineScripts(html: string): string[] {
  const openingTag = '<script>';
  const closingTag = '</script>';
  const inlineScripts: string[] = [];
  let searchOffset = 0;

  while (searchOffset < html.length) {
    const openingTagIndex = html.indexOf(openingTag, searchOffset);
    if (openingTagIndex === -1) {
      break;
    }

    const bodyStartIndex = openingTagIndex + openingTag.length;
    const closingTagIndex = html.indexOf(closingTag, bodyStartIndex);
    assert.notEqual(closingTagIndex, -1, 'Expected matching </script> closing tag');

    inlineScripts.push(html.slice(bodyStartIndex, closingTagIndex));
    searchOffset = closingTagIndex + closingTag.length;
  }

  return inlineScripts;
}

describe('insights-page', () => {
  it('renders all 10 chart containers, shared navigation, and root-relative URLs by default', () => {
    const html = renderInsightsPageHtml();

    assert.ok(html.includes('<title>HAIC — Insights</title>'));
    assert.ok(html.includes('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />'));
    assert.ok(html.includes('href="/" class="nav-tab active"'));
    assert.ok(html.includes('href="/settings" class="nav-tab"'));
    assert.ok(html.includes('href="/registry/dependency-graph" class="nav-tab"'));
    assert.ok(html.includes('<script src="/registry/dependency-graph/echarts.min.js"></script>'));
    assert.ok(html.includes('/api/insights/live'));
    assert.ok(html.includes('/api/insights/history'));
    assert.ok(html.includes('/registry/dependency-graph/events'));
    assert.ok(html.includes('AbortController'));
    assert.ok(html.includes('<header class="toolbar">'));
    assert.ok(html.includes('class="toolbar-title-group"'));
    assert.ok(html.includes('class="toolbar-controls"'));
    assert.ok(html.includes('class="stats-badge"'));
    assert.ok(html.includes('class="control-button"'));
    assert.ok(html.includes('Whole-Home Overview'));
    assert.ok(html.includes('Room Deep-Dive'));
    assert.ok(html.includes('Ventilation Sessions &amp; Effectiveness'));
    assert.ok(html.includes('id="effectiveness-session-select"'));
    assert.ok(html.includes('id="effectiveness-session-detail"'));
    assert.ok(html.includes('class="help-icon-button"'));
    assert.ok(html.includes('animation: false'));
    assert.ok(html.includes('buildMidnightMarkLines'));
    assert.ok(html.includes('Bridged (≤1h)'));
    assert.ok(html.includes('bridgedPreheatIntervals'));
    assert.ok(html.includes('Reason: Bridged Pre-heat (≤1h gap)'));

    const expectedContainerIds = [
      'room-gauges-grid',
      'chart-whole-home-matrix',
      'chart-necessity-breakdown',
      'chart-building-physics',
      'chart-room-radar',
      'chart-ventilation-gantt',
      'chart-heating-gantt',
      'chart-history-timeline',
      'chart-necessity-drivers-history',
      'chart-ventilation-effectiveness',
      'heating-decision-strip',
      'chart-heating-timeline',
      'chart-hourly-heatmap',
    ];

    for (const containerId of expectedContainerIds) {
      assert.ok(html.includes(`id="${containerId}"`), `Missing container ${containerId}`);
    }
  });

  it('prefixes asset, navigation, API, and EventSource URLs with ingressBasePath', () => {
    const ingressBasePath = '/api/hassio_ingress/sample_token';
    const html = renderInsightsPageHtml(ingressBasePath);

    assert.ok(html.includes(`href="${ingressBasePath}/favicon.svg"`));
    assert.ok(html.includes(`href="${ingressBasePath}/" class="nav-tab active"`));
    assert.ok(html.includes(`href="${ingressBasePath}/settings" class="nav-tab"`));
    assert.ok(html.includes(`src="${ingressBasePath}/registry/dependency-graph/echarts.min.js"`));
    assert.ok(html.includes(`const INGRESS_BASE_PATH = "${ingressBasePath}";`));

    const inlineScripts = extractInlineScripts(html);
    assert.ok(inlineScripts.length >= 2);
    for (const inlineScriptBody of inlineScripts) {
      assert.doesNotThrow(() => new Function(inlineScriptBody));
    }
  });
});

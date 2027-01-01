import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
  normalizeIngressBasePath,
  renderAppNavigationHtml,
  renderFaviconLinkHtml,
  renderSharedUiStyles,
  renderThemeSyncScript,
} from './ui-shell.js';

describe('ui-shell helpers', () => {
  it('normalizes X-Ingress-Path headers for root and prefixed paths', () => {
    assert.equal(normalizeIngressBasePath(undefined), '');
    assert.equal(normalizeIngressBasePath(''), '');
    assert.equal(normalizeIngressBasePath('/'), '');
    assert.equal(normalizeIngressBasePath('  ///  '), '');
    assert.equal(normalizeIngressBasePath('/api/hassio_ingress/token_value/'), '/api/hassio_ingress/token_value');
    assert.equal(normalizeIngressBasePath('/api/hassio_ingress/token_value///'), '/api/hassio_ingress/token_value');
    assert.equal(normalizeIngressBasePath('api/hassio_ingress/token_value/'), '/api/hassio_ingress/token_value');
    assert.equal(
      normalizeIngressBasePath(['/api/hassio_ingress/first_token/', '/api/hassio_ingress/second_token']),
      '/api/hassio_ingress/first_token',
    );
  });

  it('normalizes long repeated-slash X-Ingress-Path headers in linear time', () => {
    const repeatedLeadingSlashes = `${'/'.repeat(50_000)}segment`;
    const repeatedTrailingSlashes = `/segment${'/'.repeat(50_000)}`;

    assert.equal(normalizeIngressBasePath(repeatedLeadingSlashes), repeatedLeadingSlashes);
    assert.equal(normalizeIngressBasePath(repeatedTrailingSlashes), '/segment');
  });

  it('renders favicon link tags with optional Ingress prefix', () => {
    assert.equal(renderFaviconLinkHtml(), '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />');
    assert.equal(
      renderFaviconLinkHtml('/api/hassio_ingress/token_value'),
      '<link rel="icon" type="image/svg+xml" href="/api/hassio_ingress/token_value/favicon.svg" />',
    );
  });

  it('renders navigation tabs with active state and Ingress-prefixed hrefs', () => {
    const defaultNavigationHtml = renderAppNavigationHtml('dependency-graph', '');
    assert.ok(defaultNavigationHtml.includes('href="/registry/dependency-graph" class="nav-tab active"'));
    assert.equal(defaultNavigationHtml.includes('href="/settings"'), false);

    const customNavigationItems = [
      {id: 'insights', label: 'Insights', path: '/'},
      {id: 'settings', label: 'Settings', path: '/settings'},
      {id: 'dependency-graph', label: 'Dependency Graph', path: '/registry/dependency-graph'},
    ];

    const insightsNavigationHtml = renderAppNavigationHtml('insights', '/api/hassio_ingress/token_value', {
      navigationItems: customNavigationItems,
    });
    assert.ok(insightsNavigationHtml.includes('href="/api/hassio_ingress/token_value/" class="nav-tab active"'));
    assert.ok(insightsNavigationHtml.includes('href="/api/hassio_ingress/token_value/settings" class="nav-tab"'));
    assert.ok(
      insightsNavigationHtml.includes(
        'href="/api/hassio_ingress/token_value/registry/dependency-graph" class="nav-tab"',
      ),
    );

    const settingsNavigationHtml = renderAppNavigationHtml('settings', '/api/hassio_ingress/token_value', {
      navigationItems: customNavigationItems,
    });
    assert.ok(settingsNavigationHtml.includes('href="/api/hassio_ingress/token_value/" class="nav-tab"'));
    assert.ok(settingsNavigationHtml.includes('href="/api/hassio_ingress/token_value/settings" class="nav-tab active"'));
    assert.ok(
      settingsNavigationHtml.includes(
        'href="/api/hassio_ingress/token_value/registry/dependency-graph" class="nav-tab"',
      ),
    );
  });

  it('includes Home Assistant design tokens, dark theme overrides, and switch styles', () => {
    const sharedStyles = renderSharedUiStyles();
    assert.ok(sharedStyles.includes('--card-border-radius: 12px;'));
    assert.ok(sharedStyles.includes('--header-background: #ffffff;'));
    assert.ok(sharedStyles.includes('html[data-theme="dark"]'));
    assert.ok(sharedStyles.includes('.ha-switch'));
    assert.ok(sharedStyles.includes('.ha-switch:checked'));
  });

  it('renders the same-origin Ingress theme sync script with safe fallbacks', () => {
    const themeSyncScript = renderThemeSyncScript();
    assert.ok(themeSyncScript.startsWith('<script>'));
    assert.ok(themeSyncScript.endsWith('</script>'));
    assert.ok(themeSyncScript.includes('window.hauiTheme'));
    assert.ok(themeSyncScript.includes('"haui-theme"'));
    assert.ok(themeSyncScript.includes('--primary-background-color'));
    assert.ok(themeSyncScript.includes('--card-background-color'));
    assert.ok(themeSyncScript.includes('--primary-color'));
    assert.ok(themeSyncScript.includes('try {'));
    assert.ok(themeSyncScript.includes('catch'));
    assert.ok(themeSyncScript.includes('prefers-color-scheme: dark'));

    const scriptBody = themeSyncScript.slice('<script>'.length, -'</script>'.length);
    assert.doesNotThrow(() => new Function(scriptBody));

    const customThemeSyncScript = renderThemeSyncScript({storageKeyPrefix: 'haic'});
    assert.ok(customThemeSyncScript.includes('"haic-theme"'));
  });
});

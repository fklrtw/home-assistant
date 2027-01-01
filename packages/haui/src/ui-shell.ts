/**
 * Identifier of the top-level page currently rendered inside the shared web UI shell.
 */
export type ActiveUiPage = string;

/**
 * Navigation tab definition rendered by {@link renderAppNavigationHtml}.
 */
export interface UiNavigationItem {
  /** Unique identifier matched against `activePage`. */
  readonly id: string;
  /** Visible tab label. */
  readonly label: string;
  /** Root-relative path appended to `ingressBasePath` (e.g. `'/'`, `'/settings'`). */
  readonly path: string;
}

/**
 * Default navigation items used when callers omit explicit items.
 */
const DEFAULT_UI_NAVIGATION_ITEMS: readonly UiNavigationItem[] = [
  {id: 'dependency-graph', label: 'Dependency Graph', path: '/registry/dependency-graph'},
];

/**
 * Render the `<link rel="icon">` HTML tag pointing to the SVG favicon, prefixed with
 * the normalized Home Assistant Ingress base path when present.
 *
 * @param ingressBasePath - Normalized Ingress prefix (or `''` for root-relative URLs).
 * @returns HTML `<link>` element string for embedding inside `<head>`.
 */
export function renderFaviconLinkHtml(ingressBasePath = ''): string {
  const faviconHref = `${ingressBasePath}/favicon.svg`;

  return `<link rel="icon" type="image/svg+xml" href="${faviconHref}" />`;
}

/**
 * Normalize the `X-Ingress-Path` header injected by Home Assistant Supervisor Ingress.
 *
 * Strips trailing slashes in linear time without regular expressions (avoiding
 * polynomial ReDoS on uncontrolled header input) and ensures a leading slash
 * when non-empty so frontend `<a href>`, `<script src>`, and `fetch(...)` URLs
 * resolve identically under both Ingress (`/api/hassio_ingress/<token>/...`) and
 * direct local development (`/...`).
 *
 * @param rawHeader - Raw `x-ingress-path` header value from the incoming HTTP request.
 * @returns Normalized base path (e.g. `'/api/hassio_ingress/abc123'`) or `''`.
 */
export function normalizeIngressBasePath(rawHeader: string | string[] | undefined): string {
  const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

  if (typeof headerValue !== 'string') {
    return '';
  }

  const whitespaceTrimmedPath = headerValue.trim();
  let trimmedEndIndex = whitespaceTrimmedPath.length;

  // Strip trailing slashes with a linear backward scan instead of `/\/+$/` to avoid
  // polynomial ReDoS (CWE-1333) on uncontrolled `X-Ingress-Path` header values.
  while (trimmedEndIndex > 0 && whitespaceTrimmedPath[trimmedEndIndex - 1] === '/') {
    trimmedEndIndex -= 1;
  }

  const trimmedPath = whitespaceTrimmedPath.slice(0, trimmedEndIndex);

  if (trimmedPath.length === 0) {
    return '';
  }

  if (!trimmedPath.startsWith('/')) {
    return `/${trimmedPath}`;
  }

  return trimmedPath;
}

/**
 * Render the shared CSS theme tokens, layout shell, toolbar, navigation tabs,
 * form controls, and alert banners reused across web UI pages.
 *
 * @returns CSS stylesheet block suitable for embedding inside `<style>`.
 */
export function renderSharedUiStyles(): string {
  return `
    :root {
      color-scheme: light dark;
      --background-primary: #fafafa;
      --background-surface: #ffffff;
      --background-elevated: #f5f5f5;
      --header-background: #ffffff;
      --header-text: #212121;
      --border-subtle: #e0e0e0;
      --card-border-color: #e0e0e0;
      --card-border-radius: 12px;
      --text-primary: #212121;
      --text-secondary: #727272;
      --accent-primary: #03a9f4;
      --accent-hover: #009ac7;
      --badge-background: rgba(3, 169, 244, 0.12);
      --badge-text: #0277bd;
      --success-background: rgba(67, 160, 71, 0.12);
      --success-text: #2e7d32;
      --warning-background: rgba(255, 166, 0, 0.14);
      --warning-text: #e65100;
      --danger-background: rgba(219, 68, 55, 0.12);
      --danger-text: #c62828;
      --edge-color: #9e9e9e;
      --shadow-surface: none;
      --shadow-floating: 0 2px 8px rgba(0, 0, 0, 0.14);
    }

    html[data-theme="dark"] {
      --background-primary: #111111;
      --background-surface: #1c1c1c;
      --background-elevated: #282828;
      --header-background: #1c1c1c;
      --header-text: #e1e1e1;
      --border-subtle: rgba(225, 225, 225, 0.12);
      --card-border-color: rgba(225, 225, 225, 0.12);
      --text-primary: #e1e1e1;
      --text-secondary: #9b9b9b;
      --accent-primary: #03a9f4;
      --accent-hover: #29b6f6;
      --badge-background: rgba(3, 169, 244, 0.18);
      --badge-text: #4fc3f7;
      --success-background: rgba(67, 160, 71, 0.2);
      --success-text: #81c784;
      --warning-background: rgba(255, 166, 0, 0.2);
      --warning-text: #ffb74d;
      --danger-background: rgba(219, 68, 55, 0.2);
      --danger-text: #ef9a9a;
      --edge-color: #6b7280;
      --shadow-surface: none;
      --shadow-floating: 0 4px 16px rgba(0, 0, 0, 0.45);
    }

    * {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      width: 100%;
      font-family: Roboto, Noto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      -webkit-font-smoothing: antialiased;
      background-color: var(--background-primary);
      color: var(--text-primary);
    }

    .app-shell {
      display: flex;
      flex-direction: column;
      height: 100vh;
      width: 100vw;
    }

    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      min-height: 56px;
      padding: 0 16px;
      background-color: var(--header-background);
      color: var(--header-text);
      border-bottom: 1px solid var(--border-subtle);
      box-shadow: var(--shadow-surface);
      z-index: 10;
    }

    .toolbar-title-group {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      align-self: stretch;
      gap: 12px;
      margin-right: auto;
    }

    .toolbar-brand {
      font-size: 18px;
      font-weight: 500;
      letter-spacing: 0.01em;
      color: var(--header-text);
      margin-right: 4px;
    }

    .toolbar-nav {
      display: inline-flex;
      align-items: stretch;
      align-self: stretch;
      gap: 4px;
    }

    .nav-tab {
      display: inline-flex;
      align-items: center;
      padding: 16px 14px 14px;
      border-bottom: 2px solid transparent;
      font-size: 14px;
      font-weight: 500;
      text-decoration: none;
      color: var(--text-secondary);
      transition: border-color 0.15s ease, color 0.15s ease;
    }

    .nav-tab:hover {
      color: var(--header-text);
    }

    .nav-tab.active {
      color: var(--accent-primary);
      border-bottom-color: var(--accent-primary);
      font-weight: 500;
    }

    .toolbar-title {
      margin: 0;
      font-size: 16px;
      font-weight: 500;
      letter-spacing: 0.01em;
    }

    .stats-badge {
      display: inline-flex;
      align-items: center;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 500;
      background-color: var(--badge-background);
      color: var(--badge-text);
    }

    .timestamp-text {
      font-size: 12px;
      color: var(--text-secondary);
    }

    .toolbar-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      padding: 8px 0;
    }

    .control-input,
    .control-select {
      height: 36px;
      padding: 0 12px;
      border-radius: 8px;
      border: 1px solid var(--border-subtle);
      background-color: var(--background-surface);
      color: var(--text-primary);
      font-family: inherit;
      font-size: 13px;
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }

    .control-input {
      min-width: 190px;
    }

    .control-input:focus,
    .control-select:focus {
      border-color: var(--accent-primary);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent-primary) 25%, transparent);
    }

    .control-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 34px;
      padding: 0 14px;
      border-radius: 9999px;
      border: 1px solid var(--border-subtle);
      background-color: transparent;
      color: var(--text-primary);
      font-family: inherit;
      font-size: 13px;
      font-weight: 500;
      outline: none;
      cursor: pointer;
      transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
    }

    .control-button:focus-visible {
      border-color: var(--accent-primary);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent-primary) 25%, transparent);
    }

    .control-button:hover:not(:disabled) {
      background-color: var(--background-elevated);
      border-color: var(--accent-primary);
    }

    .control-button:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .control-button[aria-pressed="true"] {
      background-color: var(--badge-background);
      color: var(--badge-text);
      border-color: var(--accent-primary);
    }

    .control-button.primary {
      background-color: var(--accent-primary);
      border-color: var(--accent-primary);
      color: #ffffff;
    }

    .control-button.primary:hover:not(:disabled) {
      background-color: var(--accent-hover);
      border-color: var(--accent-hover);
    }

    .ha-switch {
      appearance: none;
      -webkit-appearance: none;
      position: relative;
      display: inline-block;
      width: 38px;
      height: 22px;
      margin: 0;
      border-radius: 9999px;
      background-color: var(--border-subtle);
      border: 1px solid transparent;
      cursor: pointer;
      vertical-align: middle;
      transition: background-color 0.18s ease, box-shadow 0.15s ease;
    }

    .ha-switch::before {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background-color: #ffffff;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
      transition: transform 0.18s ease;
    }

    .ha-switch:checked {
      background-color: var(--accent-primary);
    }

    .ha-switch:checked::before {
      transform: translateX(16px);
    }

    .ha-switch:focus-visible {
      outline: none;
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent-primary) 30%, transparent);
    }

    .ha-switch:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .error-banner {
      position: absolute;
      top: 16px;
      left: 50%;
      transform: translateX(-50%);
      padding: 10px 16px;
      border-radius: 10px;
      background-color: #d32f2f;
      color: #ffffff;
      font-size: 13px;
      font-weight: 500;
      box-shadow: var(--shadow-floating);
      z-index: 20;
      display: none;
    }
  `;
}

/**
 * Render the shared top-level navigation tabs with Ingress-prefixed hrefs.
 *
 * Host applications may pass custom `brandLabel` and `navigationItems` so
 * `@fklrtw/haui` stays independent of any single app's routes or branding.
 *
 * @param activePage - Currently active page identifier.
 * @param ingressBasePath - Normalized Ingress prefix (or `''` for root-relative URLs).
 * @param options - Optional brand label and navigation item list.
 * @returns HTML string for the brand label and navigation bar.
 */
export function renderAppNavigationHtml(
  activePage: ActiveUiPage,
  ingressBasePath: string,
  options: {
    brandLabel?: string;
    navigationItems?: readonly UiNavigationItem[];
  } = {},
): string {
  const brandLabel = options.brandLabel ?? 'App';
  const navigationItems = options.navigationItems ?? DEFAULT_UI_NAVIGATION_ITEMS;
  const navigationLinksHtml = navigationItems
    .map((item) => {
      const href = `${ingressBasePath}${item.path}`;
      const activeClass = activePage === item.id ? ' active' : '';
      return `      <a href="${href}" class="nav-tab${activeClass}">${item.label}</a>`;
    })
    .join('\n');

  return `
    <span class="toolbar-brand">${brandLabel}</span>
    <nav class="toolbar-nav" aria-label="Primary navigation">
${navigationLinksHtml}
    </nav>
  `;
}

/**
 * Optional configuration for {@link renderThemeSyncScript}.
 */
export interface ThemeSyncScriptOptions {
  /**
   * Prefix applied to the `localStorage` theme preference key (`<prefix>-theme`).
   * Defaults to `'haui'`.
   */
  storageKeyPrefix?: string | undefined;
}

/**
 * Render the shared inline JavaScript helper (`window.hauiTheme`) that synchronizes
 * Home Assistant's live CSS custom properties when running inside same-origin
 * Supervisor Ingress and manages light/dark theme persistence in `localStorage`.
 *
 * When embedded inside a Home Assistant Ingress `<iframe>`, the script safely
 * inspects `window.parent.document` inside a `try`/`catch` block, maps active
 * Home Assistant theme variables onto `@fklrtw/haui`'s CSS custom properties, and infers
 * light vs. dark mode from `--primary-background-color` luminance when no manual
 * theme override is stored. In standalone dev mode, it falls back to
 * `localStorage` and `prefers-color-scheme`.
 *
 * @param options - Optional storage key prefix overrides.
 * @returns Inline `<script>` element string ready for embedding in HTML pages.
 */
export function renderThemeSyncScript(options: ThemeSyncScriptOptions = {}): string {
  const storageKeyPrefix = options.storageKeyPrefix ?? 'haui';
  const themeStorageKeyLiteral = JSON.stringify(`${storageKeyPrefix}-theme`);

  return `<script>
    (function initializeHauiThemeHelper() {
      const THEME_STORAGE_KEY = ${themeStorageKeyLiteral};
      const HOME_ASSISTANT_TOKEN_MAPPING = [
        ['--primary-background-color', '--background-primary'],
        ['--card-background-color', '--background-surface'],
        ['--secondary-background-color', '--background-elevated'],
        ['--app-header-background-color', '--header-background'],
        ['--app-header-text-color', '--header-text'],
        ['--divider-color', '--border-subtle'],
        ['--ha-card-border-color', '--card-border-color'],
        ['--ha-card-border-radius', '--card-border-radius'],
        ['--primary-text-color', '--text-primary'],
        ['--secondary-text-color', '--text-secondary'],
        ['--primary-color', '--accent-primary'],
        ['--dark-primary-color', '--accent-hover'],
        ['--success-color', '--success-text'],
        ['--warning-color', '--warning-text'],
        ['--error-color', '--danger-text'],
      ];

      let activeTheme = 'light';
      let themeChangeCallback = null;

      function parseColorRgb(rawColor) {
        if (typeof rawColor !== 'string') {
          return null;
        }
        const trimmedColor = rawColor.trim();
        if (trimmedColor.startsWith('#')) {
          const hexBody = trimmedColor.slice(1);
          if (hexBody.length === 3) {
            const red = parseInt(hexBody[0] + hexBody[0], 16);
            const green = parseInt(hexBody[1] + hexBody[1], 16);
            const blue = parseInt(hexBody[2] + hexBody[2], 16);
            if (Number.isFinite(red) && Number.isFinite(green) && Number.isFinite(blue)) {
              return [red, green, blue];
            }
          } else if (hexBody.length === 6) {
            const red = parseInt(hexBody.slice(0, 2), 16);
            const green = parseInt(hexBody.slice(2, 4), 16);
            const blue = parseInt(hexBody.slice(4, 6), 16);
            if (Number.isFinite(red) && Number.isFinite(green) && Number.isFinite(blue)) {
              return [red, green, blue];
            }
          }
          return null;
        }

        const rgbMatch = trimmedColor.match(/^rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)/i);
        if (rgbMatch) {
          return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
        }
        return null;
      }

      function isDarkColor(rawColor) {
        const rgbChannels = parseColorRgb(rawColor);
        if (!rgbChannels) {
          return null;
        }
        const relativeLuminance =
          (0.2126 * rgbChannels[0] + 0.7152 * rgbChannels[1] + 0.0722 * rgbChannels[2]) / 255;
        return relativeLuminance < 0.5;
      }

      function clearSyncedTokenOverrides() {
        const rootStyle = document.documentElement.style;
        for (let index = 0; index < HOME_ASSISTANT_TOKEN_MAPPING.length; index++) {
          rootStyle.removeProperty(HOME_ASSISTANT_TOKEN_MAPPING[index][1]);
        }
      }

      function syncParentHomeAssistantTheme() {
        try {
          if (!window.parent || window.parent === window || !window.parent.document) {
            return null;
          }
          const parentDocument = window.parent.document;
          const homeAssistantElement = parentDocument.querySelector('home-assistant');
          const sourceElement = homeAssistantElement || parentDocument.documentElement;
          if (!sourceElement) {
            return null;
          }

          const computedParentStyle = window.parent.getComputedStyle(sourceElement);
          const rootStyle = document.documentElement.style;
          let syncedTokenCount = 0;
          let detectedPrimaryBackground = '';

          for (let index = 0; index < HOME_ASSISTANT_TOKEN_MAPPING.length; index++) {
            const sourceVariable = HOME_ASSISTANT_TOKEN_MAPPING[index][0];
            const targetVariable = HOME_ASSISTANT_TOKEN_MAPPING[index][1];
            const variableValue = computedParentStyle.getPropertyValue(sourceVariable).trim();
            if (variableValue) {
              rootStyle.setProperty(targetVariable, variableValue);
              syncedTokenCount += 1;
              if (sourceVariable === '--primary-background-color') {
                detectedPrimaryBackground = variableValue;
              }
            }
          }

          if (syncedTokenCount === 0) {
            return null;
          }

          const inferredDark = isDarkColor(detectedPrimaryBackground);
          return inferredDark === null ? 'light' : inferredDark ? 'dark' : 'light';
        } catch (ignoredError) {
          return null;
        }
      }

      function initialize(onThemeChange) {
        themeChangeCallback = typeof onThemeChange === 'function' ? onThemeChange : null;

        let storedTheme = null;
        try {
          storedTheme = window.localStorage ? window.localStorage.getItem(THEME_STORAGE_KEY) : null;
        } catch (ignoredError) {
          storedTheme = null;
        }

        if (storedTheme === 'light' || storedTheme === 'dark') {
          activeTheme = storedTheme;
          clearSyncedTokenOverrides();
        } else {
          const syncedTheme = syncParentHomeAssistantTheme();
          if (syncedTheme) {
            activeTheme = syncedTheme;
          } else {
            const prefersDark =
              window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
            activeTheme = prefersDark ? 'dark' : 'light';
          }
        }

        document.documentElement.setAttribute('data-theme', activeTheme);
        return activeTheme;
      }

      function toggle() {
        activeTheme = activeTheme === 'dark' ? 'light' : 'dark';
        clearSyncedTokenOverrides();
        document.documentElement.setAttribute('data-theme', activeTheme);
        try {
          if (window.localStorage) {
            window.localStorage.setItem(THEME_STORAGE_KEY, activeTheme);
          }
        } catch (ignoredError) {
          // Ignore storage errors in restricted contexts.
        }
        if (themeChangeCallback) {
          themeChangeCallback(activeTheme);
        }
        return activeTheme;
      }

      function getTheme() {
        return activeTheme;
      }

      window.hauiTheme = {
        initialize: initialize,
        toggle: toggle,
        getTheme: getTheme,
      };
    })();
  </script>`;
}

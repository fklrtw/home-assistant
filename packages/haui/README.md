# @fklrtw/haui

Shared ingress-safe Home Assistant UI shell, HTTP request handler helpers, and Apache ECharts dependency graph inspector for TypeScript / Node.js (`>=22`, ESM).

Part of the [`fklrtw/home-assistant`](https://github.com/fklrtw/home-assistant) monorepo.

## Installation

```bash
npm install @fklrtw/haui @fklrtw/has
```

## Quick Start

```ts
import http from 'node:http';
import {
  createHauiRequestHandler,
  normalizeIngressBasePath,
  renderAppNavigationHtml,
  renderSharedUiStyles,
} from '@fklrtw/haui';

const requestHandler = createHauiRequestHandler({
  logger,
  getRuntime: () => runtime,
  getIngressMode: () => Boolean(process.env.SUPERVISOR_TOKEN),
  renderGraphPage: ({basePath}) => {
    const normalizedBasePath = normalizeIngressBasePath(basePath);
    return `<!doctype html><html><head><style>${renderSharedUiStyles()}</style></head><body>${renderAppNavigationHtml({
      appName: 'My HA App',
      activePage: 'graph',
      basePath: normalizedBasePath,
      items: [],
    })}</body></html>`;
  },
});

http.createServer(requestHandler).listen(8080);
```

## Key Exports

- **HTTP server helpers:** `createHauiRequestHandler`, `isIngressProxyAddress`, `sendJsonResponse`, `sendNotInitializedResponse`
- **Ingress-safe UI shell:** `normalizeIngressBasePath`, `renderAppNavigationHtml`, `renderFaviconLinkHtml`, `renderSharedUiStyles`, `renderThemeSyncScript`
- **Dependency graph inspector:** `buildDependencyGraphData`, `renderDependencyGraphHtml`, `resolveEchartsScriptPath`, `classifyEntityRole`, `computeTopologicalDepths`, `DEPENDENCY_GRAPH_CATEGORIES`

## License

MIT © 2026 fklrtw

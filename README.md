# fklrtw's Home Assistant

Home Assistant app repository and reusable TypeScript libraries maintained by **fklrtw**.

## Install in Home Assistant

1. Open Home Assistant and navigate to **Settings → Apps → App Store → ⋮ (top right) → Repositories**.
2. Add the repository URL:
   ```text
   https://github.com/fklrtw/home-assistant
   ```
3. Refresh the App Store and install **@fklrtw/haic**.

Pre-built multi-architecture images (`amd64` and `aarch64`) are published to GitHub Container Registry (`ghcr.io/fklrtw/haic:<version>`).

## Workspace Packages

| Package | Path | Publishable | Description |
| --- | --- | --- | --- |
| `@fklrtw/has` | [`packages/has/`](packages/has/) | npm | Headless signalized Home Assistant reactive entity graph engine. |
| `@fklrtw/haui` | [`packages/haui/`](packages/haui/) | npm | Shared ingress-safe UI shell and Apache ECharts dependency graph inspector. |
| `@fklrtw/haic` | [`packages/haic/`](packages/haic/) | GHCR / HA App | Indoor climate monitoring and ventilation necessity Home Assistant app. |

## Development

```bash
npm ci
npm run typecheck
npm run build
npm test
```

### Local Testing Builds

- Build the container image from the repository root:
  ```bash
  docker build -f packages/haic/Dockerfile .
  ```
- Package a local Home Assistant ZIP archive for `/addons/local/` (automatically strips `image:` inside the ZIP so Home Assistant builds from your local `Dockerfile`):
  ```bash
  npm run package
  ```

## Releasing

Versioning is automated with **`release-please`** using Conventional Commits (`fix:` → patch, `feat:` → minor, `feat!:` / `BREAKING CHANGE:` → major):

1. Push Conventional Commits to `main`. The **Release** GitHub Actions workflow opens or updates a rolling **Release PR** that independently bumps affected packages, updates `CHANGELOG.md` files, updates internal workspace dependencies (`node-workspace` plugin), and syncs `packages/haic/config.yaml`.
2. Merging that Release PR creates the GitHub release/tags, publishes unpublished library packages (`@fklrtw/has`, `@fklrtw/haui`) to npm via **OIDC Trusted Publishing** (`--provenance`, no stored npm token), and builds/pushes missing multi-arch app images to `ghcr.io/fklrtw/<app>:<version>`.

## Attribution

The `@fklrtw/haic` app icon and logo are based on the `air-filter` glyph from [Pictogrammers Material Design Icons](https://pictogrammers.com/library/mdi/), licensed under the Apache License 2.0.

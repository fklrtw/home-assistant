# Manual Setup Guide

One-time steps to finish connecting GitHub, GitHub Container Registry (GHCR), npm Trusted Publishing (OIDC), and Home Assistant for `fklrtw/home-assistant`.

---

## 1. Create & Configure the GitHub Repository

1. Create a **public** repository on GitHub at `https://github.com/fklrtw/home-assistant`.
2. Add it as your `origin` remote and push `main`:
   ```bash
   git remote add origin https://github.com/fklrtw/home-assistant.git
   git push -u origin main
   ```
3. In GitHub, go to **Settings → Actions → General → Workflow permissions** and enable:
   - **Read and write permissions**
   - **Allow GitHub Actions to create and approve pull requests** (required so `release-please` can open and update Release PRs).

---

## 2. Publish Initial npm Packages & Configure OIDC Trusted Publishing

Because npm's **Trusted Publishers** settings page only exists after a package has been created on npmjs.com, each brand-new package needs a **one-time manual publish** first.

1. Build all workspace packages:
   ```bash
   npm run build
   ```
2. Publish in topological order (`@fklrtw/has` before `@fklrtw/haui`):
   ```bash
   npm publish --workspace=@fklrtw/has --access public
   npm publish --workspace=@fklrtw/haui --access public
   ```
3. On [npmjs.com](https://www.npmjs.com/), open **Settings → Trusted Publishers → GitHub Actions** for **both** `@fklrtw/has` and `@fklrtw/haui`, and configure:
   - **Organization or user:** `fklrtw`
   - **Repository:** `home-assistant`
   - **Workflow filename:** `release.yaml`
   - **Environment name:** *(leave blank)*
4. Do **not** add `NPM_TOKEN` or `NODE_AUTH_TOKEN` as GitHub repository secrets. Future publishes in [`.github/workflows/release.yaml`](.github/workflows/release.yaml) authenticate automatically via GitHub OIDC (`permissions: id-token: write`) with `--provenance`.

---

## 3. Trigger First GHCR Image Build & Make Package Public

1. Pushing to `main` automatically runs [`.github/workflows/release.yaml`](.github/workflows/release.yaml) (you can also trigger it manually under **Actions → Release → Run workflow**).
2. Wait until `ghcr.io/fklrtw/haic:0.0.1` has been built and pushed for `linux/amd64` and `linux/arm64`.
3. On GitHub, open the `haic` package (**Packages → haic → Package settings → Change visibility → Public**) so Home Assistant can pull the image without registry credentials.

---

## 4. Install in Home Assistant

1. Open Home Assistant and go to **Settings → Apps → App Store → ⋮ (top right) → Repositories**.
2. Add:
   ```text
   https://github.com/fklrtw/home-assistant
   ```
3. Refresh the App Store and install **@fklrtw/haic**.

---

## 5. Ongoing Release Workflow

1. Commit and push Conventional Commits (`fix:`, `feat:`, `feat!:`, etc.) to `main`.
2. `release-please` opens or updates a rolling Release PR that independently bumps affected packages, updates `CHANGELOG.md` files, updates internal workspace dependencies, and syncs `packages/haic/config.yaml`.
3. Merging that Release PR automatically:
   - publishes any new `@fklrtw/has` / `@fklrtw/haui` versions to npm via OIDC Trusted Publishing (`--provenance`),
   - creates component git tags and GitHub releases (e.g. `has-v0.0.3`, `haui-v0.0.3`, `haic-v0.0.2`), and
   - builds and pushes any missing multi-arch `ghcr.io/fklrtw/<app>:<version>` images to GHCR.

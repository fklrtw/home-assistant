import * as path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseCliArguments, resolveAddonPackage} from './addon-utils.js';
import {packageAddon, packageAllAddons, type PackageAddonResult} from './package-addon.js';
import {syncAddonVersion, syncAllAddonVersions, type SyncedAddonVersionResult} from './sync-addon-version.js';

/**
 * Options for {@link releaseAddon}.
 */
export interface ReleaseAddonOptions {
  /**
   * Optional add-on directory name (`haic`) or npm package name (`@fklrtw/haic`).
   * Auto-selected when the monorepo contains exactly one add-on package.
   */
  app?: string | undefined;

  /**
   * Optional custom output path for the generated `.zip` file (single-app mode only).
   */
  outputPath?: string | undefined;

  /**
   * When `true`, syncs and packages every discovered add-on under `packages/<app>/`.
   */
  all?: boolean | undefined;
}

/**
 * Result returned by {@link releaseAddon}.
 */
export interface ReleaseAddonResult {
  /**
   * Version synchronization results applied before packaging.
   */
  syncedVersions: SyncedAddonVersionResult[];

  /**
   * Archive results produced after version synchronization.
   */
  packagedAddons: PackageAddonResult[];
}

/**
 * Synchronize `config.yaml` version(s) from `package.json` and build Home Assistant
 * add-on ZIP archive(s) in a single command so CLI flags forward cleanly.
 *
 * @param repositoryRootPath - Monorepo root directory.
 * @param options - Target app selection, optional output path, or `--all`.
 * @returns Synced versions and generated archive metadata.
 */
export async function releaseAddon(
  repositoryRootPath: string,
  options: ReleaseAddonOptions = {},
): Promise<ReleaseAddonResult> {
  if (options.all) {
    if (typeof options.app !== 'undefined' || typeof options.outputPath !== 'undefined') {
      throw new Error('Cannot combine --all with --app or --output.');
    }

    const syncedVersions = await syncAllAddonVersions(repositoryRootPath);
    const packagedAddons = await packageAllAddons(repositoryRootPath);

    return {syncedVersions, packagedAddons};
  }

  const addonPackage = await resolveAddonPackage(repositoryRootPath, options.app);
  const syncedVersion = await syncAddonVersion(repositoryRootPath, {
    app: addonPackage.directoryName,
  });
  const packageResult = await packageAddon(repositoryRootPath, {
    app: addonPackage.directoryName,
    outputPath: options.outputPath,
  });

  return {
    syncedVersions: [{app: addonPackage.directoryName, version: syncedVersion}],
    packagedAddons: [packageResult],
  };
}

const currentModuleFilePath = fileURLToPath(import.meta.url);
const executedScriptPath = process.argv[1] ? path.resolve(process.argv[1]) : '';

if (executedScriptPath === currentModuleFilePath) {
  const repositoryRootPath = path.resolve(path.dirname(currentModuleFilePath), '..');
  const parsedArguments = parseCliArguments(process.argv.slice(2));
  const resolvedOutputPath = parsedArguments.outputPath ?? parsedArguments.positional[0];

  const releaseResult = await releaseAddon(repositoryRootPath, {
    app: parsedArguments.app,
    outputPath: resolvedOutputPath,
    all: parsedArguments.all,
  });

  for (const syncedResult of releaseResult.syncedVersions) {
    console.info(`Synced packages/${syncedResult.app}/config.yaml version to ${syncedResult.version}.`);
  }

  for (const packageResult of releaseResult.packagedAddons) {
    console.info(
      `Created ${packageResult.outputPath} for ${packageResult.app} (${packageResult.entryPaths.length} files, ${packageResult.byteLength} bytes).`,
    );
  }
}

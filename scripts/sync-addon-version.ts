import {readFile, writeFile} from 'node:fs/promises';
import * as path from 'node:path';
import {fileURLToPath} from 'node:url';
import {discoverAddonPackages, parseCliArguments, resolveAddonPackage} from './addon-utils.js';

/**
 * Pattern matching a valid semantic or pre-release version string safe for unescaped YAML scalars.
 */
const VALID_VERSION_PATTERN = /^[a-zA-Z0-9._+-]+$/;

/**
 * Pattern matching the top-level `version:` line in `config.yaml`, preserving prefix,
 * optional quote style, and trailing whitespace or inline comments.
 */
const CONFIG_YAML_VERSION_LINE_PATTERN = /^(version:\s*)(["']?)([^"'\r\n#]+?)\2(\s*(?:#.*)?)$/m;

/**
 * Options for {@link syncAddonVersion}.
 */
export interface SyncAddonVersionOptions {
  /**
   * Optional add-on directory name (`haic`) or npm package name (`@fklrtw/haic`).
   * Auto-selected when the monorepo contains exactly one add-on package.
   */
  app?: string | undefined;

  /**
   * Optional explicit version override; defaults to `packages/<app>/package.json`'s `version`.
   */
  explicitVersion?: string | undefined;
}

/**
 * Result returned by {@link syncAllAddonVersions} for each synced add-on package.
 */
export interface SyncedAddonVersionResult {
  /**
   * Workspace directory name of the synced add-on.
   */
  app: string;

  /**
   * Normalized version string written to `packages/<app>/config.yaml`.
   */
  version: string;
}

/**
 * Replace the top-level `version:` field in a `config.yaml` string while preserving
 * surrounding fields, indentation, quote style, and inline comments.
 *
 * @param configYamlContent - Raw UTF-8 contents of `config.yaml`.
 * @param newVersion - Target version string to write.
 * @returns Updated `config.yaml` contents.
 * @throws Error if `newVersion` is empty/invalid or if `config.yaml` has no top-level `version` field.
 */
export function updateConfigYamlVersion(configYamlContent: string, newVersion: string): string {
  const normalizedVersion = newVersion.trim();

  if (normalizedVersion.length === 0 || !VALID_VERSION_PATTERN.test(normalizedVersion)) {
    throw new Error(
      `Invalid add-on version "${newVersion}". Expected a non-empty version containing only letters, digits, ".", "_", "+", or "-".`,
    );
  }

  const versionLineMatch = configYamlContent.match(CONFIG_YAML_VERSION_LINE_PATTERN);

  if (!versionLineMatch) {
    throw new Error('config.yaml is missing a top-level "version" field.');
  }

  return configYamlContent.replace(
    CONFIG_YAML_VERSION_LINE_PATTERN,
    (_matchedLine, prefix: string, quoteCharacter: string, _previousVersion: string, suffix: string) => {
      const effectiveQuote = quoteCharacter || '"';
      return `${prefix}${effectiveQuote}${normalizedVersion}${effectiveQuote}${suffix}`;
    },
  );
}

/**
 * Synchronize the `version` field in `packages/<app>/config.yaml` with
 * `packages/<app>/package.json` (or an explicit version override).
 *
 * @param repositoryRootPath - Monorepo root directory containing `packages/<app>/`.
 * @param optionsOrExplicitVersion - Optional explicit version override string (legacy) or {@link SyncAddonVersionOptions}.
 * @returns The normalized version string written to `packages/<app>/config.yaml`.
 */
export async function syncAddonVersion(
  repositoryRootPath: string,
  optionsOrExplicitVersion?: string | SyncAddonVersionOptions,
): Promise<string> {
  const normalizedOptions: SyncAddonVersionOptions =
    typeof optionsOrExplicitVersion === 'string'
      ? {explicitVersion: optionsOrExplicitVersion}
      : (optionsOrExplicitVersion ?? {});

  const addonPackage = await resolveAddonPackage(repositoryRootPath, normalizedOptions.app);
  const appDirectoryPath = path.join(repositoryRootPath, 'packages', addonPackage.directoryName);
  let targetVersion = normalizedOptions.explicitVersion;

  if (typeof targetVersion === 'undefined') {
    const packageJsonPath = path.join(appDirectoryPath, 'package.json');
    const packageJsonRaw = await readFile(packageJsonPath, 'utf8');
    const parsedPackageJson = JSON.parse(packageJsonRaw) as {version?: unknown};

    if (typeof parsedPackageJson.version !== 'string' || parsedPackageJson.version.trim().length === 0) {
      throw new Error(`packages/${addonPackage.directoryName}/package.json is missing a non-empty string "version" field.`);
    }

    targetVersion = parsedPackageJson.version;
  }

  const configYamlPath = path.join(appDirectoryPath, 'config.yaml');
  const configYamlContent = await readFile(configYamlPath, 'utf8');
  const updatedConfigYamlContent = updateConfigYamlVersion(configYamlContent, targetVersion);

  await writeFile(configYamlPath, updatedConfigYamlContent, 'utf8');

  return targetVersion.trim();
}

/**
 * Synchronize `config.yaml` versions for every Home Assistant add-on discovered under `packages/<app>/`.
 *
 * @param repositoryRootPath - Monorepo root directory.
 * @returns List of synced add-on directory names and versions.
 */
export async function syncAllAddonVersions(
  repositoryRootPath: string,
): Promise<SyncedAddonVersionResult[]> {
  const discoveredAddons = await discoverAddonPackages(repositoryRootPath);
  const syncedResults: SyncedAddonVersionResult[] = [];

  for (const addonPackage of discoveredAddons) {
    const syncedVersion = await syncAddonVersion(repositoryRootPath, {
      app: addonPackage.directoryName,
    });
    syncedResults.push({
      app: addonPackage.directoryName,
      version: syncedVersion,
    });
  }

  return syncedResults;
}

const currentModuleFilePath = fileURLToPath(import.meta.url);
const executedScriptPath = process.argv[1] ? path.resolve(process.argv[1]) : '';

if (executedScriptPath === currentModuleFilePath) {
  const repositoryRootPath = path.resolve(path.dirname(currentModuleFilePath), '..');
  const parsedArguments = parseCliArguments(process.argv.slice(2));
  const explicitVersion = parsedArguments.version ?? parsedArguments.positional[0];

  if (parsedArguments.all || (typeof parsedArguments.app === 'undefined' && typeof explicitVersion === 'undefined')) {
    const syncedResults = await syncAllAddonVersions(repositoryRootPath);
    for (const syncedResult of syncedResults) {
      console.info(`Synced packages/${syncedResult.app}/config.yaml version to ${syncedResult.version}.`);
    }
  } else {
    const addonPackage = await resolveAddonPackage(repositoryRootPath, parsedArguments.app);
    const syncedVersion = await syncAddonVersion(repositoryRootPath, {
      app: addonPackage.directoryName,
      explicitVersion,
    });

    console.info(`Synced packages/${addonPackage.directoryName}/config.yaml version to ${syncedVersion}.`);
  }
}

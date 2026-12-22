import {readdir, readFile, stat} from 'node:fs/promises';
import * as path from 'node:path';

/**
 * Metadata describing a Home Assistant add-on package discovered under `packages/<app>/`.
 */
export interface DiscoveredAddonPackage {
  /**
   * Workspace directory name under `packages/` (e.g. `'haic'`).
   */
  directoryName: string;

  /**
   * Package name declared in `package.json` (e.g. `'@fklrtw/haic'`).
   */
  packageName: string;

  /**
   * Forward-slash path relative to the repository root (e.g. `'packages/haic'`).
   */
  relativeDirectoryPath: string;
}

/**
 * Parsed command-line arguments shared across add-on helper scripts.
 */
export interface ParsedAddonCliArguments {
  /**
   * Requested add-on app name (directory name or npm package name).
   */
  app?: string | undefined;

  /**
   * Optional explicit output path for the generated ZIP archive.
   */
  outputPath?: string | undefined;

  /**
   * Optional explicit version override for `sync-addon-version`.
   */
  version?: string | undefined;

  /**
   * Whether the caller requested operating on every discovered add-on package.
   */
  all: boolean;

  /**
   * Remaining positional non-flag arguments in order.
   */
  positional: string[];
}

/**
 * Minimal subset of a workspace `package.json` used to resolve internal dependencies.
 */
interface WorkspacePackageManifest {
  name?: unknown;
  dependencies?: unknown;
  optionalDependencies?: unknown;
  peerDependencies?: unknown;
}

/**
 * Check whether `targetPath` exists and is a regular file.
 *
 * @param targetPath - Absolute filesystem path to inspect.
 * @returns `true` if `targetPath` is a regular file, otherwise `false`.
 */
async function isRegularFile(targetPath: string): Promise<boolean> {
  try {
    const fileStats = await stat(targetPath);
    return fileStats.isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

/**
 * Discover all Home Assistant add-on packages under `packages/<app>/` by locating
 * subdirectories containing both `package.json` and `config.yaml`.
 *
 * @param repositoryRootPath - Monorepo root directory.
 * @returns Sorted list of {@link DiscoveredAddonPackage} entries.
 */
export async function discoverAddonPackages(
  repositoryRootPath: string,
): Promise<DiscoveredAddonPackage[]> {
  const packagesDirectoryPath = path.join(repositoryRootPath, 'packages');
  const directoryEntries = await readdir(packagesDirectoryPath, {withFileTypes: true});
  const discoveredAddons: DiscoveredAddonPackage[] = [];

  for (const directoryEntry of directoryEntries) {
    if (!directoryEntry.isDirectory()) {
      continue;
    }

    const packageDirectoryPath = path.join(packagesDirectoryPath, directoryEntry.name);
    const packageJsonPath = path.join(packageDirectoryPath, 'package.json');
    const configYamlPath = path.join(packageDirectoryPath, 'config.yaml');

    const [hasPackageJson, hasConfigYaml] = await Promise.all([
      isRegularFile(packageJsonPath),
      isRegularFile(configYamlPath),
    ]);

    if (!hasPackageJson || !hasConfigYaml) {
      continue;
    }

    const packageJsonRaw = await readFile(packageJsonPath, 'utf8');
    const parsedManifest = JSON.parse(packageJsonRaw) as WorkspacePackageManifest;
    const packageName =
      typeof parsedManifest.name === 'string' && parsedManifest.name.trim().length > 0
        ? parsedManifest.name.trim()
        : directoryEntry.name;

    discoveredAddons.push({
      directoryName: directoryEntry.name,
      packageName,
      relativeDirectoryPath: `packages/${directoryEntry.name}`,
    });
  }

  return discoveredAddons.sort((leftAddon, rightAddon) =>
    leftAddon.directoryName.localeCompare(rightAddon.directoryName),
  );
}

/**
 * Format a list of discovered add-on packages for inclusion in error messages.
 *
 * @param addonPackages - Discovered add-on packages.
 * @returns Human-readable comma-separated summary.
 */
function formatAvailableAddons(addonPackages: readonly DiscoveredAddonPackage[]): string {
  return addonPackages
    .map((addonPackage) => `${addonPackage.directoryName} (${addonPackage.packageName})`)
    .join(', ');
}

/**
 * Resolve a single target Home Assistant add-on package.
 *
 * - If `requestedApp` is provided, matches by directory name (`haic`) or npm package name (`@fklrtw/haic`).
 * - If `requestedApp` is omitted and exactly one add-on exists, returns it automatically.
 * - If `requestedApp` is omitted and multiple add-ons exist, throws an error listing available choices.
 *
 * @param repositoryRootPath - Monorepo root directory.
 * @param requestedApp - Optional explicit add-on directory name or npm package name.
 * @returns Resolved {@link DiscoveredAddonPackage}.
 */
export async function resolveAddonPackage(
  repositoryRootPath: string,
  requestedApp?: string,
): Promise<DiscoveredAddonPackage> {
  const discoveredAddons = await discoverAddonPackages(repositoryRootPath);

  if (discoveredAddons.length === 0) {
    throw new Error('No Home Assistant add-on packages found under packages/*/ (expected package.json and config.yaml).');
  }

  const normalizedRequest = requestedApp?.trim();

  if (normalizedRequest && normalizedRequest.length > 0) {
    const matchingAddon = discoveredAddons.find(
      (addonPackage) =>
        addonPackage.directoryName === normalizedRequest ||
        addonPackage.packageName === normalizedRequest,
    );

    if (!matchingAddon) {
      throw new Error(
        `Unknown add-on package "${normalizedRequest}". Available add-ons: ${formatAvailableAddons(discoveredAddons)}.`,
      );
    }

    return matchingAddon;
  }

  if (discoveredAddons.length === 1) {
    return discoveredAddons[0]!;
  }

  throw new Error(
    `Multiple add-on packages found (${formatAvailableAddons(discoveredAddons)}). Specify --app <name> or --all.`,
  );
}

/**
 * Extract dependency package names from a parsed `package.json` manifest across
 * `dependencies`, `optionalDependencies`, and `peerDependencies`.
 *
 * @param manifest - Parsed `package.json` object.
 * @returns Array of referenced package names.
 */
function extractDeclaredDependencyNames(manifest: WorkspacePackageManifest): string[] {
  const dependencyNames: string[] = [];
  const dependencySections = [
    manifest.dependencies,
    manifest.optionalDependencies,
    manifest.peerDependencies,
  ];

  for (const section of dependencySections) {
    if (section !== null && typeof section === 'object' && !Array.isArray(section)) {
      dependencyNames.push(...Object.keys(section as Record<string, unknown>));
    }
  }

  return dependencyNames;
}

/**
 * Resolve the target add-on workspace directory and all transitive internal workspace
 * package dependencies required to build it.
 *
 * @param repositoryRootPath - Monorepo root directory.
 * @param appDirectoryName - Workspace directory name of the add-on under `packages/`.
 * @returns Sorted list of workspace directory names (always including `appDirectoryName`).
 */
export async function resolveWorkspacePackageDependencies(
  repositoryRootPath: string,
  appDirectoryName: string,
): Promise<string[]> {
  const packagesDirectoryPath = path.join(repositoryRootPath, 'packages');
  const directoryEntries = await readdir(packagesDirectoryPath, {withFileTypes: true});

  const directoryNameByPackageName = new Map<string, string>();
  const manifestByDirectoryName = new Map<string, WorkspacePackageManifest>();

  for (const directoryEntry of directoryEntries) {
    if (!directoryEntry.isDirectory()) {
      continue;
    }

    const packageJsonPath = path.join(packagesDirectoryPath, directoryEntry.name, 'package.json');
    if (!(await isRegularFile(packageJsonPath))) {
      continue;
    }

    const packageJsonRaw = await readFile(packageJsonPath, 'utf8');
    const parsedManifest = JSON.parse(packageJsonRaw) as WorkspacePackageManifest;

    manifestByDirectoryName.set(directoryEntry.name, parsedManifest);
    if (typeof parsedManifest.name === 'string' && parsedManifest.name.trim().length > 0) {
      directoryNameByPackageName.set(parsedManifest.name.trim(), directoryEntry.name);
    }
  }

  if (!manifestByDirectoryName.has(appDirectoryName)) {
    throw new Error(`Workspace package "packages/${appDirectoryName}" does not exist or is missing package.json.`);
  }

  const visitedDirectoryNames = new Set<string>();
  const pendingDirectoryNames: string[] = [appDirectoryName];

  while (pendingDirectoryNames.length > 0) {
    const currentDirectoryName = pendingDirectoryNames.shift()!;
    if (visitedDirectoryNames.has(currentDirectoryName)) {
      continue;
    }

    visitedDirectoryNames.add(currentDirectoryName);

    const currentManifest = manifestByDirectoryName.get(currentDirectoryName);
    if (!currentManifest) {
      continue;
    }

    for (const dependencyPackageName of extractDeclaredDependencyNames(currentManifest)) {
      const dependencyDirectoryName = directoryNameByPackageName.get(dependencyPackageName);
      if (dependencyDirectoryName && !visitedDirectoryNames.has(dependencyDirectoryName)) {
        pendingDirectoryNames.push(dependencyDirectoryName);
      }
    }
  }

  return Array.from(visitedDirectoryNames).sort((leftName, rightName) =>
    leftName.localeCompare(rightName),
  );
}

/**
 * Parse command-line arguments shared by `package-addon.ts`, `sync-addon-version.ts`,
 * and `release-addon.ts`.
 *
 * Supported flags:
 * - `--app <name>`, `--app=<name>`, `-a <name>`
 * - `--output <path>`, `--output=<path>`, `-o <path>`
 * - `--version <ver>`, `--version=<ver>`
 * - `--all`
 *
 * @param argv - Raw argument array (typically `process.argv.slice(2)`).
 * @returns Parsed flags and remaining positional arguments.
 * @throws Error on unknown flags or missing flag values.
 */
export function parseCliArguments(argv: readonly string[]): ParsedAddonCliArguments {
  const result: ParsedAddonCliArguments = {
    all: false,
    positional: [],
  };

  const readFlagValue = (flagName: string, currentIndex: number, inlineValue: string | undefined): {value: string; nextIndex: number} => {
    if (typeof inlineValue !== 'undefined') {
      if (inlineValue.length === 0) {
        throw new Error(`Flag "${flagName}" requires a non-empty value.`);
      }
      return {value: inlineValue, nextIndex: currentIndex};
    }

    const nextArgument = argv[currentIndex + 1];
    if (typeof nextArgument === 'undefined' || nextArgument.length === 0 || nextArgument.startsWith('-')) {
      throw new Error(`Flag "${flagName}" requires a value.`);
    }

    return {value: nextArgument, nextIndex: currentIndex + 1};
  };

  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex += 1) {
    const currentArgument = argv[argumentIndex]!;

    if (currentArgument === '--all') {
      result.all = true;
      continue;
    }

    if (currentArgument === '--app' || currentArgument === '-a' || currentArgument.startsWith('--app=')) {
      const inlineValue = currentArgument.startsWith('--app=') ? currentArgument.slice('--app='.length) : undefined;
      const {value, nextIndex} = readFlagValue('--app', argumentIndex, inlineValue);
      result.app = value;
      argumentIndex = nextIndex;
      continue;
    }

    if (currentArgument === '--output' || currentArgument === '-o' || currentArgument.startsWith('--output=')) {
      const inlineValue = currentArgument.startsWith('--output=') ? currentArgument.slice('--output='.length) : undefined;
      const {value, nextIndex} = readFlagValue('--output', argumentIndex, inlineValue);
      result.outputPath = value;
      argumentIndex = nextIndex;
      continue;
    }

    if (currentArgument === '--version' || currentArgument.startsWith('--version=')) {
      const inlineValue = currentArgument.startsWith('--version=') ? currentArgument.slice('--version='.length) : undefined;
      const {value, nextIndex} = readFlagValue('--version', argumentIndex, inlineValue);
      result.version = value;
      argumentIndex = nextIndex;
      continue;
    }

    if (currentArgument.startsWith('-')) {
      throw new Error(`Unknown flag "${currentArgument}". Supported flags: --app, --output, --version, --all.`);
    }

    result.positional.push(currentArgument);
  }

  return result;
}

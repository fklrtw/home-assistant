import {execFile as execFileCallback} from 'node:child_process';
import {readdir, readFile, stat} from 'node:fs/promises';
import * as path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const execFile = promisify(execFileCallback);

/**
 * Metadata describing a publishable (non-private) workspace package under `packages/`.
 */
export interface PublishableWorkspacePackage {
  /**
   * Workspace directory name under `packages/` (e.g. `'has'`).
   */
  directoryName: string;

  /**
   * Absolute filesystem path to the workspace package directory.
   */
  directoryPath: string;

  /**
   * npm package name declared in `package.json` (e.g. `'@fklrtw/has'`).
   */
  packageName: string;

  /**
   * Semantic version declared in `package.json`.
   */
  version: string;

  /**
   * Internal publishable workspace package names that this package depends on.
   */
  internalDependencies: string[];
}

/**
 * Minimal subset of a workspace `package.json` inspected during publish discovery.
 */
interface PackageManifest {
  name?: unknown;
  version?: unknown;
  private?: unknown;
  dependencies?: unknown;
  optionalDependencies?: unknown;
  peerDependencies?: unknown;
}

/**
 * Check whether a filesystem path exists and is a regular file.
 *
 * @param targetPath - Absolute path to check.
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
 * Extract all declared dependency names from `dependencies`, `optionalDependencies`,
 * and `peerDependencies` sections of a `package.json` manifest.
 *
 * @param manifest - Parsed `package.json` object.
 * @returns List of dependency package names.
 */
function extractDependencyNames(manifest: PackageManifest): string[] {
  const dependencyNames: string[] = [];
  const sections = [manifest.dependencies, manifest.optionalDependencies, manifest.peerDependencies];

  for (const section of sections) {
    if (section !== null && typeof section === 'object' && !Array.isArray(section)) {
      dependencyNames.push(...Object.keys(section as Record<string, unknown>));
    }
  }

  return dependencyNames;
}

/**
 * Sort publishable workspace packages in topological dependency order so dependencies
 * are always published before packages that depend on them (e.g. `@fklrtw/has` before `@fklrtw/haui`).
 *
 * @param packages - Unsorted list of publishable workspace packages.
 * @returns Topologically sorted array of {@link PublishableWorkspacePackage} entries.
 * @throws Error if a circular dependency is detected among publishable workspace packages.
 */
export function sortPackagesTopologically(
  packages: readonly PublishableWorkspacePackage[],
): PublishableWorkspacePackage[] {
  const packageByName = new Map<string, PublishableWorkspacePackage>();
  for (const workspacePackage of packages) {
    packageByName.set(workspacePackage.packageName, workspacePackage);
  }

  const visitedPackageNames = new Set<string>();
  const activePackageNames = new Set<string>();
  const sortedPackages: PublishableWorkspacePackage[] = [];

  const sortedInputPackages = [...packages].sort((leftPackage, rightPackage) =>
    leftPackage.packageName.localeCompare(rightPackage.packageName),
  );

  const visitPackage = (workspacePackage: PublishableWorkspacePackage): void => {
    if (visitedPackageNames.has(workspacePackage.packageName)) {
      return;
    }

    if (activePackageNames.has(workspacePackage.packageName)) {
      throw new Error(
        `Circular dependency detected while ordering publishable packages at "${workspacePackage.packageName}".`,
      );
    }

    activePackageNames.add(workspacePackage.packageName);

    const orderedDependencies = [...workspacePackage.internalDependencies].sort((leftName, rightName) =>
      leftName.localeCompare(rightName),
    );
    for (const dependencyName of orderedDependencies) {
      const dependencyPackage = packageByName.get(dependencyName);
      if (dependencyPackage) {
        visitPackage(dependencyPackage);
      }
    }

    activePackageNames.delete(workspacePackage.packageName);
    visitedPackageNames.add(workspacePackage.packageName);
    sortedPackages.push(workspacePackage);
  };

  for (const workspacePackage of sortedInputPackages) {
    visitPackage(workspacePackage);
  }

  return sortedPackages;
}

/**
 * Discover all non-private workspace packages under `packages/` in topological
 * publish order.
 *
 * @param repositoryRootPath - Monorepo root directory.
 * @returns Topologically sorted list of {@link PublishableWorkspacePackage} entries.
 */
export async function discoverPublishablePackages(
  repositoryRootPath: string,
): Promise<PublishableWorkspacePackage[]> {
  const packagesDirectoryPath = path.join(repositoryRootPath, 'packages');
  const directoryEntries = await readdir(packagesDirectoryPath, {withFileTypes: true});
  const rawPackages: Array<{
    directoryName: string;
    directoryPath: string;
    packageName: string;
    version: string;
    allDependencyNames: string[];
  }> = [];

  for (const directoryEntry of directoryEntries) {
    if (!directoryEntry.isDirectory()) {
      continue;
    }

    const directoryPath = path.join(packagesDirectoryPath, directoryEntry.name);
    const packageJsonPath = path.join(directoryPath, 'package.json');

    if (!(await isRegularFile(packageJsonPath))) {
      continue;
    }

    const packageJsonRaw = await readFile(packageJsonPath, 'utf8');
    const manifest = JSON.parse(packageJsonRaw) as PackageManifest;

    if (manifest.private === true) {
      continue;
    }

    if (typeof manifest.name !== 'string' || manifest.name.trim().length === 0) {
      throw new Error(`packages/${directoryEntry.name}/package.json is missing a non-empty "name" field.`);
    }

    if (typeof manifest.version !== 'string' || manifest.version.trim().length === 0) {
      throw new Error(`packages/${directoryEntry.name}/package.json is missing a non-empty "version" field.`);
    }

    rawPackages.push({
      directoryName: directoryEntry.name,
      directoryPath,
      packageName: manifest.name.trim(),
      version: manifest.version.trim(),
      allDependencyNames: extractDependencyNames(manifest),
    });
  }

  const publishablePackageNames = new Set(rawPackages.map((entry) => entry.packageName));
  const publishablePackages: PublishableWorkspacePackage[] = rawPackages.map((entry) => ({
    directoryName: entry.directoryName,
    directoryPath: entry.directoryPath,
    packageName: entry.packageName,
    version: entry.version,
    internalDependencies: entry.allDependencyNames.filter((dependencyName) =>
      publishablePackageNames.has(dependencyName),
    ),
  }));

  return sortPackagesTopologically(publishablePackages);
}

/**
 * Determine whether a package should be published based on whether its exact
 * `<name>@<version>` already exists on the npm registry.
 *
 * @param publishedVersionOutput - Trimmed stdout from `npm view <name>@<version> version`, or `null` if not found.
 * @param targetVersion - Local version string from `package.json`.
 * @returns `true` if the package version has not yet been published and should be published now.
 */
export function shouldPublishPackageVersion(
  publishedVersionOutput: string | null,
  targetVersion: string,
): boolean {
  if (publishedVersionOutput === null) {
    return true;
  }

  return publishedVersionOutput.trim() !== targetVersion.trim();
}

/**
 * Check whether `<packageName>@<version>` is already published on the configured npm registry.
 *
 * @param packageName - Full npm package name (e.g. `'@fklrtw/has'`).
 * @param version - Exact semantic version to inspect.
 * @returns Published version string if present, or `null` if not yet published (404 / E404).
 */
async function lookupPublishedNpmVersion(packageName: string, version: string): Promise<string | null> {
  try {
    const {stdout} = await execFile('npm', ['view', `${packageName}@${version}`, 'version'], {
      env: process.env,
    });
    const trimmedOutput = stdout.trim();
    return trimmedOutput.length > 0 ? trimmedOutput : null;
  } catch (error) {
    const commandError = error as {stdout?: string; stderr?: string; message?: string};
    const combinedOutput = `${commandError.stderr ?? ''}\n${commandError.stdout ?? ''}\n${commandError.message ?? ''}`;
    if (combinedOutput.includes('E404') || combinedOutput.includes('404 Not Found')) {
      return null;
    }
    throw error;
  }
}

/**
 * Publish all unpublished non-private workspace packages in topological order using
 * npm OIDC Trusted Publishing (`--provenance --access public`, no token environment variables).
 *
 * @param repositoryRootPath - Monorepo root directory.
 */
export async function publishUnpublishedPackages(repositoryRootPath: string): Promise<void> {
  const publishablePackages = await discoverPublishablePackages(repositoryRootPath);

  for (const workspacePackage of publishablePackages) {
    const publishedVersion = await lookupPublishedNpmVersion(
      workspacePackage.packageName,
      workspacePackage.version,
    );

    if (!shouldPublishPackageVersion(publishedVersion, workspacePackage.version)) {
      console.info(
        `Skipping ${workspacePackage.packageName}@${workspacePackage.version} (already published on npm).`,
      );
      continue;
    }

    console.info(
      `Publishing ${workspacePackage.packageName}@${workspacePackage.version} via npm OIDC Trusted Publishing...`,
    );

    // Strip any auth tokens so npm always authenticates via GitHub Actions OIDC Trusted Publishing.
    const publishEnvironment: NodeJS.ProcessEnv = {...process.env};
    delete publishEnvironment.NPM_TOKEN;
    delete publishEnvironment.NODE_AUTH_TOKEN;

    await execFile('npm', ['publish', '--provenance', '--access', 'public'], {
      cwd: workspacePackage.directoryPath,
      env: publishEnvironment,
    });

    console.info(`Published ${workspacePackage.packageName}@${workspacePackage.version}.`);
  }
}

const currentModuleFilePath = fileURLToPath(import.meta.url);
const executedScriptPath = process.argv[1] ? path.resolve(process.argv[1]) : '';

if (executedScriptPath === currentModuleFilePath) {
  const repositoryRootPath = path.resolve(path.dirname(currentModuleFilePath), '..');
  await publishUnpublishedPackages(repositoryRootPath);
}

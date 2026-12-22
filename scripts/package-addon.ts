import {readdir, readFile, stat, writeFile} from 'node:fs/promises';
import * as path from 'node:path';
import {fileURLToPath} from 'node:url';
import {crc32, deflateRawSync} from 'node:zlib';
import {
  discoverAddonPackages,
  parseCliArguments,
  resolveAddonPackage,
  resolveWorkspacePackageDependencies,
} from './addon-utils.js';

/**
 * Root-level workspace files copied verbatim under `<slug>/` inside the add-on ZIP.
 */
const ROOT_WORKSPACE_FILES: readonly string[] = [
  'package.json',
  'package-lock.json',
  'tsconfig.base.json',
  'tsconfig.json',
];

/**
 * Add-on metadata and container definition files stored under `packages/<app>/` in the
 * repository and placed at `<slug>/` inside the add-on ZIP archive.
 */
const ADDON_ROOT_FILES: readonly string[] = [
  'config.yaml',
  'Dockerfile',
  '.dockerignore',
  'run.sh',
];

/**
 * Options for collecting files belonging to a specific Home Assistant add-on package.
 */
export interface CollectAddonFilesOptions {
  /**
   * Optional add-on directory name (`haic`) or npm package name (`@fklrtw/haic`).
   * Auto-selected when the monorepo contains exactly one add-on package.
   */
  app?: string | undefined;
}

/**
 * Options for {@link packageAddon}.
 */
export interface PackageAddonOptions extends CollectAddonFilesOptions {
  /**
   * Optional custom output path for the generated `.zip` file.
   */
  outputPath?: string | undefined;
}

/**
 * Manifest and TypeScript configuration files required inside each workspace package directory.
 */
const WORKSPACE_PACKAGE_CONFIG_FILES: readonly string[] = [
  'package.json',
  'tsconfig.json',
  'tsconfig.build.json',
];

/**
 * Mapping between a source file on disk and its destination path relative to `<slug>/`
 * inside the generated add-on ZIP archive.
 */
export interface AddonFileMapping {
  /**
   * Forward-slash relative path from the repository root to the source file.
   */
  sourcePath: string;

  /**
   * Forward-slash relative path inside `<slug>/` in the ZIP archive.
   */
  archiveRelativePath: string;

  /**
   * Unix file permission mode stored in the ZIP central directory external attributes.
   */
  unixMode: number;
}

/**
 * Parsed add-on metadata extracted from `packages/haic/config.yaml`.
 */
export interface AddonMetadata {
  /**
   * Home Assistant add-on slug used as the top-level directory inside the ZIP archive.
   */
  slug: string;

  /**
   * Semantic version string used in the default output archive filename.
   */
  version: string;
}

/**
 * Single file entry to write into a ZIP archive.
 */
export interface ZipArchiveEntry {
  /**
   * Forward-slash relative path inside the ZIP archive (e.g. `fklrtw_haic/run.sh`).
   */
  archivePath: string;

  /**
   * Uncompressed file contents.
   */
  content: Buffer;

  /**
   * Unix file mode stored in the central directory external attributes
   * (e.g. `0o100755` for executables, `0o100644` for regular files).
   */
  unixMode: number;

  /**
   * File modification timestamp encoded into MS-DOS date/time header fields.
   */
  modifiedAt: Date;
}

/**
 * Result returned by {@link packageAddon}.
 */
export interface PackageAddonResult {
  /**
   * Workspace directory name of the packaged add-on (e.g. `'haic'`).
   */
  app: string;

  /**
   * Absolute path of the written `.zip` file.
   */
  outputPath: string;

  /**
   * Sorted list of archive entry paths included in the `.zip` file.
   */
  entryPaths: string[];

  /**
   * Total byte size of the generated `.zip` file.
   */
  byteLength: number;
}

/**
 * Remove any top-level `image:` line from a Home Assistant add-on `config.yaml` string
 * while preserving surrounding fields, indentation, comments, and line endings.
 *
 * Used when packaging local `.zip` archives for `/addons/local/` so Home Assistant
 * Supervisor builds from the local `Dockerfile` instead of pulling the pre-built GHCR image.
 *
 * @param configYamlContent - Raw UTF-8 contents of `config.yaml`.
 * @returns Updated `config.yaml` contents with the top-level `image:` line removed.
 */
export function stripConfigYamlImage(configYamlContent: string): string {
  return configYamlContent.replace(/^image:[^\r\n]*(?:\r?\n|$)/m, '');
}

/**
 * Extract `slug` and `version` from a Home Assistant add-on `config.yaml` string.
 *
 * @param configYamlContent - Raw UTF-8 contents of `config.yaml`.
 * @returns Validated {@link AddonMetadata}.
 * @throws Error if `slug` or `version` is missing, or if `slug` contains disallowed characters.
 */
export function parseAddonMetadata(configYamlContent: string): AddonMetadata {
  const slugMatch = configYamlContent.match(/^slug:\s*["']?([^"'\r\n#]+?)["']?\s*(?:#.*)?$/m);
  const versionMatch = configYamlContent.match(/^version:\s*["']?([^"'\r\n#]+?)["']?\s*(?:#.*)?$/m);

  const slug = slugMatch?.[1]?.trim();
  const version = versionMatch?.[1]?.trim();

  if (!slug) {
    throw new Error('config.yaml is missing a non-empty "slug" field.');
  }

  if (!/^[a-zA-Z0-9._-]+$/.test(slug)) {
    throw new Error(
      `Invalid Home Assistant add-on slug "${slug}". Allowed characters are letters, digits, "-", "_", and ".".`,
    );
  }

  if (!version) {
    throw new Error('config.yaml is missing a non-empty "version" field.');
  }

  return {slug, version};
}

/**
 * Recursively collect relative POSIX file paths inside `directoryPath` that satisfy `includePredicate`.
 *
 * @param repositoryRootPath - Repository root used to compute relative paths.
 * @param directoryPath - Current directory being traversed.
 * @param includePredicate - Predicate receiving the POSIX relative path from `repositoryRootPath`.
 * @returns Array of matching relative POSIX paths.
 */
async function collectFilesRecursively(
  repositoryRootPath: string,
  directoryPath: string,
  includePredicate: (relativePosixPath: string) => boolean,
): Promise<string[]> {
  const directoryEntries = await readdir(directoryPath, {withFileTypes: true});
  const collectedPaths: string[] = [];

  for (const directoryEntry of directoryEntries) {
    const absoluteEntryPath = path.join(directoryPath, directoryEntry.name);

    if (directoryEntry.isDirectory()) {
      const nestedPaths = await collectFilesRecursively(
        repositoryRootPath,
        absoluteEntryPath,
        includePredicate,
      );
      collectedPaths.push(...nestedPaths);
      continue;
    }

    if (directoryEntry.isFile()) {
      const relativePosixPath = path
        .relative(repositoryRootPath, absoluteEntryPath)
        .split(path.sep)
        .join('/');

      if (includePredicate(relativePosixPath)) {
        collectedPaths.push(relativePosixPath);
      }
    }
  }

  return collectedPaths;
}

/**
 * Verify that `relativePosixPath` exists inside `repositoryRootPath` and is a regular file.
 *
 * @param repositoryRootPath - Monorepo root directory.
 * @param relativePosixPath - POSIX relative path to check.
 * @throws Error if the path does not exist or is not a regular file.
 */
async function assertRegularFile(repositoryRootPath: string, relativePosixPath: string): Promise<void> {
  const absoluteFilePath = path.join(repositoryRootPath, relativePosixPath);
  const fileStats = await stat(absoluteFilePath);

  if (!fileStats.isFile()) {
    throw new Error(`Required add-on file "${relativePosixPath}" is not a regular file.`);
  }
}

/**
 * Collect the allowlisted monorepo files and their target archive paths (relative to `<slug>/`)
 * needed to build and deploy a Home Assistant add-on package.
 *
 * Excludes local secrets (`.env*`), development state (`config.json`, `data/`), build artifacts
 * (`dist/`, `*.tsbuildinfo`, `.turbo/`, `*.zip`), `node_modules/`, unit tests (`*.test.ts`),
 * and repository helper scripts (`scripts/`).
 *
 * `packages/<app>/run.sh` is placed both at `<slug>/run.sh` (for Supervisor/convention) and at
 * `<slug>/packages/<app>/run.sh` so `packages/<app>/Dockerfile` works identically from both the
 * repository root (`docker build -f packages/<app>/Dockerfile .`) and the extracted ZIP archive.
 *
 * Only the target add-on and its transitive internal workspace dependencies are included.
 * `packages/<app>/translations/` is included when present and skipped cleanly when absent.
 *
 * @param repositoryRootPath - Root directory of the monorepo.
 * @param options - Optional target add-on selector.
 * @returns Sorted list of {@link AddonFileMapping} entries.
 * @throws Error if any required file is missing or not a regular file.
 */
export async function collectAddonFileMappings(
  repositoryRootPath: string,
  options: CollectAddonFilesOptions = {},
): Promise<AddonFileMapping[]> {
  const addonPackage = await resolveAddonPackage(repositoryRootPath, options.app);
  const appDirectoryName = addonPackage.directoryName;
  const appRelativePrefix = `packages/${appDirectoryName}/`;
  const workspacePackageNames = await resolveWorkspacePackageDependencies(
    repositoryRootPath,
    appDirectoryName,
  );

  const fileMappings: AddonFileMapping[] = [];

  for (const addonFileName of ADDON_ROOT_FILES) {
    const sourcePath = `${appRelativePrefix}${addonFileName}`;
    await assertRegularFile(repositoryRootPath, sourcePath);

    const unixMode = addonFileName === 'run.sh' ? 0o100755 : 0o100644;
    fileMappings.push({
      sourcePath,
      archiveRelativePath: addonFileName,
      unixMode,
    });
  }

  const translationsDirectoryPath = path.join(repositoryRootPath, 'packages', appDirectoryName, 'translations');
  let hasTranslationsDirectory = false;
  try {
    const translationsStats = await stat(translationsDirectoryPath);
    hasTranslationsDirectory = translationsStats.isDirectory();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }

  if (hasTranslationsDirectory) {
    const translationSourcePaths = await collectFilesRecursively(
      repositoryRootPath,
      translationsDirectoryPath,
      () => true,
    );
    for (const translationSourcePath of translationSourcePaths) {
      const archiveRelativePath = translationSourcePath.slice(appRelativePrefix.length);
      fileMappings.push({
        sourcePath: translationSourcePath,
        archiveRelativePath,
        unixMode: 0o100644,
      });
    }
  }

  for (const rootWorkspaceFile of ROOT_WORKSPACE_FILES) {
    await assertRegularFile(repositoryRootPath, rootWorkspaceFile);
    fileMappings.push({
      sourcePath: rootWorkspaceFile,
      archiveRelativePath: rootWorkspaceFile,
      unixMode: 0o100644,
    });
  }

  for (const workspacePackageName of workspacePackageNames) {
    for (const configFileName of WORKSPACE_PACKAGE_CONFIG_FILES) {
      const sourcePath = `packages/${workspacePackageName}/${configFileName}`;
      await assertRegularFile(repositoryRootPath, sourcePath);
      fileMappings.push({
        sourcePath,
        archiveRelativePath: sourcePath,
        unixMode: 0o100644,
      });
    }

    const packageSourceDirectory = path.join(repositoryRootPath, 'packages', workspacePackageName, 'src');
    const packageSourcePaths = await collectFilesRecursively(
      repositoryRootPath,
      packageSourceDirectory,
      (relativePosixPath) => !relativePosixPath.endsWith('.test.ts'),
    );

    for (const packageSourcePath of packageSourcePaths) {
      fileMappings.push({
        sourcePath: packageSourcePath,
        archiveRelativePath: packageSourcePath,
        unixMode: 0o100644,
      });
    }
  }

  // Keep packages/<app>/run.sh inside the package directory too so Dockerfile's
  // `chmod a+x /app/packages/<app>/run.sh` and `CMD ["/app/packages/<app>/run.sh"]`
  // match both repo-root Docker builds and Supervisor ZIP builds.
  fileMappings.push({
    sourcePath: `${appRelativePrefix}run.sh`,
    archiveRelativePath: `${appRelativePrefix}run.sh`,
    unixMode: 0o100755,
  });

  return fileMappings.sort((leftMapping, rightMapping) =>
    leftMapping.archiveRelativePath.localeCompare(rightMapping.archiveRelativePath),
  );
}

/**
 * Convenience helper returning the sorted archive-relative paths collected by
 * {@link collectAddonFileMappings}.
 *
 * @param repositoryRootPath - Root directory of the monorepo.
 * @param options - Optional target add-on selector.
 * @returns Sorted list of POSIX paths relative to `<slug>/` in the ZIP archive.
 */
export async function collectAddonFilePaths(
  repositoryRootPath: string,
  options: CollectAddonFilesOptions = {},
): Promise<string[]> {
  const fileMappings = await collectAddonFileMappings(repositoryRootPath, options);
  return fileMappings.map((mapping) => mapping.archiveRelativePath);
}

/**
 * Encode a {@link Date} into MS-DOS 16-bit time and date values for ZIP headers.
 *
 * @param timestamp - Timestamp to encode.
 * @returns Object containing `dosTime` and `dosDate` unsigned 16-bit integers.
 */
function encodeDosDateTime(timestamp: Date): {dosTime: number; dosDate: number} {
  const year = Math.max(1980, timestamp.getFullYear());
  const month = timestamp.getMonth() + 1;
  const day = timestamp.getDate();
  const hours = timestamp.getHours();
  const minutes = timestamp.getMinutes();
  const seconds = Math.floor(timestamp.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;

  return {dosTime, dosDate};
}

/**
 * Build a standard DEFLATE-compressed ZIP archive buffer from {@link ZipArchiveEntry} items.
 *
 * @param entries - Files to write into the archive.
 * @returns Complete ZIP archive buffer.
 */
export function buildZipArchive(entries: ZipArchiveEntry[]): Buffer {
  const localRecordChunks: Buffer[] = [];
  const centralDirectoryChunks: Buffer[] = [];
  let currentLocalOffset = 0;

  for (const entry of entries) {
    const fileNameBuffer = Buffer.from(entry.archivePath, 'utf8');
    const uncompressedSize = entry.content.length;
    const checksum = crc32(entry.content) >>> 0;
    const compressedContent = deflateRawSync(entry.content);
    const compressedSize = compressedContent.length;
    const {dosTime, dosDate} = encodeDosDateTime(entry.modifiedAt);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed to extract (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // General purpose bit flag (UTF-8 filenames)
    localHeader.writeUInt16LE(8, 8); // Compression method: DEFLATE (8)
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressedSize, 18);
    localHeader.writeUInt32LE(uncompressedSize, 22);
    localHeader.writeUInt16LE(fileNameBuffer.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra field length

    localRecordChunks.push(localHeader, fileNameBuffer, compressedContent);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory signature
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // Version made by: Unix (3), ZIP 2.0 (20)
    centralHeader.writeUInt16LE(20, 6); // Version needed to extract (2.0)
    centralHeader.writeUInt16LE(0x0800, 8); // General purpose bit flag (UTF-8 filenames)
    centralHeader.writeUInt16LE(8, 10); // Compression method: DEFLATE (8)
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressedSize, 20);
    centralHeader.writeUInt32LE(uncompressedSize, 24);
    centralHeader.writeUInt16LE(fileNameBuffer.length, 28);
    centralHeader.writeUInt16LE(0, 30); // Extra field length
    centralHeader.writeUInt16LE(0, 32); // File comment length
    centralHeader.writeUInt16LE(0, 34); // Disk number start
    centralHeader.writeUInt16LE(0, 36); // Internal file attributes
    centralHeader.writeUInt32LE(((entry.unixMode & 0xffff) << 16) >>> 0, 38); // External Unix permissions
    centralHeader.writeUInt32LE(currentLocalOffset, 42);

    centralDirectoryChunks.push(centralHeader, fileNameBuffer);
    currentLocalOffset += localHeader.length + fileNameBuffer.length + compressedContent.length;
  }

  const centralDirectoryBuffer = Buffer.concat(centralDirectoryChunks);
  const endOfCentralDirectory = Buffer.alloc(22);
  endOfCentralDirectory.writeUInt32LE(0x06054b50, 0); // EOCD signature
  endOfCentralDirectory.writeUInt16LE(0, 4); // Number of this disk
  endOfCentralDirectory.writeUInt16LE(0, 6); // Disk where central directory starts
  endOfCentralDirectory.writeUInt16LE(entries.length, 8);
  endOfCentralDirectory.writeUInt16LE(entries.length, 10);
  endOfCentralDirectory.writeUInt32LE(centralDirectoryBuffer.length, 12);
  endOfCentralDirectory.writeUInt32LE(currentLocalOffset, 16);
  endOfCentralDirectory.writeUInt16LE(0, 20); // Archive comment length

  return Buffer.concat([...localRecordChunks, centralDirectoryBuffer, endOfCentralDirectory]);
}

/**
 * Package a Home Assistant add-on into a `.zip` archive prefixed with `<slug>/`
 * so it can be extracted directly into Home Assistant's `/addons/` or `/addons/local/` directory.
 *
 * @param repositoryRootPath - Monorepo root containing `packages/<app>/config.yaml`.
 * @param optionsOrOutputPath - Optional custom output path string (legacy) or {@link PackageAddonOptions}.
 * @returns Metadata about the generated archive.
 */
export async function packageAddon(
  repositoryRootPath: string,
  optionsOrOutputPath?: string | PackageAddonOptions,
): Promise<PackageAddonResult> {
  const normalizedOptions: PackageAddonOptions =
    typeof optionsOrOutputPath === 'string'
      ? {outputPath: optionsOrOutputPath}
      : (optionsOrOutputPath ?? {});

  const addonPackage = await resolveAddonPackage(repositoryRootPath, normalizedOptions.app);
  const configYamlContent = await readFile(
    path.join(repositoryRootPath, 'packages', addonPackage.directoryName, 'config.yaml'),
    'utf8',
  );
  const addonMetadata = parseAddonMetadata(configYamlContent);
  const fileMappings = await collectAddonFileMappings(repositoryRootPath, {
    app: addonPackage.directoryName,
  });

  const archiveEntries: ZipArchiveEntry[] = [];

  for (const fileMapping of fileMappings) {
    const absoluteFilePath = path.join(repositoryRootPath, fileMapping.sourcePath);
    const [rawFileContent, fileStats] = await Promise.all([
      readFile(absoluteFilePath),
      stat(absoluteFilePath),
    ]);

    // Strip the top-level `image:` directive inside local ZIP archives so
    // `/addons/local/` builds directly from Dockerfile instead of pulling GHCR.
    const fileContent =
      fileMapping.archiveRelativePath === 'config.yaml'
        ? Buffer.from(stripConfigYamlImage(rawFileContent.toString('utf8')), 'utf8')
        : rawFileContent;

    archiveEntries.push({
      archivePath: `${addonMetadata.slug}/${fileMapping.archiveRelativePath}`,
      content: fileContent,
      unixMode: fileMapping.unixMode,
      modifiedAt: fileStats.mtime,
    });
  }

  const archiveBuffer = buildZipArchive(archiveEntries);
  const resolvedOutputPath = normalizedOptions.outputPath
    ? path.resolve(normalizedOptions.outputPath)
    : path.join(repositoryRootPath, `${addonMetadata.slug}-${addonMetadata.version}.zip`);

  await writeFile(resolvedOutputPath, archiveBuffer);

  return {
    app: addonPackage.directoryName,
    outputPath: resolvedOutputPath,
    entryPaths: archiveEntries.map((entry) => entry.archivePath),
    byteLength: archiveBuffer.length,
  };
}

/**
 * Package every Home Assistant add-on discovered under `packages/<app>/`.
 *
 * @param repositoryRootPath - Monorepo root directory.
 * @returns Metadata for each generated archive in discovery order.
 */
export async function packageAllAddons(
  repositoryRootPath: string,
): Promise<PackageAddonResult[]> {
  const discoveredAddons = await discoverAddonPackages(repositoryRootPath);
  const results: PackageAddonResult[] = [];

  for (const addonPackage of discoveredAddons) {
    results.push(
      await packageAddon(repositoryRootPath, {
        app: addonPackage.directoryName,
      }),
    );
  }

  return results;
}

const currentModuleFilePath = fileURLToPath(import.meta.url);
const executedScriptPath = process.argv[1] ? path.resolve(process.argv[1]) : '';

if (executedScriptPath === currentModuleFilePath) {
  const repositoryRootPath = path.resolve(path.dirname(currentModuleFilePath), '..');
  const parsedArguments = parseCliArguments(process.argv.slice(2));

  if (parsedArguments.all) {
    if (typeof parsedArguments.outputPath !== 'undefined' || typeof parsedArguments.app !== 'undefined') {
      throw new Error('Cannot combine --all with --app or --output.');
    }

    const packageResults = await packageAllAddons(repositoryRootPath);
    for (const packageResult of packageResults) {
      console.info(
        `Created ${packageResult.outputPath} for ${packageResult.app} (${packageResult.entryPaths.length} files, ${packageResult.byteLength} bytes).`,
      );
    }
  } else {
    const resolvedOutputPath = parsedArguments.outputPath ?? parsedArguments.positional[0];
    const packageResult = await packageAddon(repositoryRootPath, {
      app: parsedArguments.app,
      outputPath: resolvedOutputPath,
    });

    console.info(
      `Created ${packageResult.outputPath} for ${packageResult.app} (${packageResult.entryPaths.length} files, ${packageResult.byteLength} bytes).`,
    );
  }
}

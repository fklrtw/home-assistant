import {readFile} from 'node:fs/promises';
import * as path from 'node:path';
import {fileURLToPath} from 'node:url';
import {discoverAddonPackages} from './addon-utils.js';

/**
 * Structured metadata for a single Home Assistant app discovered in the monorepo,
 * formatted for consumption by GitHub Actions matrix strategies.
 */
export interface ListedAddonMetadata {
  /**
   * Workspace directory name under `packages/` (e.g. `'haic'`).
   */
  directoryName: string;

  /**
   * Package name declared in `packages/<app>/package.json` (e.g. `'@fklrtw/haic'`).
   */
  packageName: string;

  /**
   * Forward-slash path relative to the repository root (e.g. `'packages/haic'`).
   */
  relativeDirectoryPath: string;

  /**
   * Home Assistant app slug declared in `config.yaml`.
   */
  slug: string;

  /**
   * Semantic version declared in `config.yaml`.
   */
  version: string;

  /**
   * Optional pre-built container image reference declared in `config.yaml` (without tag).
   */
  image: string | null;

  /**
   * Supported Home Assistant CPU architectures declared under `arch:` in `config.yaml`.
   */
  arch: string[];

  /**
   * Forward-slash path to the app's `Dockerfile` relative to the repository root.
   */
  dockerfilePath: string;
}

/**
 * Parsed subset of a Home Assistant app's `config.yaml`.
 */
export interface ParsedAddonConfigYaml {
  /**
   * Home Assistant app slug declared in `config.yaml`.
   */
  slug: string;

  /**
   * Semantic version declared in `config.yaml`.
   */
  version: string;

  /**
   * Optional container image repository declared in `config.yaml` (without tag).
   */
  image: string | null;

  /**
   * CPU architectures declared under the top-level `arch:` list.
   */
  arch: string[];
}

/**
 * Unwrap optional surrounding single or double quotes from a YAML scalar string.
 *
 * @param rawValue - Trimmed YAML scalar value.
 * @returns Unquoted string value.
 */
function stripYamlQuotes(rawValue: string): string {
  const trimmedValue = rawValue.trim();
  if (
    (trimmedValue.startsWith('"') && trimmedValue.endsWith('"')) ||
    (trimmedValue.startsWith("'") && trimmedValue.endsWith("'"))
  ) {
    return trimmedValue.slice(1, -1).trim();
  }
  return trimmedValue;
}

/**
 * Parse `slug`, `version`, optional `image`, and `arch` list from a Home Assistant
 * app `config.yaml` string.
 *
 * @param configYamlContent - Raw UTF-8 contents of `config.yaml`.
 * @returns Parsed {@link ParsedAddonConfigYaml} metadata.
 * @throws Error if `slug` or `version` is missing or empty.
 */
export function parseAddonConfigYaml(configYamlContent: string): ParsedAddonConfigYaml {
  const slugMatch = configYamlContent.match(/^slug:\s*([^\r\n#]+?)\s*(?:#.*)?$/m);
  const versionMatch = configYamlContent.match(/^version:\s*([^\r\n#]+?)\s*(?:#.*)?$/m);
  const imageMatch = configYamlContent.match(/^image:\s*([^\r\n#]+?)\s*(?:#.*)?$/m);

  const slug = slugMatch?.[1] ? stripYamlQuotes(slugMatch[1]) : '';
  const version = versionMatch?.[1] ? stripYamlQuotes(versionMatch[1]) : '';
  const rawImage = imageMatch?.[1] ? stripYamlQuotes(imageMatch[1]) : '';
  const image = rawImage.length > 0 ? rawImage : null;

  if (slug.length === 0) {
    throw new Error('config.yaml is missing a non-empty "slug" field.');
  }

  if (version.length === 0) {
    throw new Error('config.yaml is missing a non-empty "version" field.');
  }

  const arch: string[] = [];
  const lines = configYamlContent.split(/\r?\n/);
  let insideArchSection = false;

  for (const line of lines) {
    if (/^arch:\s*(?:#.*)?$/.test(line)) {
      insideArchSection = true;
      continue;
    }

    if (!insideArchSection) {
      continue;
    }

    const listItemMatch = line.match(/^\s+-\s*([^\r\n#]+?)\s*(?:#.*)?$/);
    if (listItemMatch?.[1]) {
      arch.push(stripYamlQuotes(listItemMatch[1]));
      continue;
    }

    // Ignore blank lines and comments inside the arch block; stop at the next top-level key.
    if (line.trim().length === 0 || line.trim().startsWith('#')) {
      continue;
    }

    insideArchSection = false;
  }

  return {slug, version, image, arch};
}

/**
 * Discover all Home Assistant app packages under `packages/` and collect metadata
 * needed by CI and release workflows.
 *
 * @param repositoryRootPath - Monorepo root directory.
 * @returns Sorted list of {@link ListedAddonMetadata} entries.
 */
export async function listAddons(repositoryRootPath: string): Promise<ListedAddonMetadata[]> {
  const discoveredAddons = await discoverAddonPackages(repositoryRootPath);
  const metadataList: ListedAddonMetadata[] = [];

  for (const addonPackage of discoveredAddons) {
    const configYamlPath = path.join(
      repositoryRootPath,
      'packages',
      addonPackage.directoryName,
      'config.yaml',
    );
    const configYamlContent = await readFile(configYamlPath, 'utf8');
    const parsedConfig = parseAddonConfigYaml(configYamlContent);

    metadataList.push({
      directoryName: addonPackage.directoryName,
      packageName: addonPackage.packageName,
      relativeDirectoryPath: addonPackage.relativeDirectoryPath,
      slug: parsedConfig.slug,
      version: parsedConfig.version,
      image: parsedConfig.image,
      arch: parsedConfig.arch,
      dockerfilePath: `${addonPackage.relativeDirectoryPath}/Dockerfile`,
    });
  }

  return metadataList;
}

const currentModuleFilePath = fileURLToPath(import.meta.url);
const executedScriptPath = process.argv[1] ? path.resolve(process.argv[1]) : '';

if (executedScriptPath === currentModuleFilePath) {
  const repositoryRootPath = path.resolve(path.dirname(currentModuleFilePath), '..');
  const addons = await listAddons(repositoryRootPath);
  process.stdout.write(`${JSON.stringify(addons)}\n`);
}

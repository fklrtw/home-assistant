import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import * as path from 'node:path';
import {afterEach, describe, it} from 'node:test';
import {fileURLToPath} from 'node:url';
import {crc32, inflateRawSync} from 'node:zlib';
import {
  collectAddonFilePaths,
  packageAddon,
  packageAllAddons,
  parseAddonMetadata,
  stripConfigYamlImage,
} from './package-addon.js';

const REPOSITORY_ROOT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('parseAddonMetadata', () => {
  it('parses valid slug and version fields from config.yaml', () => {
    const metadata = parseAddonMetadata([
      'name: "@fklrtw/haic"',
      'version: "0.0.1"',
      'slug: "fklrtw_haic"',
    ].join('\n'));

    assert.deepEqual(metadata, {
      slug: 'fklrtw_haic',
      version: '0.0.1',
    });
  });

  it('rejects slugs with characters disallowed by Home Assistant Supervisor', () => {
    assert.throws(
      () => parseAddonMetadata('version: "0.0.1"\nslug: "@fklrtw/haic"\n'),
      /Invalid Home Assistant add-on slug/,
    );
  });

  it('throws when slug or version is missing', () => {
    assert.throws(() => parseAddonMetadata('version: "0.0.1"\n'), /missing a non-empty "slug"/);
    assert.throws(() => parseAddonMetadata('slug: "fklrtw_haic"\n'), /missing a non-empty "version"/);
  });
});

describe('stripConfigYamlImage', () => {
  it('removes a top-level image line while preserving surrounding fields', () => {
    const input = [
      'name: "@fklrtw/haic"',
      'version: "0.0.1"',
      'slug: "fklrtw_haic"',
      'image: "ghcr.io/fklrtw/haic" # pre-built image',
      'init: false',
      '',
    ].join('\n');

    const expected = [
      'name: "@fklrtw/haic"',
      'version: "0.0.1"',
      'slug: "fklrtw_haic"',
      'init: false',
      '',
    ].join('\n');

    assert.equal(stripConfigYamlImage(input), expected);
  });

  it('leaves config.yaml unchanged when no top-level image field is present', () => {
    const input = 'name: "@fklrtw/haic"\nversion: "0.0.1"\nslug: "fklrtw_haic"\n';
    assert.equal(stripConfigYamlImage(input), input);
  });
});

describe('collectAddonFilePaths', () => {
  it('includes multi-package workspace files and add-on root files while excluding secrets, tests, build artifacts, and scripts', async () => {
    const collectedPaths = await collectAddonFilePaths(REPOSITORY_ROOT_PATH);

    assert.ok(collectedPaths.includes('config.yaml'));
    assert.ok(collectedPaths.includes('Dockerfile'));
    assert.ok(collectedPaths.includes('.dockerignore'));
    assert.ok(collectedPaths.includes('run.sh'));
    assert.ok(collectedPaths.includes('translations/en.yaml'));
    assert.ok(collectedPaths.includes('package.json'));
    assert.ok(collectedPaths.includes('package-lock.json'));
    assert.ok(collectedPaths.includes('tsconfig.base.json'));
    assert.ok(collectedPaths.includes('tsconfig.json'));

    for (const workspacePackageName of ['has', 'haui', 'haic']) {
      assert.ok(collectedPaths.includes(`packages/${workspacePackageName}/package.json`));
      assert.ok(collectedPaths.includes(`packages/${workspacePackageName}/tsconfig.json`));
      assert.ok(collectedPaths.includes(`packages/${workspacePackageName}/tsconfig.build.json`));
      assert.ok(collectedPaths.includes(`packages/${workspacePackageName}/src/index.ts`));
    }
    assert.ok(collectedPaths.includes('packages/haic/run.sh'));

    for (const collectedPath of collectedPaths) {
      assert.equal(collectedPath.startsWith('.env'), false, `Unexpected secret file: ${collectedPath}`);
      assert.notEqual(collectedPath, 'config.json');
      assert.equal(collectedPath.startsWith('data/'), false, `Unexpected data file: ${collectedPath}`);
      assert.equal(collectedPath.startsWith('dist/'), false, `Unexpected dist file: ${collectedPath}`);
      assert.equal(collectedPath.includes('/dist/'), false, `Unexpected package dist file: ${collectedPath}`);
      assert.equal(collectedPath.startsWith('node_modules/'), false, `Unexpected node_modules file: ${collectedPath}`);
      assert.equal(collectedPath.includes('/node_modules/'), false, `Unexpected nested node_modules file: ${collectedPath}`);
      assert.equal(collectedPath.startsWith('scripts/'), false, `Unexpected script file: ${collectedPath}`);
      assert.equal(collectedPath.startsWith('.turbo/'), false, `Unexpected turbo cache file: ${collectedPath}`);
      assert.equal(collectedPath.endsWith('.test.ts'), false, `Unexpected test file: ${collectedPath}`);
      assert.equal(collectedPath.endsWith('.tsbuildinfo'), false, `Unexpected tsbuildinfo file: ${collectedPath}`);
      assert.equal(collectedPath.endsWith('.zip'), false, `Unexpected zip file: ${collectedPath}`);
    }
  });
});

/**
 * Result returned by {@link verifyZipArchive} after validating a ZIP buffer.
 */
interface ZipArchiveVerificationResult {
  /**
   * Archive entry paths in central directory order.
   */
  entryPaths: string[];

  /**
   * Lower 9 Unix permission bits (`(externalAttributes >>> 16) & 0o777`) keyed by archive entry path.
   */
  unixModesByPath: Map<string, number>;

  /**
   * Decompressed raw entry payloads keyed by archive entry path.
   */
  contentsByPath: Map<string, Buffer>;
}

/**
 * Verify a ZIP archive buffer using pure Node.js standard library primitives.
 *
 * Validates the End of Central Directory (EOCD) record, Central Directory headers,
 * Local File Headers, DEFLATE/stored payload decompression, and CRC-32 checksums
 * for every entry in the archive.
 *
 * @param archiveBuffer - Complete raw bytes of the `.zip` archive to verify.
 * @returns Verified entry paths and extracted Unix permission modes.
 */
function verifyZipArchive(archiveBuffer: Buffer): ZipArchiveVerificationResult {
  const minimumEndOfCentralDirectorySize = 22;
  const maximumArchiveCommentLength = 0xffff;
  const searchStartOffset = Math.max(
    0,
    archiveBuffer.length - minimumEndOfCentralDirectorySize - maximumArchiveCommentLength,
  );

  let endOfCentralDirectoryOffset = -1;
  for (
    let candidateOffset = archiveBuffer.length - minimumEndOfCentralDirectorySize;
    candidateOffset >= searchStartOffset;
    candidateOffset -= 1
  ) {
    if (archiveBuffer.readUInt32LE(candidateOffset) === 0x06054b50) {
      const archiveCommentLength = archiveBuffer.readUInt16LE(candidateOffset + 20);
      if (candidateOffset + minimumEndOfCentralDirectorySize + archiveCommentLength === archiveBuffer.length) {
        endOfCentralDirectoryOffset = candidateOffset;
        break;
      }
    }
  }

  assert.notEqual(
    endOfCentralDirectoryOffset,
    -1,
    'Could not locate End of Central Directory record in ZIP archive.',
  );

  const diskNumber = archiveBuffer.readUInt16LE(endOfCentralDirectoryOffset + 4);
  const centralDirectoryStartDisk = archiveBuffer.readUInt16LE(endOfCentralDirectoryOffset + 6);
  const entriesOnThisDisk = archiveBuffer.readUInt16LE(endOfCentralDirectoryOffset + 8);
  const totalEntries = archiveBuffer.readUInt16LE(endOfCentralDirectoryOffset + 10);
  const centralDirectorySize = archiveBuffer.readUInt32LE(endOfCentralDirectoryOffset + 12);
  const centralDirectoryOffset = archiveBuffer.readUInt32LE(endOfCentralDirectoryOffset + 16);

  assert.equal(diskNumber, 0, 'Expected single-disk ZIP archive.');
  assert.equal(centralDirectoryStartDisk, 0, 'Expected central directory on disk 0.');
  assert.equal(entriesOnThisDisk, totalEntries, 'Central directory entry count mismatch.');
  assert.ok(
    centralDirectoryOffset + centralDirectorySize <= endOfCentralDirectoryOffset,
    'Central directory extends past End of Central Directory record.',
  );

  const entryPaths: string[] = [];
  const unixModesByPath = new Map<string, number>();
  const contentsByPath = new Map<string, Buffer>();
  let centralDirectoryCursor = centralDirectoryOffset;

  for (let entryIndex = 0; entryIndex < totalEntries; entryIndex += 1) {
    assert.equal(
      archiveBuffer.readUInt32LE(centralDirectoryCursor),
      0x02014b50,
      `Invalid central directory signature at offset ${centralDirectoryCursor}.`,
    );

    const compressionMethod = archiveBuffer.readUInt16LE(centralDirectoryCursor + 10);
    const expectedChecksum = archiveBuffer.readUInt32LE(centralDirectoryCursor + 16);
    const compressedSize = archiveBuffer.readUInt32LE(centralDirectoryCursor + 20);
    const uncompressedSize = archiveBuffer.readUInt32LE(centralDirectoryCursor + 24);
    const fileNameLength = archiveBuffer.readUInt16LE(centralDirectoryCursor + 28);
    const extraFieldLength = archiveBuffer.readUInt16LE(centralDirectoryCursor + 30);
    const fileCommentLength = archiveBuffer.readUInt16LE(centralDirectoryCursor + 32);
    const externalAttributes = archiveBuffer.readUInt32LE(centralDirectoryCursor + 38);
    const localHeaderOffset = archiveBuffer.readUInt32LE(centralDirectoryCursor + 42);

    const fileNameStartOffset = centralDirectoryCursor + 46;
    const entryPath = archiveBuffer.toString(
      'utf8',
      fileNameStartOffset,
      fileNameStartOffset + fileNameLength,
    );
    centralDirectoryCursor =
      fileNameStartOffset + fileNameLength + extraFieldLength + fileCommentLength;

    assert.equal(
      archiveBuffer.readUInt32LE(localHeaderOffset),
      0x04034b50,
      `Invalid local file header signature for "${entryPath}" at offset ${localHeaderOffset}.`,
    );

    const localCompressionMethod = archiveBuffer.readUInt16LE(localHeaderOffset + 8);
    const localChecksum = archiveBuffer.readUInt32LE(localHeaderOffset + 14);
    const localCompressedSize = archiveBuffer.readUInt32LE(localHeaderOffset + 18);
    const localUncompressedSize = archiveBuffer.readUInt32LE(localHeaderOffset + 22);
    const localFileNameLength = archiveBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraFieldLength = archiveBuffer.readUInt16LE(localHeaderOffset + 28);

    const localFileNameStartOffset = localHeaderOffset + 30;
    const localEntryPath = archiveBuffer.toString(
      'utf8',
      localFileNameStartOffset,
      localFileNameStartOffset + localFileNameLength,
    );

    assert.equal(localEntryPath, entryPath, 'Local and central directory filenames do not match.');
    assert.equal(localCompressionMethod, compressionMethod, `Compression method mismatch for "${entryPath}".`);
    assert.equal(localChecksum, expectedChecksum, `CRC-32 header mismatch for "${entryPath}".`);
    assert.equal(localCompressedSize, compressedSize, `Compressed size mismatch for "${entryPath}".`);
    assert.equal(localUncompressedSize, uncompressedSize, `Uncompressed size mismatch for "${entryPath}".`);

    const payloadStartOffset = localFileNameStartOffset + localFileNameLength + localExtraFieldLength;
    const compressedPayload = archiveBuffer.subarray(
      payloadStartOffset,
      payloadStartOffset + compressedSize,
    );
    assert.equal(compressedPayload.length, compressedSize, `Truncated payload for "${entryPath}".`);

    let uncompressedPayload: Buffer;
    if (compressionMethod === 8) {
      uncompressedPayload = inflateRawSync(compressedPayload);
    } else if (compressionMethod === 0) {
      uncompressedPayload = compressedPayload;
    } else {
      assert.fail(`Unsupported ZIP compression method ${compressionMethod} for "${entryPath}".`);
    }

    assert.equal(
      uncompressedPayload.length,
      uncompressedSize,
      `Decompressed length mismatch for "${entryPath}".`,
    );
    assert.equal(
      crc32(uncompressedPayload) >>> 0,
      expectedChecksum,
      `CRC-32 checksum verification failed for "${entryPath}".`,
    );

    entryPaths.push(entryPath);
    unixModesByPath.set(entryPath, (externalAttributes >>> 16) & 0o777);
    contentsByPath.set(entryPath, uncompressedPayload);
  }

  assert.equal(
    centralDirectoryCursor,
    centralDirectoryOffset + centralDirectorySize,
    'Central directory size does not match parsed entries.',
  );

  return {entryPaths, unixModesByPath, contentsByPath};
}

describe('packageAddon', () => {
  const temporaryDirectories: string[] = [];

  afterEach(async () => {
    while (temporaryDirectories.length > 0) {
      const directoryToRemove = temporaryDirectories.pop();
      if (directoryToRemove) {
        await rm(directoryToRemove, {recursive: true, force: true});
      }
    }
  });

  it('writes a valid multi-package ZIP archive prefixed with the add-on slug and executable permissions on run.sh', async () => {
    const temporaryDirectory = await mkdtemp(path.join(tmpdir(), 'haic-package-test-'));
    temporaryDirectories.push(temporaryDirectory);

    const outputZipPath = path.join(temporaryDirectory, 'custom-addon.zip');
    const result = await packageAddon(REPOSITORY_ROOT_PATH, outputZipPath);

    assert.equal(result.outputPath, outputZipPath);
    assert.ok(result.byteLength > 0);
    assert.ok(result.entryPaths.includes('fklrtw_haic/config.yaml'));
    assert.ok(result.entryPaths.includes('fklrtw_haic/run.sh'));
    assert.ok(result.entryPaths.includes('fklrtw_haic/packages/haic/run.sh'));
    assert.ok(result.entryPaths.includes('fklrtw_haic/packages/has/src/index.ts'));
    assert.ok(result.entryPaths.includes('fklrtw_haic/packages/haui/src/index.ts'));
    assert.ok(result.entryPaths.includes('fklrtw_haic/packages/haic/src/index.ts'));

    const archiveBuffer = await readFile(outputZipPath);
    const verification = verifyZipArchive(archiveBuffer);

    assert.equal(archiveBuffer.length, result.byteLength);
    assert.deepEqual(verification.entryPaths, result.entryPaths);
    assert.equal(verification.unixModesByPath.get('fklrtw_haic/run.sh'), 0o755);
    assert.equal(verification.unixModesByPath.get('fklrtw_haic/packages/haic/run.sh'), 0o755);
    assert.equal(verification.unixModesByPath.get('fklrtw_haic/config.yaml'), 0o644);

    // Local ZIP config.yaml must omit `image:` so /addons/local/ builds from Dockerfile,
    // while packages/haic/config.yaml on disk keeps its GHCR image field.
    const zippedConfigYaml = verification.contentsByPath.get('fklrtw_haic/config.yaml')?.toString('utf8') ?? '';
    assert.equal(/^image:/m.test(zippedConfigYaml), false);
    const diskConfigYaml = await readFile(path.join(REPOSITORY_ROOT_PATH, 'packages/haic/config.yaml'), 'utf8');
    assert.equal(/^image:/m.test(diskConfigYaml), true);
  });

  it('packages a selected app with only its transitive workspace deps, optional translations, and supports packageAllAddons', async () => {
    const mockRepoRoot = await mkdtemp(path.join(tmpdir(), 'haic-multi-package-'));
    temporaryDirectories.push(mockRepoRoot);

    for (const rootFile of ['package.json', 'package-lock.json', 'tsconfig.base.json', 'tsconfig.json']) {
      await writeFile(path.join(mockRepoRoot, rootFile), '{}', 'utf8');
    }

    const writePackageSkeleton = async (
      directoryName: string,
      manifest: Record<string, unknown>,
      addonMetadata?: {slug: string; version: string; includeTranslations: boolean},
    ): Promise<void> => {
      const packageDirectory = path.join(mockRepoRoot, 'packages', directoryName);
      await mkdir(path.join(packageDirectory, 'src'), {recursive: true});
      await writeFile(path.join(packageDirectory, 'package.json'), JSON.stringify(manifest), 'utf8');
      await writeFile(path.join(packageDirectory, 'tsconfig.json'), '{}', 'utf8');
      await writeFile(path.join(packageDirectory, 'tsconfig.build.json'), '{}', 'utf8');
      await writeFile(path.join(packageDirectory, 'src', 'index.ts'), 'export {};\n', 'utf8');

      if (addonMetadata) {
        await writeFile(
          path.join(packageDirectory, 'config.yaml'),
          `slug: "${addonMetadata.slug}"\nversion: "${addonMetadata.version}"\n`,
          'utf8',
        );
        await writeFile(path.join(packageDirectory, 'Dockerfile'), 'FROM scratch\n', 'utf8');
        await writeFile(path.join(packageDirectory, '.dockerignore'), 'node_modules\n', 'utf8');
        await writeFile(path.join(packageDirectory, 'run.sh'), '#!/bin/sh\n', 'utf8');
        if (addonMetadata.includeTranslations) {
          await mkdir(path.join(packageDirectory, 'translations'), {recursive: true});
          await writeFile(path.join(packageDirectory, 'translations', 'en.yaml'), 'configuration: {}\n', 'utf8');
        }
      }
    };

    await writePackageSkeleton('has', {name: '@fklrtw/has'});
    await writePackageSkeleton('haui', {name: '@fklrtw/haui', dependencies: {'@fklrtw/has': '*'}});
    await writePackageSkeleton(
      'haic',
      {name: '@fklrtw/haic', dependencies: {'@fklrtw/has': '*', '@fklrtw/haui': '*'}},
      {slug: 'fklrtw_haic', version: '0.1.0', includeTranslations: true},
    );
    await writePackageSkeleton(
      'watcher',
      {name: '@fklrtw/watcher', dependencies: {'@fklrtw/has': '*'}},
      {slug: 'fklrtw_watcher', version: '0.2.0', includeTranslations: false},
    );

    const watcherResult = await packageAddon(mockRepoRoot, {app: 'watcher'});
    assert.equal(watcherResult.app, 'watcher');
    assert.ok(watcherResult.entryPaths.includes('fklrtw_watcher/config.yaml'));
    assert.ok(watcherResult.entryPaths.includes('fklrtw_watcher/packages/has/src/index.ts'));
    assert.ok(watcherResult.entryPaths.includes('fklrtw_watcher/packages/watcher/run.sh'));
    assert.equal(watcherResult.entryPaths.some((entryPath) => entryPath.includes('packages/haui/')), false);
    assert.equal(watcherResult.entryPaths.some((entryPath) => entryPath.includes('packages/haic/')), false);

    const allResults = await packageAllAddons(mockRepoRoot);
    assert.deepEqual(
      allResults.map((entry) => entry.app),
      ['haic', 'watcher'],
    );
  });
});

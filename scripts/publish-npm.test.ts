import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import * as path from 'node:path';
import {afterEach, describe, it} from 'node:test';
import {fileURLToPath} from 'node:url';
import {
  discoverPublishablePackages,
  shouldPublishPackageVersion,
  sortPackagesTopologically,
  type PublishableWorkspacePackage,
} from './publish-npm.js';

const REPOSITORY_ROOT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('shouldPublishPackageVersion', () => {
  it('returns true when the package version is not yet published', () => {
    assert.equal(shouldPublishPackageVersion(null, '0.0.1'), true);
    assert.equal(shouldPublishPackageVersion('0.0.1', '0.0.2'), true);
  });

  it('returns false when the exact version is already published', () => {
    assert.equal(shouldPublishPackageVersion('0.0.1', '0.0.1'), false);
    assert.equal(shouldPublishPackageVersion('0.0.1\n', '0.0.1'), false);
  });
});

describe('sortPackagesTopologically', () => {
  it('orders internal dependencies before dependents', () => {
    const packages: PublishableWorkspacePackage[] = [
      {
        directoryName: 'haui',
        directoryPath: '/repo/packages/haui',
        packageName: '@fklrtw/haui',
        version: '0.0.1',
        internalDependencies: ['@fklrtw/has'],
      },
      {
        directoryName: 'has',
        directoryPath: '/repo/packages/has',
        packageName: '@fklrtw/has',
        version: '0.0.1',
        internalDependencies: [],
      },
    ];

    const sortedPackages = sortPackagesTopologically(packages);
    assert.deepEqual(
      sortedPackages.map((workspacePackage) => workspacePackage.packageName),
      ['@fklrtw/has', '@fklrtw/haui'],
    );
  });

  it('throws on circular internal dependencies', () => {
    const circularPackages: PublishableWorkspacePackage[] = [
      {
        directoryName: 'a',
        directoryPath: '/repo/packages/a',
        packageName: '@fklrtw/a',
        version: '0.0.1',
        internalDependencies: ['@fklrtw/b'],
      },
      {
        directoryName: 'b',
        directoryPath: '/repo/packages/b',
        packageName: '@fklrtw/b',
        version: '0.0.1',
        internalDependencies: ['@fklrtw/a'],
      },
    ];

    assert.throws(() => sortPackagesTopologically(circularPackages), /Circular dependency/);
  });
});

describe('discoverPublishablePackages', () => {
  const temporaryDirectories: string[] = [];

  afterEach(async () => {
    while (temporaryDirectories.length > 0) {
      const directoryToRemove = temporaryDirectories.pop();
      if (directoryToRemove) {
        await rm(directoryToRemove, {recursive: true, force: true});
      }
    }
  });

  it('discovers only non-private packages from the real repository in topological order', async () => {
    const publishablePackages = await discoverPublishablePackages(REPOSITORY_ROOT_PATH);
    assert.deepEqual(
      publishablePackages.map((workspacePackage) => workspacePackage.packageName),
      ['@fklrtw/has', '@fklrtw/haui'],
    );
  });

  it('skips private packages and preserves dependency order in synthetic workspaces', async () => {
    const mockRepoRoot = await mkdtemp(path.join(tmpdir(), 'publish-npm-test-'));
    temporaryDirectories.push(mockRepoRoot);

    const writeManifest = async (directoryName: string, manifest: Record<string, unknown>): Promise<void> => {
      const directoryPath = path.join(mockRepoRoot, 'packages', directoryName);
      await mkdir(directoryPath, {recursive: true});
      await writeFile(path.join(directoryPath, 'package.json'), JSON.stringify(manifest), 'utf8');
    };

    await writeManifest('core', {name: '@fklrtw/core', version: '0.0.1'});
    await writeManifest('ui', {
      name: '@fklrtw/ui',
      version: '0.0.1',
      dependencies: {'@fklrtw/core': '0.0.1'},
    });
    await writeManifest('app', {
      name: '@fklrtw/app',
      version: '0.0.1',
      private: true,
      dependencies: {'@fklrtw/core': '0.0.1', '@fklrtw/ui': '0.0.1'},
    });

    const publishablePackages = await discoverPublishablePackages(mockRepoRoot);
    assert.deepEqual(
      publishablePackages.map((workspacePackage) => workspacePackage.packageName),
      ['@fklrtw/core', '@fklrtw/ui'],
    );
  });
});

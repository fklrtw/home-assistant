import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import * as path from 'node:path';
import {afterEach, describe, it} from 'node:test';
import {
  discoverAddonPackages,
  parseCliArguments,
  resolveAddonPackage,
  resolveWorkspacePackageDependencies,
} from './addon-utils.js';

/**
 * Helper to create a minimal workspace package directory inside a temp monorepo.
 */
async function createMockWorkspacePackage(
  repositoryRootPath: string,
  directoryName: string,
  manifest: Record<string, unknown>,
  configYaml?: string,
): Promise<void> {
  const packageDirectoryPath = path.join(repositoryRootPath, 'packages', directoryName);
  await mkdir(packageDirectoryPath, {recursive: true});
  await writeFile(
    path.join(packageDirectoryPath, 'package.json'),
    JSON.stringify(manifest, null, 2),
    'utf8',
  );

  if (typeof configYaml === 'string') {
    await writeFile(path.join(packageDirectoryPath, 'config.yaml'), configYaml, 'utf8');
  }
}

describe('addon-utils', () => {
  const temporaryDirectories: string[] = [];

  afterEach(async () => {
    while (temporaryDirectories.length > 0) {
      const directoryToRemove = temporaryDirectories.pop();
      if (directoryToRemove) {
        await rm(directoryToRemove, {recursive: true, force: true});
      }
    }
  });

  it('discovers only packages containing both package.json and config.yaml', async () => {
    const repositoryRootPath = await mkdtemp(path.join(tmpdir(), 'haic-addon-utils-'));
    temporaryDirectories.push(repositoryRootPath);

    await createMockWorkspacePackage(repositoryRootPath, 'has', {name: '@fklrtw/has'});
    await createMockWorkspacePackage(
      repositoryRootPath,
      'haic',
      {name: '@fklrtw/haic', dependencies: {'@fklrtw/has': '*'}},
      'slug: "fklrtw_haic"\nversion: "0.0.1"\n',
    );
    await createMockWorkspacePackage(
      repositoryRootPath,
      'alpha',
      {name: '@fklrtw/alpha', dependencies: {'@fklrtw/has': '*'}},
      'slug: "fklrtw_alpha"\nversion: "1.0.0"\n',
    );

    const discovered = await discoverAddonPackages(repositoryRootPath);
    assert.deepEqual(discovered, [
      {
        directoryName: 'alpha',
        packageName: '@fklrtw/alpha',
        relativeDirectoryPath: 'packages/alpha',
      },
      {
        directoryName: 'haic',
        packageName: '@fklrtw/haic',
        relativeDirectoryPath: 'packages/haic',
      },
    ]);
  });

  it('auto-selects a single add-on, matches by directory or npm name, and requires --app when multiple exist', async () => {
    const singleRepoPath = await mkdtemp(path.join(tmpdir(), 'haic-single-addon-'));
    temporaryDirectories.push(singleRepoPath);

    await createMockWorkspacePackage(
      singleRepoPath,
      'haic',
      {name: '@fklrtw/haic'},
      'slug: "fklrtw_haic"\nversion: "0.0.1"\n',
    );

    assert.equal((await resolveAddonPackage(singleRepoPath)).directoryName, 'haic');
    assert.equal((await resolveAddonPackage(singleRepoPath, '@fklrtw/haic')).directoryName, 'haic');
    await assert.rejects(
      () => resolveAddonPackage(singleRepoPath, 'nonexistent'),
      /Unknown add-on package "nonexistent"/,
    );

    const multiRepoPath = await mkdtemp(path.join(tmpdir(), 'haic-multi-addon-'));
    temporaryDirectories.push(multiRepoPath);

    await createMockWorkspacePackage(
      multiRepoPath,
      'haic',
      {name: '@fklrtw/haic'},
      'slug: "fklrtw_haic"\nversion: "0.0.1"\n',
    );
    await createMockWorkspacePackage(
      multiRepoPath,
      'other',
      {name: '@fklrtw/other'},
      'slug: "fklrtw_other"\nversion: "0.1.0"\n',
    );

    await assert.rejects(
      () => resolveAddonPackage(multiRepoPath),
      /Multiple add-on packages found.*--app <name> or --all/,
    );
    assert.equal((await resolveAddonPackage(multiRepoPath, 'other')).directoryName, 'other');
  });

  it('resolves only transitive internal workspace dependencies for a target app', async () => {
    const repositoryRootPath = await mkdtemp(path.join(tmpdir(), 'haic-deps-'));
    temporaryDirectories.push(repositoryRootPath);

    await createMockWorkspacePackage(repositoryRootPath, 'core', {name: '@fklrtw/core'});
    await createMockWorkspacePackage(repositoryRootPath, 'has', {
      name: '@fklrtw/has',
      dependencies: {'@fklrtw/core': '*'},
    });
    await createMockWorkspacePackage(repositoryRootPath, 'haui', {
      name: '@fklrtw/haui',
      peerDependencies: {'@fklrtw/has': '*'},
    });
    await createMockWorkspacePackage(
      repositoryRootPath,
      'headless-app',
      {name: '@fklrtw/headless-app', dependencies: {'@fklrtw/has': '*'}},
      'slug: "fklrtw_headless"\nversion: "0.1.0"\n',
    );
    await createMockWorkspacePackage(
      repositoryRootPath,
      'ui-app',
      {name: '@fklrtw/ui-app', dependencies: {'@fklrtw/haui': '*'}},
      'slug: "fklrtw_ui"\nversion: "0.1.0"\n',
    );

    assert.deepEqual(
      await resolveWorkspacePackageDependencies(repositoryRootPath, 'headless-app'),
      ['core', 'has', 'headless-app'],
    );
    assert.deepEqual(
      await resolveWorkspacePackageDependencies(repositoryRootPath, 'ui-app'),
      ['core', 'has', 'haui', 'ui-app'],
    );
  });

  it('parses CLI flags, inline values, short aliases, and rejects invalid arguments', () => {
    assert.deepEqual(
      parseCliArguments(['--app', 'haic', '-o', 'out.zip', '--version=1.2.3', 'extra']),
      {
        app: 'haic',
        outputPath: 'out.zip',
        version: '1.2.3',
        all: false,
        positional: ['extra'],
      },
    );
    assert.deepEqual(parseCliArguments(['--all', '-a', 'other']), {
      app: 'other',
      all: true,
      positional: [],
    });
    assert.throws(() => parseCliArguments(['--app']), /requires a value/);
    assert.throws(() => parseCliArguments(['--output=']), /requires a non-empty value/);
    assert.throws(() => parseCliArguments(['--bogus']), /Unknown flag "--bogus"/);
  });
});

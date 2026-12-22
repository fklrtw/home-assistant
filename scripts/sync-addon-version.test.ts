import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import * as path from 'node:path';
import {afterEach, describe, it} from 'node:test';
import {syncAddonVersion, syncAllAddonVersions, updateConfigYamlVersion} from './sync-addon-version.js';

describe('updateConfigYamlVersion', () => {
  it('replaces double-quoted version while preserving surrounding fields and inline comments', () => {
    const originalConfigYaml = [
      'name: "@fklrtw/haic"',
      'description: "An app to monitor ventilation necessity and give feedback."',
      'version: "0.0.1" # current release',
      'slug: "fklrtw_haic"',
    ].join('\n');

    const updatedConfigYaml = updateConfigYamlVersion(originalConfigYaml, '0.0.2');

    assert.equal(
      updatedConfigYaml,
      [
        'name: "@fklrtw/haic"',
        'description: "An app to monitor ventilation necessity and give feedback."',
        'version: "0.0.2" # current release',
        'slug: "fklrtw_haic"',
      ].join('\n'),
    );
  });

  it('preserves single quotes and adds double quotes when version was unquoted', () => {
    assert.equal(
      updateConfigYamlVersion("version: '0.0.1'\n", '1.2.3'),
      "version: '1.2.3'\n",
    );
    assert.equal(
      updateConfigYamlVersion('version: 0.0.1\n', '1.2.3-beta.1'),
      'version: "1.2.3-beta.1"\n',
    );
  });

  it('throws when version field is missing or target version is invalid', () => {
    assert.throws(
      () => updateConfigYamlVersion('slug: "fklrtw_haic"\n', '0.0.2'),
      /missing a top-level "version" field/,
    );
    assert.throws(
      () => updateConfigYamlVersion('version: "0.0.1"\n', ''),
      /Invalid add-on version/,
    );
    assert.throws(
      () => updateConfigYamlVersion('version: "0.0.1"\n', '0.0.2 # bad'),
      /Invalid add-on version/,
    );
  });
});

describe('syncAddonVersion', () => {
  const temporaryDirectories: string[] = [];

  afterEach(async () => {
    while (temporaryDirectories.length > 0) {
      const directoryToRemove = temporaryDirectories.pop();
      if (directoryToRemove) {
        await rm(directoryToRemove, {recursive: true, force: true});
      }
    }
  });

  it('reads version from packages/haic/package.json and updates packages/haic/config.yaml in place', async () => {
    const temporaryDirectory = await mkdtemp(path.join(tmpdir(), 'haic-version-sync-'));
    temporaryDirectories.push(temporaryDirectory);

    const haicPackageDirectory = path.join(temporaryDirectory, 'packages', 'haic');
    await mkdir(haicPackageDirectory, {recursive: true});

    await writeFile(
      path.join(haicPackageDirectory, 'package.json'),
      JSON.stringify({name: '@fklrtw/haic', version: '0.0.2'}, null, 2),
      'utf8',
    );
    await writeFile(
      path.join(haicPackageDirectory, 'config.yaml'),
      'name: "@fklrtw/haic"\nversion: "0.0.1"\nslug: "fklrtw_haic"\n',
      'utf8',
    );

    const syncedVersion = await syncAddonVersion(temporaryDirectory);
    const updatedConfigYaml = await readFile(path.join(haicPackageDirectory, 'config.yaml'), 'utf8');

    assert.equal(syncedVersion, '0.0.2');
    assert.equal(
      updatedConfigYaml,
      'name: "@fklrtw/haic"\nversion: "0.0.2"\nslug: "fklrtw_haic"\n',
    );
  });

  it('syncs a specific app or all discovered apps in a multi-addon monorepo', async () => {
    const temporaryDirectory = await mkdtemp(path.join(tmpdir(), 'haic-multi-version-sync-'));
    temporaryDirectories.push(temporaryDirectory);

    const haicDirectory = path.join(temporaryDirectory, 'packages', 'haic');
    const secondAppDirectory = path.join(temporaryDirectory, 'packages', 'second_app');
    await mkdir(haicDirectory, {recursive: true});
    await mkdir(secondAppDirectory, {recursive: true});

    await writeFile(path.join(haicDirectory, 'package.json'), JSON.stringify({name: '@fklrtw/haic', version: '0.3.0'}), 'utf8');
    await writeFile(path.join(haicDirectory, 'config.yaml'), 'version: "0.1.0"\nslug: "fklrtw_haic"\n', 'utf8');

    await writeFile(path.join(secondAppDirectory, 'package.json'), JSON.stringify({name: '@fklrtw/second-app', version: '1.4.2'}), 'utf8');
    await writeFile(path.join(secondAppDirectory, 'config.yaml'), 'version: "1.0.0"\nslug: "fklrtw_second"\n', 'utf8');

    const singleVersion = await syncAddonVersion(temporaryDirectory, {app: 'second_app'});
    assert.equal(singleVersion, '1.4.2');
    assert.equal(
      await readFile(path.join(haicDirectory, 'config.yaml'), 'utf8'),
      'version: "0.1.0"\nslug: "fklrtw_haic"\n',
    );

    const allResults = await syncAllAddonVersions(temporaryDirectory);
    assert.deepEqual(allResults, [
      {app: 'haic', version: '0.3.0'},
      {app: 'second_app', version: '1.4.2'},
    ]);
  });
});

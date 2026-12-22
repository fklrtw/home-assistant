import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import * as path from 'node:path';
import {afterEach, describe, it} from 'node:test';
import {fileURLToPath} from 'node:url';
import {listAddons, parseAddonConfigYaml} from './list-addons.js';

const REPOSITORY_ROOT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('parseAddonConfigYaml', () => {
  it('parses slug, version, optional image, and arch list from config.yaml', () => {
    const parsedConfig = parseAddonConfigYaml([
      'name: "@fklrtw/haic"',
      'version: "0.0.1"',
      'slug: "fklrtw_haic"',
      'image: "ghcr.io/fklrtw/haic" # multi-arch manifest',
      'arch:',
      '  - aarch64',
      '  - amd64',
      'options: {}',
    ].join('\n'));

    assert.deepEqual(parsedConfig, {
      slug: 'fklrtw_haic',
      version: '0.0.1',
      image: 'ghcr.io/fklrtw/haic',
      arch: ['aarch64', 'amd64'],
    });
  });

  it('returns null image when config.yaml omits image', () => {
    const parsedConfig = parseAddonConfigYaml([
      'slug: "fklrtw_local"',
      'version: "1.2.3"',
      'arch:',
      '  - amd64',
    ].join('\n'));

    assert.deepEqual(parsedConfig, {
      slug: 'fklrtw_local',
      version: '1.2.3',
      image: null,
      arch: ['amd64'],
    });
  });

  it('throws when slug or version is missing', () => {
    assert.throws(() => parseAddonConfigYaml('version: "0.0.1"\n'), /missing a non-empty "slug"/);
    assert.throws(() => parseAddonConfigYaml('slug: "fklrtw_haic"\n'), /missing a non-empty "version"/);
  });
});

describe('listAddons', () => {
  const temporaryDirectories: string[] = [];

  afterEach(async () => {
    while (temporaryDirectories.length > 0) {
      const directoryToRemove = temporaryDirectories.pop();
      if (directoryToRemove) {
        await rm(directoryToRemove, {recursive: true, force: true});
      }
    }
  });

  it('discovers haic from the real repository', async () => {
    const addons = await listAddons(REPOSITORY_ROOT_PATH);
    const haicAddon = addons.find((addon) => addon.directoryName === 'haic');

    assert.ok(haicAddon);
    assert.equal(haicAddon.packageName, '@fklrtw/haic');
    assert.equal(haicAddon.slug, 'fklrtw_haic');
    assert.equal(haicAddon.image, 'ghcr.io/fklrtw/haic');
    assert.equal(haicAddon.dockerfilePath, 'packages/haic/Dockerfile');
    assert.deepEqual(haicAddon.arch, ['aarch64', 'amd64']);
  });

  it('discovers multiple apps sorted by directory name and ignores library packages', async () => {
    const mockRepoRoot = await mkdtemp(path.join(tmpdir(), 'list-addons-test-'));
    temporaryDirectories.push(mockRepoRoot);

    const createPackage = async (
      directoryName: string,
      packageJson: Record<string, unknown>,
      configYaml?: string,
    ): Promise<void> => {
      const packageDirectory = path.join(mockRepoRoot, 'packages', directoryName);
      await mkdir(packageDirectory, {recursive: true});
      await writeFile(path.join(packageDirectory, 'package.json'), JSON.stringify(packageJson), 'utf8');
      if (typeof configYaml === 'string') {
        await writeFile(path.join(packageDirectory, 'config.yaml'), configYaml, 'utf8');
      }
    };

    await createPackage('has', {name: '@fklrtw/has', version: '0.0.1'});
    await createPackage(
      'zeta',
      {name: '@fklrtw/zeta', version: '0.2.0'},
      'slug: "fklrtw_zeta"\nversion: "0.2.0"\narch:\n  - amd64\n',
    );
    await createPackage(
      'alpha',
      {name: '@fklrtw/alpha', version: '0.1.0'},
      'slug: "fklrtw_alpha"\nversion: "0.1.0"\nimage: "ghcr.io/fklrtw/alpha"\narch:\n  - aarch64\n  - amd64\n',
    );

    const addons = await listAddons(mockRepoRoot);
    assert.deepEqual(
      addons.map((addon) => addon.directoryName),
      ['alpha', 'zeta'],
    );
    assert.equal(addons[0]?.image, 'ghcr.io/fklrtw/alpha');
    assert.equal(addons[1]?.image, null);
  });
});

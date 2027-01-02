import spawnAsync from '@expo/spawn-async';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';

import { EasCommandError } from '../../commandUtils/errors';
import {
  MAX_DEBUG_SYMBOLS_MAPPING_BYTES,
  MAX_DEBUG_SYMBOLS_ZIP_BYTES,
  assertDebugSymbolsSizeWithinLimit,
  prepareDebugSymbolsSourceAsync,
} from '../debugSymbolsSource';

jest.mock('@expo/spawn-async');

const mockSpawnAsync = jest.mocked(spawnAsync);

const DITTO_FLAGS = ['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--noacl'];

describe('prepareDebugSymbolsSourceAsync', () => {
  const originalPlatform = process.platform;
  let root: string;

  function setPlatform(platform: string): void {
    Object.defineProperty(process, 'platform', { value: platform });
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    setPlatform('darwin');
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'debug-symbols-test-'));
    mockSpawnAsync.mockResolvedValue({} as any);
  });

  afterEach(async () => {
    setPlatform(originalPlatform);
    await fs.remove(root);
  });

  it('uploads a .zip file as it is, ignoring the extension case', async () => {
    const file = path.join(root, 'Symbols.ZIP');
    await fs.writeFile(file, 'zip');

    const source = await prepareDebugSymbolsSourceAsync(file);

    expect(source).toMatchObject({ kind: 'zip', filePath: file, filename: 'Symbols.ZIP' });
    expect(mockSpawnAsync).not.toHaveBeenCalled();
  });

  it('uploads any other file as an R8 mapping file', async () => {
    const file = path.join(root, 'mapping.txt');
    await fs.writeFile(file, 'mapping');

    const source = await prepareDebugSymbolsSourceAsync(file);

    expect(source).toMatchObject({ kind: 'mapping', filePath: file, filename: 'mapping.txt' });
    expect(mockSpawnAsync).not.toHaveBeenCalled();
  });

  it('zips a .dSYM directory', async () => {
    const dsym = path.join(root, 'MyApp.app.dSYM');
    await fs.mkdirp(dsym);

    const source = await prepareDebugSymbolsSourceAsync(dsym);

    expect(source.kind).toBe('zip');
    expect(source.filename).toBe('MyApp.app.dSYM.zip');
    expect(path.basename(source.filePath)).toBe('MyApp.app.dSYM.zip');
    expect(mockSpawnAsync).toHaveBeenCalledWith('ditto', [
      ...DITTO_FLAGS,
      '--keepParent',
      dsym,
      source.filePath,
    ]);
    await source.cleanupAsync();
  });

  it('zips the .dSYM bundle of an .xcarchive and names the zip after the archive', async () => {
    const dsym = path.join(root, 'MyApp.xcarchive', 'dSYMs', 'MyApp.app.dSYM');
    await fs.mkdirp(dsym);

    const source = await prepareDebugSymbolsSourceAsync(path.join(root, 'MyApp.xcarchive'));

    expect(source.filename).toBe('MyApp.dSYMs.zip');
    expect(mockSpawnAsync).toHaveBeenCalledWith('ditto', [
      ...DITTO_FLAGS,
      '--keepParent',
      dsym,
      source.filePath,
    ]);
    await source.cleanupAsync();
  });

  it('fails for an .xcarchive without a dSYMs folder', async () => {
    await fs.mkdirp(path.join(root, 'MyApp.xcarchive'));

    await expect(
      prepareDebugSymbolsSourceAsync(path.join(root, 'MyApp.xcarchive'))
    ).rejects.toThrow('MyApp.xcarchive has no dSYMs folder');
    expect(mockSpawnAsync).not.toHaveBeenCalled();
  });

  it('fails for an .xcarchive whose dSYMs folder has no .dSYM bundle', async () => {
    await fs.mkdirp(path.join(root, 'MyApp.xcarchive', 'dSYMs'));

    await expect(
      prepareDebugSymbolsSourceAsync(path.join(root, 'MyApp.xcarchive'))
    ).rejects.toThrow('MyApp.xcarchive has no .dSYM bundle in its dSYMs folder');
    expect(mockSpawnAsync).not.toHaveBeenCalled();
  });

  it('zips only the .dSYM bundle of a directory, not the files next to it', async () => {
    const directory = path.join(root, 'build');
    const dsym = path.join(directory, 'nested', 'MyApp.app.dSYM');
    await fs.mkdirp(path.join(dsym, 'Contents'));
    await fs.mkdirp(path.join(directory, 'MyApp.app'));
    await fs.writeFile(path.join(directory, 'signing.p12'), 'secret');

    const source = await prepareDebugSymbolsSourceAsync(directory);

    expect(source.filename).toBe('build.dSYMs.zip');
    expect(mockSpawnAsync).toHaveBeenCalledTimes(1);
    expect(mockSpawnAsync).toHaveBeenCalledWith('ditto', [
      ...DITTO_FLAGS,
      '--keepParent',
      dsym,
      source.filePath,
    ]);
    await source.cleanupAsync();
  });

  it('does not look inside a .dSYM bundle for more bundles', async () => {
    const directory = path.join(root, 'build');
    const dsym = path.join(directory, 'MyApp.app.dSYM');
    await fs.mkdirp(path.join(dsym, 'Inner.dSYM'));

    const source = await prepareDebugSymbolsSourceAsync(directory);

    expect(mockSpawnAsync).toHaveBeenCalledWith('ditto', [
      ...DITTO_FLAGS,
      '--keepParent',
      dsym,
      source.filePath,
    ]);
    await source.cleanupAsync();
  });

  it('does not follow symlinks to .dSYM bundles', async () => {
    const directory = path.join(root, 'build');
    const outside = path.join(root, 'outside', 'MyApp.app.dSYM');
    await fs.mkdirp(outside);
    await fs.mkdirp(directory);
    await fs.symlink(outside, path.join(directory, 'MyApp.app.dSYM'));

    await expect(prepareDebugSymbolsSourceAsync(directory)).rejects.toThrow(
      /Pass a \.zip of \.dSYM bundles/
    );
    expect(mockSpawnAsync).not.toHaveBeenCalled();
  });

  it('stages several bundles in one folder so each zip entry starts with its bundle name', async () => {
    const directory = path.join(root, 'build');
    await fs.mkdirp(path.join(directory, 'MyApp.app.dSYM', 'Contents'));
    await fs.mkdirp(path.join(directory, 'nested', 'MyExtension.appex.dSYM', 'Contents'));
    await fs.writeFile(path.join(directory, 'signing.p12'), 'secret');
    let stagedEntries: string[] = [];
    let stagingDirectory = '';
    mockSpawnAsync.mockImplementation((async (_command: string, args: string[]) => {
      stagingDirectory = args[args.length - 2];
      stagedEntries = await fs.readdir(stagingDirectory);
      return {};
    }) as any);

    const source = await prepareDebugSymbolsSourceAsync(directory);

    expect(source.filename).toBe('build.dSYMs.zip');
    expect(mockSpawnAsync).toHaveBeenCalledWith('ditto', [
      ...DITTO_FLAGS,
      stagingDirectory,
      source.filePath,
    ]);
    expect(path.dirname(stagingDirectory)).toBe(path.dirname(source.filePath));
    expect(stagedEntries).toEqual(['MyApp.app.dSYM', 'MyExtension.appex.dSYM']);
    await source.cleanupAsync();
    expect(await fs.pathExists(stagingDirectory)).toBe(false);
  });

  it('stages the bundles of an .xcarchive and names the zip after the archive', async () => {
    const dsyms = path.join(root, 'MyApp.xcarchive', 'dSYMs');
    await fs.mkdirp(path.join(dsyms, 'MyApp.app.dSYM'));
    await fs.mkdirp(path.join(dsyms, 'MyExtension.appex.dSYM'));

    const source = await prepareDebugSymbolsSourceAsync(path.join(root, 'MyApp.xcarchive'));

    expect(source.filename).toBe('MyApp.dSYMs.zip');
    const args = mockSpawnAsync.mock.calls[0][1] as string[];
    expect(args).not.toContain('--keepParent');
    await source.cleanupAsync();
  });

  it('fails when two bundles have the same name and names both paths', async () => {
    const directory = path.join(root, 'build');
    const debug = path.join(directory, 'Debug', 'MyApp.app.dSYM');
    const release = path.join(directory, 'Release', 'MyApp.app.dSYM');
    await fs.mkdirp(debug);
    await fs.mkdirp(release);

    const error = await prepareDebugSymbolsSourceAsync(directory).catch(e => e);

    expect(error).toBeInstanceOf(EasCommandError);
    expect(error.message).toContain(debug);
    expect(error.message).toContain(release);
    expect(error.message).toContain('narrower --path');
    expect(mockSpawnAsync).not.toHaveBeenCalled();
  });

  it('fails for a directory without a .dSYM and says what is expected', async () => {
    const directory = path.join(root, 'build');
    await fs.mkdirp(path.join(directory, 'nested'));

    await expect(prepareDebugSymbolsSourceAsync(directory)).rejects.toThrow(
      /Pass a \.zip of \.dSYM bundles/
    );
    expect(mockSpawnAsync).not.toHaveBeenCalled();
  });

  it('fails for a directory when not on macOS and asks for a .zip', async () => {
    setPlatform('linux');
    const dsym = path.join(root, 'MyApp.app.dSYM');
    await fs.mkdirp(dsym);

    await expect(prepareDebugSymbolsSourceAsync(dsym)).rejects.toThrow(
      'Create a .zip of the .dSYM bundles'
    );
    expect(mockSpawnAsync).not.toHaveBeenCalled();
  });

  it('still accepts a file when not on macOS', async () => {
    setPlatform('linux');
    const file = path.join(root, 'mapping.txt');
    await fs.writeFile(file, 'mapping');

    await expect(prepareDebugSymbolsSourceAsync(file)).resolves.toMatchObject({
      kind: 'mapping',
    });
  });

  it('removes the temporary directory when ditto fails', async () => {
    const dsym = path.join(root, 'MyApp.app.dSYM');
    await fs.mkdirp(dsym);
    mockSpawnAsync.mockRejectedValue(Object.assign(new Error('boom'), { stderr: 'ditto failed' }));
    const mkdtempSpy = jest.spyOn(fs, 'mkdtemp');

    await expect(prepareDebugSymbolsSourceAsync(dsym)).rejects.toThrow('ditto failed');

    const temporaryDirectory = (await mkdtempSpy.mock.results[0].value) as string;
    expect(await fs.pathExists(temporaryDirectory)).toBe(false);
    mkdtempSpy.mockRestore();
  });

  it('removes the staging folder and the temporary directory when ditto fails for several bundles', async () => {
    await fs.mkdirp(path.join(root, 'build', 'A.app.dSYM'));
    await fs.mkdirp(path.join(root, 'build', 'B.app.dSYM'));
    mockSpawnAsync.mockRejectedValue(Object.assign(new Error('boom'), { stderr: 'ditto failed' }));
    const mkdtempSpy = jest.spyOn(fs, 'mkdtemp');

    await expect(prepareDebugSymbolsSourceAsync(path.join(root, 'build'))).rejects.toThrow(
      'ditto failed'
    );

    const temporaryDirectory = (await mkdtempSpy.mock.results[0].value) as string;
    expect(await fs.pathExists(temporaryDirectory)).toBe(false);
    mkdtempSpy.mockRestore();
  });

  it('removes the temporary directory on cleanup', async () => {
    const dsym = path.join(root, 'MyApp.app.dSYM');
    await fs.mkdirp(dsym);

    const source = await prepareDebugSymbolsSourceAsync(dsym);
    await source.cleanupAsync();

    expect(await fs.pathExists(path.dirname(source.filePath))).toBe(false);
  });

  it('fails when the path does not exist', async () => {
    await expect(prepareDebugSymbolsSourceAsync(path.join(root, 'missing'))).rejects.toThrow(
      'does not exist'
    );
  });
});

describe(assertDebugSymbolsSizeWithinLimit, () => {
  it('allows a zip of exactly 1 GiB and rejects one byte more', () => {
    expect(MAX_DEBUG_SYMBOLS_ZIP_BYTES).toBe(1073741824);
    expect(() => {
      assertDebugSymbolsSizeWithinLimit('zip', 1073741824);
    }).not.toThrow();
    expect(() => {
      assertDebugSymbolsSizeWithinLimit('zip', 1073741825);
    }).toThrow(/1073741825 bytes.*limit of 1024\.0 MiB \(1073741824 bytes\)/);
  });

  it('allows a mapping file of exactly 256 MiB and rejects one byte more', () => {
    expect(MAX_DEBUG_SYMBOLS_MAPPING_BYTES).toBe(268435456);
    expect(() => {
      assertDebugSymbolsSizeWithinLimit('mapping', 268435456);
    }).not.toThrow();
    expect(() => {
      assertDebugSymbolsSizeWithinLimit('mapping', 268435457);
    }).toThrow(/268435457 bytes.*limit of 256\.0 MiB \(268435456 bytes\)/);
  });
});

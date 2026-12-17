import spawnAsync from '@expo/spawn-async';
import fs from 'fs-extra';
import StreamZip from 'node-stream-zip';
import os from 'node:os';
import path from 'node:path';

import { prepareDebugSymbolsSourceAsync } from '../debugSymbolsSource';

const describeOnMacOS = process.platform === 'darwin' ? describe : describe.skip;

async function writeBundleAsync(bundle: string, binaryName: string): Promise<string> {
  const dwarfDirectory = path.join(bundle, 'Contents', 'Resources', 'DWARF');
  await fs.mkdirp(dwarfDirectory);
  const binary = path.join(dwarfDirectory, binaryName);
  await fs.writeFile(binary, 'binary');
  return binary;
}

async function readZipEntryNamesAsync(zipPath: string): Promise<string[]> {
  const zip = new StreamZip.async({ file: zipPath });
  try {
    return Object.keys(await zip.entries());
  } finally {
    await zip.close();
  }
}

describeOnMacOS('prepareDebugSymbolsSourceAsync with the real ditto', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'debug-symbols-ditto-test-'));
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  it('creates a zip without AppleDouble "._" entries', async () => {
    const binary = await writeBundleAsync(path.join(root, 'MyApp.app.dSYM'), 'MyApp');
    // An extended attribute makes a plain ditto add a "._MyApp" entry.
    await spawnAsync('xattr', ['-w', 'com.example.attribute', 'value', binary]);

    const source = await prepareDebugSymbolsSourceAsync(path.join(root, 'MyApp.app.dSYM'));
    try {
      const names = await readZipEntryNamesAsync(source.filePath);

      expect(names).toContain('MyApp.app.dSYM/Contents/Resources/DWARF/MyApp');
      expect(names.filter(name => path.basename(name).startsWith('._'))).toEqual([]);
      expect(names.some(name => name.startsWith('__MACOSX'))).toBe(false);
    } finally {
      await source.cleanupAsync();
    }
  });

  it('leaves out the files next to a nested bundle', async () => {
    const directory = path.join(root, 'build');
    await writeBundleAsync(path.join(directory, 'nested', 'MyApp.app.dSYM'), 'MyApp');
    await fs.writeFile(path.join(directory, 'signing.p12'), 'secret');
    await fs.mkdirp(path.join(directory, 'MyApp.app'));
    await fs.writeFile(path.join(directory, 'MyApp.app', 'MyApp'), 'app binary');

    const source = await prepareDebugSymbolsSourceAsync(directory);
    try {
      const names = await readZipEntryNamesAsync(source.filePath);

      expect(names).toContain('MyApp.app.dSYM/Contents/Resources/DWARF/MyApp');
      expect(names.filter(name => !name.startsWith('MyApp.app.dSYM/'))).toEqual([]);
    } finally {
      await source.cleanupAsync();
    }
  });

  it('puts every bundle at the top of the zip when there are several', async () => {
    const directory = path.join(root, 'build');
    await writeBundleAsync(path.join(directory, 'MyApp.app.dSYM'), 'MyApp');
    await writeBundleAsync(path.join(directory, 'nested', 'MyExtension.appex.dSYM'), 'MyExtension');
    await fs.writeFile(path.join(directory, 'signing.p12'), 'secret');

    const source = await prepareDebugSymbolsSourceAsync(directory);
    try {
      const names = await readZipEntryNamesAsync(source.filePath);

      expect(source.filename).toBe('build.dSYMs.zip');
      expect(names).toContain('MyApp.app.dSYM/Contents/Resources/DWARF/MyApp');
      expect(names).toContain('MyExtension.appex.dSYM/Contents/Resources/DWARF/MyExtension');
      expect(
        names.filter(
          name => !name.startsWith('MyApp.app.dSYM/') && !name.startsWith('MyExtension.appex.dSYM/')
        )
      ).toEqual([]);
      expect(names.filter(name => path.basename(name).startsWith('._'))).toEqual([]);
    } finally {
      await source.cleanupAsync();
    }
  });
});

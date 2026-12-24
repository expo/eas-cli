import spawnAsync from '@expo/spawn-async';
import { vol } from 'memfs';

import {
  exportIconComposerImageAsync,
  getIconComposerAssetHashesAsync,
  getIconComposerFingerprintAsync,
  isIconComposerFileAsync,
} from '../iconComposer';

jest.mock('fs');
jest.mock('@expo/spawn-async');

// The layer images of expo-template-default's `assets/expo.icon` are only checked by hash, so
// these tests use other contents and check the result for a non-template file.

beforeEach(() => {
  vol.reset();
  jest.resetAllMocks();
});

describe(isIconComposerFileAsync, () => {
  it('is true for a .icon directory and false for files', async () => {
    vol.fromJSON({ '/app/app.icon/icon.json': '{}', '/app/icon.png': 'png' });

    await expect(isIconComposerFileAsync('/app/app.icon')).resolves.toBe(true);
    await expect(isIconComposerFileAsync('/app/icon.png')).resolves.toBe(false);
    await expect(isIconComposerFileAsync('/app/missing.icon')).resolves.toBe(false);
  });

  it('is false for a .icon directory without icon.json', async () => {
    vol.fromJSON({ '/app/app.icon/Assets/logo.png': 'logo' });

    await expect(isIconComposerFileAsync('/app/app.icon')).resolves.toBe(false);
  });
});

describe(getIconComposerAssetHashesAsync, () => {
  it('hashes the layer images, sorted by path', async () => {
    vol.fromJSON({
      '/app/app.icon/icon.json': '{}',
      '/app/app.icon/Assets/b.svg': 'b',
      '/app/app.icon/Assets/a.png': 'a',
      '/app/app.icon/Assets/.DS_Store': 'finder',
    });

    await expect(getIconComposerAssetHashesAsync('/app/app.icon')).resolves.toEqual([
      'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb',
      '3e23e8160039594a33894f6564e1b1348bbd7a0088d42c4acb73eeaed59c009d',
    ]);
  });

  it('skips hidden and backup files and ignores CRLF line endings in text files', async () => {
    vol.fromJSON({
      '/app/lf.icon/icon.json': '{}',
      '/app/lf.icon/Assets/logo.svg': '<svg>\n</svg>\n',
      '/app/crlf.icon/icon.json': '{}',
      '/app/crlf.icon/Assets/logo.svg': '<svg>\r\n</svg>\r\n',
      '/app/crlf.icon/Assets/._logo.svg': 'resource fork',
      '/app/crlf.icon/Assets/logo.svg~': 'backup',
    });

    await expect(getIconComposerAssetHashesAsync('/app/crlf.icon')).resolves.toEqual(
      await getIconComposerAssetHashesAsync('/app/lf.icon')
    );
  });

  it('is empty for a .icon file without layers', async () => {
    vol.fromJSON({ '/app/app.icon/icon.json': '{}' });

    await expect(getIconComposerAssetHashesAsync('/app/app.icon')).resolves.toEqual([]);
  });
});

describe(getIconComposerFingerprintAsync, () => {
  it('is the same for copies and ignores .DS_Store files', async () => {
    vol.fromJSON({
      '/a/app.icon/icon.json': '{"fill":1}',
      '/a/app.icon/Assets/glyph.svg': '<svg/>',
      '/b/app.icon/icon.json': '{"fill":1}',
      '/b/app.icon/Assets/glyph.svg': '<svg/>',
      '/b/app.icon/.DS_Store': 'finder',
      '/c/app.icon/icon.json': '{"fill":2}',
      '/c/app.icon/Assets/glyph.svg': '<svg/>',
    });

    const a = await getIconComposerFingerprintAsync('/a/app.icon');
    await expect(getIconComposerFingerprintAsync('/b/app.icon')).resolves.toBe(a);
    await expect(getIconComposerFingerprintAsync('/c/app.icon')).resolves.not.toBe(a);
  });
});

describe('getIctoolPathAsync', () => {
  const originalPlatform = process.platform;

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform });
  });

  async function getIctoolPathInFreshModuleAsync(): Promise<string | null> {
    let getIctoolPathAsync: () => Promise<string | null> = async () => null;
    jest.isolateModules(() => {
      ({ getIctoolPathAsync } = require('../iconComposer'));
    });
    return await getIctoolPathAsync();
  }

  it('uses ictool in the selected Xcode', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    jest.mocked(spawnAsync).mockResolvedValue({
      stdout: '/Applications/Xcode.app/Contents/Developer\n',
    } as any);
    vol.fromJSON({
      '/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool':
        '',
    });

    await expect(getIctoolPathInFreshModuleAsync()).resolves.toBe(
      '/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool'
    );
  });

  it('falls back to the standalone Icon Composer app', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    jest.mocked(spawnAsync).mockRejectedValue(new Error('xcode-select: no developer tools'));
    vol.fromJSON({ '/Applications/Icon Composer.app/Contents/Executables/ictool': '' });

    await expect(getIctoolPathInFreshModuleAsync()).resolves.toBe(
      '/Applications/Icon Composer.app/Contents/Executables/ictool'
    );
  });

  it('is null off macOS', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux' });

    await expect(getIctoolPathInFreshModuleAsync()).resolves.toBeNull();
    expect(spawnAsync).not.toHaveBeenCalled();
  });
});

describe(exportIconComposerImageAsync, () => {
  it('runs ictool for a 1024 px iOS image', async () => {
    jest.mocked(spawnAsync).mockImplementation((async () => {
      vol.fromJSON({ '/tmp/out.png': 'png' });
      return { stdout: '', stderr: '' };
    }) as any);

    await exportIconComposerImageAsync('/xcode/ictool', {
      iconPath: '/app/app.icon',
      outputPath: '/tmp/out.png',
    });

    expect(spawnAsync).toHaveBeenCalledWith('/xcode/ictool', [
      '/app/app.icon',
      '--export-image',
      '--output-file',
      '/tmp/out.png',
      '--platform',
      'iOS',
      '--rendition',
      'Default',
      '--width',
      '1024',
      '--height',
      '1024',
      '--scale',
      '1',
    ]);
  });

  it('stops ictool when the signal aborts', async () => {
    const kill = jest.fn();
    let rejectSpawn: (error: Error) => void = () => {};
    const promise = new Promise((_resolve, reject) => {
      rejectSpawn = reject;
    }) as any;
    promise.child = {
      kill: jest.fn(() => {
        kill();
        rejectSpawn(new Error('killed'));
      }),
    };
    jest.mocked(spawnAsync).mockReturnValue(promise);
    const abortController = new AbortController();

    const exportPromise = exportIconComposerImageAsync('/xcode/ictool', {
      iconPath: '/app/app.icon',
      outputPath: '/tmp/out.png',
      signal: abortController.signal,
    });
    abortController.abort();

    await expect(exportPromise).rejects.toThrow('killed');
    expect(kill).toHaveBeenCalled();
  });

  it('returns on abort and kills ictool when it ignores SIGTERM', async () => {
    jest.useFakeTimers();
    try {
      const promise = new Promise(() => {}) as any;
      promise.child = { kill: jest.fn() };
      jest.mocked(spawnAsync).mockReturnValue(promise);
      const abortController = new AbortController();

      const exportPromise = exportIconComposerImageAsync('/xcode/ictool', {
        iconPath: '/app/app.icon',
        outputPath: '/tmp/out.png',
        signal: abortController.signal,
      });
      abortController.abort();

      await expect(exportPromise).rejects.toThrow();
      expect(promise.child.kill).toHaveBeenCalledWith();
      jest.advanceTimersByTime(2_000);
      expect(promise.child.kill).toHaveBeenCalledWith('SIGKILL');
    } finally {
      jest.useRealTimers();
    }
  });

  it('throws when ictool writes no image', async () => {
    jest.mocked(spawnAsync).mockResolvedValue({ stdout: '', stderr: '' } as any);

    await expect(
      exportIconComposerImageAsync('/xcode/ictool', {
        iconPath: '/app/app.icon',
        outputPath: '/tmp/out.png',
      })
    ).rejects.toThrow('ictool did not export an image');
  });
});

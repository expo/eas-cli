import { vol } from 'memfs';
import { PNG } from 'pngjs';

import { parseHexColor, renderAdaptiveIconAsync } from '../adaptiveIcon';

jest.mock('fs');

type Rgba = [number, number, number, number];

function writePng(filePath: string, size: number, pixelAt: (x: number, y: number) => Rgba): void {
  const image = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      image.data.set(pixelAt(x, y), (size * y + x) * 4);
    }
  }
  vol.mkdirSync('/app/assets', { recursive: true });
  vol.writeFileSync(filePath, PNG.sync.write(image));
}

function pixel(image: PNG, x: number, y: number): Rgba {
  const i = (image.width * y + x) * 4;
  return [image.data[i], image.data[i + 1], image.data[i + 2], image.data[i + 3]];
}

const RED: Rgba = [255, 0, 0, 255];
const TRANSPARENT: Rgba = [0, 0, 0, 0];

beforeEach(() => {
  vol.reset();
  // A 108 px foreground: transparent, with a red 12 px square in the center.
  writePng('/app/assets/foreground.png', 108, (x, y) =>
    x >= 48 && x < 60 && y >= 48 && y < 60 ? RED : TRANSPARENT
  );
});

describe(renderAdaptiveIconAsync, () => {
  it('crops to the visible 72/108 center and fills the background color', async () => {
    const image = PNG.sync.read(
      await renderAdaptiveIconAsync({
        foregroundImagePath: '/app/assets/foreground.png',
        backgroundImagePath: null,
        backgroundColor: '#0000ff',
      })
    );

    expect([image.width, image.height]).toEqual([72, 72]);
    expect(pixel(image, 0, 0)).toEqual([0, 0, 255, 255]);
    expect(pixel(image, 36, 36)).toEqual(RED);
  });

  it('uses a white background by default', async () => {
    const image = PNG.sync.read(
      await renderAdaptiveIconAsync({
        foregroundImagePath: '/app/assets/foreground.png',
        backgroundImagePath: null,
        backgroundColor: null,
      })
    );

    expect(pixel(image, 0, 0)).toEqual([255, 255, 255, 255]);
  });

  it('draws the foreground over the background image', async () => {
    writePng('/app/assets/background.png', 108, () => [0, 255, 0, 255]);

    const image = PNG.sync.read(
      await renderAdaptiveIconAsync({
        foregroundImagePath: '/app/assets/foreground.png',
        backgroundImagePath: '/app/assets/background.png',
        backgroundColor: '#0000ff',
      })
    );

    expect(pixel(image, 0, 0)).toEqual([0, 255, 0, 255]);
    expect(pixel(image, 36, 36)).toEqual(RED);
  });

  it('blends a semi-transparent foreground', async () => {
    writePng('/app/assets/foreground.png', 108, () => [255, 0, 0, 128]);

    const image = PNG.sync.read(
      await renderAdaptiveIconAsync({
        foregroundImagePath: '/app/assets/foreground.png',
        backgroundImagePath: null,
        backgroundColor: '#0000ff',
      })
    );

    expect(pixel(image, 0, 0)).toEqual([128, 0, 127, 255]);
  });
});

describe(parseHexColor, () => {
  it.each([
    ['#fff', [255, 255, 255, 255]],
    ['#1a2b3c', [26, 43, 60, 255]],
    ['#801a2b3c', [26, 43, 60, 128]],
  ])('parses %s', (value, expected) => {
    expect(parseHexColor(value)).toEqual(expected);
  });

  it.each(['white', '#12345', ''])('returns null for %s', value => {
    expect(parseHexColor(value)).toBeNull();
  });
});

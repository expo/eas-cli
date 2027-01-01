import fs from 'fs-extra';
import { PNG } from 'pngjs';

/**
 * Adaptive icon layers are 108 dp square, and launchers mask all but the center 72 dp.
 * https://developer.android.com/develop/ui/views/launch/icon_design_adaptive
 */
const VISIBLE_RATIO = 72 / 108;

/** Expo's default for `android.adaptiveIcon.backgroundColor`. */
const DEFAULT_BACKGROUND_COLOR: Rgba = [255, 255, 255, 255];

type Rgba = [number, number, number, number];

/**
 * Draw an Android adaptive icon the way a launcher shows it: the foreground layer over the
 * background image or color, cropped to the visible center. Both layers must be PNG files.
 * Returns a PNG.
 */
export async function renderAdaptiveIconAsync({
  foregroundImagePath,
  backgroundImagePath,
  backgroundColor,
}: {
  foregroundImagePath: string;
  backgroundImagePath: string | null;
  backgroundColor: string | null;
}): Promise<Buffer> {
  const foreground = PNG.sync.read(await fs.readFile(foregroundImagePath));
  const background = backgroundImagePath
    ? PNG.sync.read(await fs.readFile(backgroundImagePath))
    : null;
  const color = resolveBackgroundColor(backgroundColor);

  const size = Math.max(
    1,
    Math.round(Math.min(foreground.width, foreground.height) * VISIBLE_RATIO)
  );
  const left = Math.floor((foreground.width - size) / 2);
  const top = Math.floor((foreground.height - size) / 2);
  const output = new PNG({ width: size, height: size });

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sourceX = left + x;
      const sourceY = top + y;
      // The background image should match the foreground's size; scale it if it does not.
      const under = background
        ? readPixel(
            background,
            Math.floor((sourceX * background.width) / foreground.width),
            Math.floor((sourceY * background.height) / foreground.height)
          )
        : color;
      const over = readPixel(foreground, sourceX, sourceY);
      writePixel(output, x, y, blend(over, under));
    }
  }

  return PNG.sync.write(output);
}

/** The background color that is drawn: the parsed color, or white when it is not set or not valid. */
export function resolveBackgroundColor(backgroundColor: string | null): Rgba {
  return (backgroundColor && parseHexColor(backgroundColor)) || DEFAULT_BACKGROUND_COLOR;
}

/** Parses `#RGB`, `#RRGGBB`, or Android's `#AARRGGBB`. Returns null for anything else. */
export function parseHexColor(value: string): Rgba | null {
  const hex = value.trim().replace(/^#/, '');
  if (!/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  if (hex.length === 3) {
    const [r, g, b] = hex.split('').map(digit => parseInt(digit + digit, 16));
    return [r, g, b, 255];
  }
  if (hex.length === 6) {
    return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)).concat(255) as Rgba;
  }
  if (hex.length === 8) {
    const [a, r, g, b] = [0, 2, 4, 6].map(i => parseInt(hex.slice(i, i + 2), 16));
    return [r, g, b, a];
  }
  return null;
}

function readPixel(image: PNG, x: number, y: number): Rgba {
  const i = (image.width * Math.min(y, image.height - 1) + Math.min(x, image.width - 1)) * 4;
  return [image.data[i], image.data[i + 1], image.data[i + 2], image.data[i + 3]];
}

function writePixel(image: PNG, x: number, y: number, [r, g, b, a]: Rgba): void {
  const i = (image.width * y + x) * 4;
  image.data[i] = r;
  image.data[i + 1] = g;
  image.data[i + 2] = b;
  image.data[i + 3] = a;
}

/** Source-over compositing of two non-premultiplied colors. */
function blend(over: Rgba, under: Rgba): Rgba {
  const overAlpha = over[3] / 255;
  const underAlpha = under[3] / 255;
  const alpha = overAlpha + underAlpha * (1 - overAlpha);
  if (alpha === 0) {
    return [0, 0, 0, 0];
  }
  const channel = (i: number): number =>
    Math.round((over[i] * overAlpha + under[i] * underAlpha * (1 - overAlpha)) / alpha);
  return [channel(0), channel(1), channel(2), Math.round(alpha * 255)];
}

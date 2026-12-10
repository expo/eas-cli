import { inflateSync } from 'node:zlib';

import {
  ORBIT_ATLAS_FRAMES,
  ORBIT_ATLAS_SIZE,
  ORBIT_ATLAS_VELOCITIES,
  ORBIT_ATLAS_ZLIB_BASE64,
} from './logoBannerAtlas';
import { type Rgb, type ShadingMode } from './logoBannerTheme';

export const BANNER_ROWS = 11;
export const MIN_BANNER_COLS = 44;
const MAX_BANNER_COLS = 84;

export type BannerBackdropStyle = 'bayer-silk' | 'none';

const VALID_BACKDROPS = new Set<string>(['bayer-silk', 'none']);

// 2x4 Braille dot offsets and Unicode bit flags (U+2800..U+28FF)
const BRAILLE_DOT_BITS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0x01],
  [0, 1, 0x02],
  [0, 2, 0x04],
  [0, 3, 0x40],
  [1, 0, 0x08],
  [1, 1, 0x10],
  [1, 2, 0x20],
  [1, 3, 0x80],
];

// 4x4 ordered Bayer threshold matrix indexed across cell boundaries (gx, gy)
const BAYER_4X4: readonly number[] = [
  0 / 16,
  8 / 16,
  2 / 16,
  10 / 16,
  12 / 16,
  4 / 16,
  14 / 16,
  6 / 16,
  3 / 16,
  11 / 16,
  1 / 16,
  9 / 16,
  15 / 16,
  7 / 16,
  13 / 16,
  5 / 16,
];

let cachedAtlas: Uint8Array | null = null;

function getDecodedAtlas(): Uint8Array {
  if (cachedAtlas) {
    return cachedAtlas;
  }
  const packed = inflateSync(Buffer.from(ORBIT_ATLAS_ZLIB_BASE64, 'base64'));
  const decoded = new Uint8Array(ORBIT_ATLAS_FRAMES * ORBIT_ATLAS_SIZE * ORBIT_ATLAS_SIZE);
  for (let i = 0; i < packed.length; i++) {
    const byte = packed[i];
    decoded[i * 2] = ((byte >> 4) & 0x0f) * 17;
    decoded[i * 2 + 1] = (byte & 0x0f) * 17;
  }
  cachedAtlas = decoded;
  return decoded;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function bayerAt(gx: number, gy: number): number {
  return BAYER_4X4[((gy & 3) << 2) | (gx & 3)];
}

function sampleAtlasBilinear(atlas: Uint8Array, frameIdx: number, u: number, v: number): number {
  if (u < 0 || u > 1 || v < 0 || v > 1) {
    return 0;
  }
  const maxIdx = ORBIT_ATLAS_SIZE - 1;
  const fx = u * maxIdx;
  const fy = v * maxIdx;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(maxIdx, x0 + 1);
  const y1 = Math.min(maxIdx, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const base = frameIdx * ORBIT_ATLAS_SIZE * ORBIT_ATLAS_SIZE;
  const p00 = atlas[base + y0 * ORBIT_ATLAS_SIZE + x0];
  const p10 = atlas[base + y0 * ORBIT_ATLAS_SIZE + x1];
  const p01 = atlas[base + y1 * ORBIT_ATLAS_SIZE + x0];
  const p11 = atlas[base + y1 * ORBIT_ATLAS_SIZE + x1];
  const top = p00 + (p10 - p00) * tx;
  const bot = p01 + (p11 - p01) * tx;
  return (top + (bot - top) * ty) / 255;
}

function lerpThemeAnsi(bg: Rgb, fg: Rgb, t: number): string {
  const k = clamp(t, 0, 1);
  const r = Math.round(bg[0] + (fg[0] - bg[0]) * k);
  const g = Math.round(bg[1] + (fg[1] - bg[1]) * k);
  const b = Math.round(bg[2] + (fg[2] - bg[2]) * k);
  return `\x1b[0;38;2;${r};${g};${b}m`;
}

function shadeStyle(shading: ShadingMode, luminance: number, isCore: boolean): string {
  switch (shading.kind) {
    case 'truecolor_theme':
      return lerpThemeAnsi(shading.bg, shading.fg, luminance);
    case 'native_dim':
      if (isCore && luminance >= 0.72) {
        return '\x1b[0;1m';
      }
      if (isCore && luminance >= 0.44) {
        return '\x1b[0m';
      }
      return '\x1b[0;2m';
    case 'dither_only':
      return '';
    default: {
      const _exhaustive: never = shading;
      return _exhaustive;
    }
  }
}

function sampleBayerSilkBackdrop(
  nx: number,
  ny: number,
  xFrac: number,
  u: number,
  speed: number,
  nxSpan: number,
  settled: boolean
): number {
  // Ordered 4x4 Bayer silk equatorial taper (zero noise, zero hard top/bottom edges)
  const vertEnv = Math.exp(-ny * ny * 1.65);
  const horizEnv = smoothstep(-0.9, 0.1, nx) * Math.pow(1 - xFrac * 0.92, 1.65);
  const pulseX = 0.2 + u * nxSpan;
  const swell = settled
    ? 0
    : Math.exp(-Math.pow((nx - pulseX) / 0.95, 2)) * Math.sin(u * Math.PI) * (0.3 + speed * 0.18);
  return clamp((0.28 + swell) * vertEnv * horizEnv, 0, 0.62);
}

export function resolveBackdropStyle(env: NodeJS.ProcessEnv = process.env): BannerBackdropStyle {
  const raw = env.EAS_BANNER_STYLE?.trim().toLowerCase();
  if (raw && VALID_BACKDROPS.has(raw)) {
    return raw as BannerBackdropStyle;
  }
  return 'bayer-silk';
}

export interface BannerRenderOptions {
  readonly frameIndex: number;
  readonly cols: number;
  readonly rows?: number;
  readonly settled?: boolean;
  readonly shading?: ShadingMode;
  readonly backdrop?: BannerBackdropStyle;
}

export function renderLogoBannerFrame({
  frameIndex,
  cols,
  rows = BANNER_ROWS,
  settled = false,
  shading = { kind: 'native_dim' },
  backdrop = 'bayer-silk',
}: BannerRenderOptions): string[] {
  const atlas = getDecodedAtlas();
  const width = clamp(cols, MIN_BANNER_COLS, MAX_BANNER_COLS);
  const f = settled
    ? 0
    : ((frameIndex % ORBIT_ATLAS_FRAMES) + ORBIT_ATLAS_FRAMES) % ORBIT_ATLAS_FRAMES;
  const u = settled ? 0 : f / ORBIT_ATLAS_FRAMES;
  const speed = settled ? 0 : (ORBIT_ATLAS_VELOCITIES[f] ?? 0);

  // Terminal cells are ~1:2 (width:height), so 2x4 Braille dots are ~1:1 square
  const sizeRows = rows * 0.96;
  const sizeDotY = sizeRows * 4;
  const sizeDotX = sizeDotY;
  const radiusDotY = sizeDotY * 0.48;
  const radiusDotX = sizeDotX * 0.48;
  const logoCxCol =
    backdrop === 'none' ? Math.ceil(sizeDotX * 0.25) + 0.6 : Math.ceil(sizeDotX * 0.25) + 2.4;
  const cxDot = (logoCxCol + 0.5) * 2;
  const cyDot = rows * 2;
  const maxDotX = Math.max(1, width * 2 - 1);
  const nxSpan = Math.max(4.8, (width * 2 - cxDot) / radiusDotX);

  const isDitherOnly = shading.kind === 'dither_only';
  const isNativeDim = shading.kind === 'native_dim';
  const usesAnsi = !isDitherOnly;

  const lines: string[] = [];

  // Single unified 2x4 sub-pixel ordered-Bayer Braille pass for both Expo Orbit hero & backdrop
  for (let r = 0; r < rows; r++) {
    let line = '';
    let prevStyle = '';
    const baseY = r * 4;

    for (let c = 0; c < width; c++) {
      const baseX = c * 2;
      let mask = 0;
      let sumLum = 0;
      let count = 0;
      let maxHero = 0;
      let hasHeroDot = false;

      for (let b = 0; b < 8; b++) {
        const [ddx, ddy, bit] = BRAILLE_DOT_BITS[b];
        const gx = baseX + ddx;
        const gy = baseY + ddy;
        const bayer = bayerAt(gx, gy);

        const nx = (gx + 0.5 - cxDot) / radiusDotX;
        const ny = (gy + 0.5 - cyDot) / radiusDotY;
        const dist = Math.hypot(nx, ny);

        let dotOn = false;
        let lum = 0;

        if (dist < 1.14) {
          // Exact 1:1 original video Expo Orbit hero
          const su = (gx + 0.5 - cxDot) / sizeDotX + 0.5;
          const sv = (gy + 0.5 - cyDot) / sizeDotY + 0.5;
          const val = sampleAtlasBilinear(atlas, f, su, sv);
          dotOn = isDitherOnly
            ? val > 0.34 || (val > 0.12 && val > bayer * 0.46)
            : val > 0.28 || (val > 0.08 && val > bayer * 0.36);
          if (dotOn) {
            lum = Math.pow(clamp(val, 0, 1), 0.92);
            hasHeroDot = true;
            if (val > maxHero) {
              maxHero = val;
            }
          }
        } else if (backdrop === 'bayer-silk') {
          // Cohesive zero-noise ordered Bayer silk sweep (D6)
          const xFrac = gx / maxDotX;
          const bgVal = sampleBayerSilkBackdrop(nx, ny, xFrac, u, speed, nxSpan, settled);
          const threshold = isDitherOnly
            ? 0.14 + bayer * 0.62
            : isNativeDim
              ? 0.08 + bayer * 0.52
              : 0.04 + bayer * 0.44;
          if (bgVal > threshold) {
            dotOn = true;
            lum = clamp(0.14 + bgVal * 0.82, 0.14, 0.78);
          }
        }

        if (dotOn) {
          mask |= bit;
          sumLum += lum;
          count++;
        }
      }

      if (mask > 0 && count > 0) {
        const boost = maxHero > 0.65 ? 1.12 : 1.0;
        const avgLum = clamp((sumLum / count) * boost, 0.14, 1);
        const style = shadeStyle(shading, avgLum, hasHeroDot);
        if (style !== prevStyle) {
          line += style;
          prevStyle = style;
        }
        line += String.fromCharCode(0x2800 + mask);
      } else {
        if (usesAnsi && prevStyle !== '') {
          line += '\x1b[0m';
          prevStyle = '';
        }
        line += ' ';
      }
    }

    if (usesAnsi && prevStyle !== '') {
      line += '\x1b[0m';
    }
    lines.push(line);
  }

  return lines;
}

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
// Wide enough to fill most terminals. The backdrop fades out before the right edge.
const MAX_BANNER_COLS = 160;
// Truecolor shades are rounded to this many steps, so neighbor cells share one SGR code.
const SHADE_STEPS = 24;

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
  const k = Math.round(clamp(t, 0, 1) * SHADE_STEPS) / SHADE_STEPS;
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

/**
 * Ordered-Bayer dot field behind the logo. It fills every row from the left edge, keeps a clear
 * ring around the logo, and fades to the background toward the right edge so the logo stays the
 * focus. It is brighter near the logo. While the logo moves, a soft swell and a faint shimmer
 * travel left to right with the orbit loop.
 */
function sampleBayerSilkBackdrop({
  xFrac,
  yFrac,
  dist,
  u,
  speed,
  settled,
}: {
  xFrac: number;
  yFrac: number;
  dist: number;
  u: number;
  speed: number;
  settled: boolean;
}): number {
  const clearance = smoothstep(1.18, 1.36, dist);
  const vertical = smoothstep(0, 0.1, yFrac) * smoothstep(0, 0.1, 1 - yFrac);
  const rightFade = 1 - smoothstep(0.5, 0.98, xFrac);
  // Brighter and denser near the logo, dimmer farther away.
  const proximity = Math.exp(-Math.max(0, dist - 1.3) / 2.2);
  const base = 0.17 + 0.13 * proximity;
  const shimmer = settled ? 0 : 0.05 * Math.sin(xFrac * 18 + yFrac * 4 - u * Math.PI * 4);
  const swell = settled
    ? 0
    : Math.exp(-Math.pow((xFrac - (u * 1.3 - 0.15)) / 0.14, 2)) * (0.12 + speed * 0.08);
  return clamp((base + shimmer + swell) * vertical * rightFade * clearance, 0, 0.62);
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
  /**
   * Intro progress from 0 to 1. The logo fills from the bottom up, then the backdrop fills from
   * left to right, each with a dithered edge. 1 draws the full frame.
   */
  readonly reveal?: number;
}

export function renderLogoBannerFrame({
  frameIndex,
  cols,
  rows = BANNER_ROWS,
  settled = false,
  shading = { kind: 'native_dim' },
  backdrop = 'bayer-silk',
  reveal = 1,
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
  // With a backdrop, leave room for it on the left of the logo too.
  const logoCxCol =
    backdrop === 'none' ? Math.ceil(sizeDotX * 0.25) + 0.6 : Math.ceil(sizeDotX * 0.25) + 7;
  const cxDot = (logoCxCol + 0.5) * 2;
  const cyDot = rows * 2;
  const maxDotX = Math.max(1, width * 2 - 1);
  const maxDotY = Math.max(1, rows * 4 - 1);
  const logoReveal = settled ? 1 : smoothstep(0, 0.55, reveal);
  const backdropReveal = settled ? 1 : smoothstep(0.3, 1, reveal);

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
          // Intro: fill from the bottom of the logo up, with a dithered edge.
          const heightFromBottom = 1 - sv;
          const logoVisible = heightFromBottom < logoReveal * 1.25 - 0.25 * bayer;
          dotOn =
            logoVisible &&
            (isDitherOnly
              ? val > 0.34 || (val > 0.12 && val > bayer * 0.46)
              : val > 0.28 || (val > 0.08 && val > bayer * 0.36));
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
          // Intro: fill from left to right, with a dithered edge.
          const backdropVisible = xFrac < backdropReveal * 1.3 - 0.3 * bayer;
          const bgVal = backdropVisible
            ? sampleBayerSilkBackdrop({ xFrac, yFrac: gy / maxDotY, dist, u, speed, settled })
            : 0;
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

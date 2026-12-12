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

/** A fixed value from 0 to 1 per dot, not related to the Bayer matrix. */
function scatterAt(gx: number, gy: number): number {
  const h = Math.imul(gx ^ Math.imul(gy, 0x27d4eb2d), 0x165667b1) >>> 0;
  return (((h ^ (h >>> 15)) >>> 0) % 1024) / 1024;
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

// Spin progress through one loop, from 0 to 1. It follows the logo's own spin speed, so anything
// timed by it speeds up and slows down with the logo.
const SPIN_PROGRESS: readonly number[] = (() => {
  const total = ORBIT_ATLAS_VELOCITIES.reduce((sum, v) => sum + v, 0) || 1;
  let sum = 0;
  return ORBIT_ATLAS_VELOCITIES.map(v => (sum += v) / total);
})();

// In the rest pose, the Expo mark is inside this radius and the orbit lines are outside it.
const MARK_RADIUS = 0.5;

// Fast at the start, then a soft finish.
function easeOutCubic(t: number): number {
  const k = 1 - clamp(t, 0, 1);
  return 1 - k * k * k;
}

/**
 * The backdrop is a dim dot field with faint diagonal bands. The bands move only as far as the
 * logo has spun, and the field gets brighter with the spin speed, in the same frame, so the field
 * moves exactly with the logo and stops when it stops. A clear ring keeps the logo apart from
 * the field, and the field fades to the background toward the right edge so the logo stays the
 * focus.
 */
function sampleFlowBackdrop({
  xFrac,
  yFrac,
  dist,
  spin,
  velocity,
}: {
  xFrac: number;
  yFrac: number;
  dist: number;
  spin: number;
  velocity: number;
}): number {
  const clearance = smoothstep(1.18, 1.36, dist);
  const vertical = smoothstep(0, 0.1, yFrac) * smoothstep(0, 0.1, 1 - yFrac);
  const rightFade = 1 - smoothstep(0.5, 0.98, xFrac);
  // Two band periods per loop, so the pattern lines up again when the loop repeats.
  const bands = 0.5 + 0.5 * Math.cos(2 * Math.PI * (xFrac * 6 - yFrac * 1.2 - spin * 2));
  const field = 0.12 + (0.06 + 0.12 * velocity) * bands + 0.05 * velocity;
  return clamp(field * vertical * rightFade * clearance, 0, 0.62);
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
   * Intro progress from 0 to 1, drawn in the rest pose. The Expo mark grows out from its center
   * while the orbit lines are drawn out from the top vertex like a cage, and both finish
   * together. The backdrop fades in softly, a little earlier near the logo. 1 draws the full
   * frame.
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
  const spin = settled ? 1 : (SPIN_PROGRESS[f] ?? 1);
  const velocity = settled ? 0 : (ORBIT_ATLAS_VELOCITIES[f] ?? 0);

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
  const maxDist = Math.max(1, (maxDotX - cxDot) / radiusDotX);
  const intro = settled ? 1 : clamp(reveal, 0, 1);
  // The mark and the orbit lines share one timeline, so they are drawn together.
  const logoDraw = easeOutCubic(clamp(intro / 0.92, 0, 1));
  const markReveal = logoDraw;
  const orbitFront = logoDraw * 1.12;
  // The backdrop starts while the logo is drawn and is ready when the spin starts.
  const backdropFade = smoothstep(0.23, 0.92, intro);

  const isDitherOnly = shading.kind === 'dither_only';
  const isNativeDim = shading.kind === 'native_dim';
  const isTruecolor = shading.kind === 'truecolor_theme';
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
          let logoVisible = true;
          let glow = 0;
          let fade = 1;
          if (intro < 1) {
            const dx = su - 0.5;
            const dy = sv - 0.5;
            const markDist = Math.hypot(dx, dy) / 0.5 / MARK_RADIUS;
            if (markDist < 1) {
              // The Expo mark grows out from its center and brightens.
              logoVisible = markDist < markReveal * 1.05;
              fade = 0.35 + 0.65 * markReveal;
            } else {
              // The orbit lines are drawn out from the top vertex, like wrapping a cage: the
              // lines in front come down, and the lines on the sides spread out. The edge glows.
              const poleDist = Math.hypot(dx, sv - 0.02);
              logoVisible = poleDist < orbitFront;
              glow = orbitFront < 1.12 ? smoothstep(orbitFront - 0.2, orbitFront, poleDist) : 0;
            }
          }
          dotOn =
            logoVisible &&
            (isDitherOnly
              ? val > 0.34 || (val > 0.12 && val > bayer * 0.46)
              : val > 0.28 || (val > 0.08 && val > bayer * 0.36));
          if (dotOn) {
            const base = Math.pow(clamp(val, 0, 1), 0.92) * fade;
            lum = base + (1 - base) * glow;
            hasHeroDot = true;
            if (val > maxHero) {
              maxHero = val;
            }
          }
        } else if (backdrop === 'bayer-silk') {
          const xFrac = gx / maxDotX;
          // Intro: the field fades in, a little earlier near the logo, with a wide soft gradient
          // instead of a moving edge. With truecolor, the dots brighten from the background color.
          // Without it, the dots are added one by one in a fixed scattered order.
          const fadeIn =
            intro < 1 ? clamp(backdropFade * 1.6 - ((dist - 1.2) / maxDist) * 0.6, 0, 1) : 1;
          const fadeGate = fadeIn > 0 && (isTruecolor || fadeIn > scatterAt(gx, gy));
          const bgVal = fadeGate
            ? sampleFlowBackdrop({ xFrac, yFrac: gy / maxDotY, dist, spin, velocity })
            : 0;
          const threshold = isDitherOnly
            ? 0.14 + bayer * 0.62
            : isNativeDim
              ? 0.08 + bayer * 0.52
              : 0.04 + bayer * 0.44;
          if (bgVal > threshold) {
            dotOn = true;
            lum = clamp(0.14 + bgVal * 0.82, 0.14, 0.78) * (isTruecolor ? fadeIn : 1);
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
        // Backdrop cells can go down to the background color, so they can fade in from nothing.
        const avgLum = clamp((sumLum / count) * boost, hasHeroDot ? 0.14 : 0, 1);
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

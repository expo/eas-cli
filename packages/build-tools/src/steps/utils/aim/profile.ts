import { type BuildStepEnv } from '@expo/steps';
import { XMLParser } from 'fast-xml-parser';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';

const execFileAsync = promisify(execFile);
const densityBuckets: Record<string, number> = {
  ldpi: 120,
  mdpi: 160,
  tvdpi: 213,
  hdpi: 240,
  xhdpi: 320,
  xxhdpi: 480,
  xxxhdpi: 640,
};
const pixels = z.coerce.number().int().positive();
const dpi = z.coerce.number().positive().finite();
const screenSchema = z.object({
  dimensions: z.object({ 'x-dimension': pixels, 'y-dimension': pixels }),
  'pixel-density': z.string(),
  xdpi: dpi,
  ydpi: dpi,
});

export type AimDisplayOverride = { width: number; height: number; density: number };
type AimDisplayProfile = AimDisplayOverride & { xdpi: number; ydpi: number };

export function findAimDisplayProfile(
  xml: string,
  identifier: string,
  override?: AimDisplayOverride
): AimDisplayProfile | undefined {
  const parser = new XMLParser({
    removeNSPrefix: true,
    parseTagValue: false,
    isArray: (_name, jPath) => jPath === 'devices.device',
  });
  const catalog = z
    .object({
      devices: z.object({
        device: z
          .array(
            z.object({
              id: z.string().optional(),
              name: z.string(),
              hardware: z.unknown(),
            })
          )
          .optional(),
      }),
    })
    .parse(parser.parse(xml));
  const device = catalog.devices.device?.find(item => (item.id ?? item.name) === identifier);
  if (!device) {
    return undefined;
  }
  const { screen } = z.object({ screen: screenSchema }).parse(device.hardware);
  const bucket = screen['pixel-density'];
  const density = pixels.parse(densityBuckets[bucket] ?? /^(\d+)dpi$/.exec(bucket)?.[1]);
  const {
    width,
    height,
    density: logicalDpi,
  } = override ?? {
    width: screen.dimensions['x-dimension'],
    height: screen.dimensions['y-dimension'],
    density,
  };
  return { width, height, density: logicalDpi, xdpi: screen.xdpi, ydpi: screen.ydpi };
}

export async function readAimDisplayProfileAsync(
  identifier: string,
  env: BuildStepEnv,
  override?: AimDisplayOverride
): Promise<AimDisplayProfile> {
  const userCatalog = path.join(
    env.ANDROID_USER_HOME ?? path.join(os.homedir(), '.android'),
    'devices.xml'
  );
  const xml = await fs.readFile(userCatalog, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') {
      throw err;
    }
    return undefined;
  });
  const userProfile = xml && findAimDisplayProfile(xml, identifier, override);
  if (userProfile) {
    return userProfile;
  }
  const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  if (!sdk) {
    throw new Error(
      'The AIM worker image requires ANDROID_HOME and Android SDK command-line tools.'
    );
  }
  const jar = path.join(sdk, 'cmdline-tools/latest/lib/sdklib/tools.sdklib.jar');
  const { stdout: entries } = await execFileAsync('/usr/bin/unzip', ['-Z1', jar]);
  for (const entry of entries
    .split('\n')
    .filter(name => /^com\/android\/sdklib\/devices\/[^/]+\.xml$/.test(name))) {
    const { stdout } = await execFileAsync('/usr/bin/unzip', ['-p', jar, entry], {
      maxBuffer: 8 * 1024 * 1024,
    });
    const profile = findAimDisplayProfile(stdout, identifier, override);
    if (profile) {
      return profile;
    }
  }
  throw new Error(
    `The worker's Android SDK has no display profile for "${identifier}". Choose an installed Android device profile.`
  );
}

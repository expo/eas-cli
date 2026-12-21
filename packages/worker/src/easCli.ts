import { readEasCliFallbacksAsync } from '@expo/steps';
import path from 'path';

import config from './config';
import sentry from './sentry';

export function getEasCliDir(): string {
  return path.join(config.workingdir, 'eas-cli');
}

export async function reportEasCliFallbacksAsync({ buildId }: { buildId: string }): Promise<void> {
  const fallbacks = await readEasCliFallbacksAsync({ easCliDir: getEasCliDir() });
  if (!fallbacks) {
    return;
  }
  sentry.capture('eas-cli resolution fell back', {
    level: 'warning',
    extras: { buildId, ...fallbacks },
  });
}

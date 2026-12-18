import { Android, Env, Workflow } from '@expo/eas-build-job';
import { z } from 'zod';

import { archiveSchema } from './cacheSeedArchive';
import { restoreCacheSeedAsync } from './cacheSeedRestore';
import { collectCacheSeedInputsAsync } from './cacheSeedInputs';
import { BuildContext } from '../context';
import { Datadog } from '../datadog';
import { turtleFetch } from '../utils/turtleFetch';

const decision = z.union([
  z.object({ target: z.null(), reason: z.string().max(200) }),
  z.object({
    target: z.string().max(160),
    matched: z.array(z.string()),
    bytes: z.int().positive(),
    archives: z.array(archiveSchema).min(4).max(6).optional(),
  }),
]);

// Run after post-install hooks and before Gradle, when the installed packages and
// generated native project are final. Never send raw errors, paths or URLs to logs.
export async function prepareCacheSeedAsync(
  ctx: BuildContext<Android.Job>,
  task: string
): Promise<{ args: string; env: Env } | undefined> {
  const { job, env } = ctx;
  const mode = env.EAS_USE_PUBLIC_CACHE;
  if (
    (mode !== 'shadow' && mode !== '1') ||
    ctx.isLocal ||
    job.cache?.disabled ||
    job.cache?.clear ||
    env.EAS_RESTORE_CACHE === '0'
  ) {
    return;
  }

  const started = Date.now();
  const tags: Record<string, string> = { event: 'android_cache_seed', mode };
  const report = (outcome: string, reason?: string): void => {
    Datadog.log('Android cache seed ' + outcome, {
      ...tags,
      outcome,
      elapsed_ms: String(Date.now() - started),
      ...(reason ? { reason } : {}),
    });
    ctx.logger.info(
      'Android cache seed (' + mode + '): ' + outcome + (reason ? ' (' + reason + ')' : '')
    );
  };

  const image = job.builderEnvironment?.image;
  const token = job.secrets?.robotAccessToken;
  if (
    job.type !== Workflow.MANAGED ||
    !/^(?::app:)?(?:assembleDebug|assembleRelease|bundleRelease)$/.test(task)
  ) {
    report('skipped', 'unsupported_project_or_task');
    return;
  }
  if (!image || !token || !ctx.expoApiV2BaseUrl || !env.HOME) {
    report('skipped', 'missing_worker_inputs');
    return;
  }

  let step = 'probe';
  try {
    const inputs = await collectCacheSeedInputsAsync(
      ctx.getReactNativeProjectDirectory(),
      env,
      image,
      task
    );
    if (!inputs) {
      report('skipped', 'unsupported_toolchain');
      return;
    }
    tags.variant = task.endsWith('Debug') ? 'debug' : 'release';
    tags.layout = inputs.layout;
    step = 'select';
    const response = await turtleFetch(
      new URL('public-turtle-caches/android-seeds/v1/select', ctx.expoApiV2BaseUrl).toString(),
      'POST',
      {
        headers: { Authorization: 'Bearer ' + token },
        json: inputs,
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      }
    );
    const result = decision.parse((await response.json()).data);
    if (result.target === null) {
      report('miss', result.reason);
      return;
    }
    tags.target = result.target;
    tags.bytes = String(result.bytes);
    tags.matched_packages = String(result.matched.length);
    if (mode === 'shadow') {
      report('match');
      return;
    }
    step = 'restore';
    if (
      !result.archives ||
      result.archives.reduce((total, item) => total + item.size, 0) !== result.bytes
    ) {
      report('error', 'invalid_plan');
      return;
    }
    const restored = await restoreCacheSeedAsync(
      result.archives,
      env,
      inputs.toolchain.gradle,
      tags.variant === 'release',
      ctx.expoApiV2BaseUrl,
      token
    );
    if (!restored) {
      report('skipped', 'existing_cache_or_configuration');
      return;
    }
    report('restored');
    return restored;
  } catch {
    report('error', step);
  }
}

import { Workflow } from '@expo/eas-build-job';
import chalk from 'chalk';
import getenv from 'getenv';
import resolveFrom from 'resolve-from';

import { resolveWorkflowPerPlatformAsync } from './workflow';
import { isExpoDevClientInstalled } from '../build/utils/devClient';
import Log, { learnMore } from '../log';
import type { ProfileData } from '../utils/profiles';
import type { Client } from '../vcs/vcs';

const suppressionEnvVarName = 'EAS_BUILD_NO_EXPO_GO_WARNING';

export async function discourageExpoGoForProdAsync(
  buildProfiles: ProfileData<'build'>[] | undefined,
  projectDir: string,
  vcsClient: Client
): Promise<void> {
  try {
    const isExpoGoProdBuild = await detectExpoGoProdBuildAsync(
      buildProfiles,
      projectDir,
      vcsClient
    );
    if (!isExpoGoProdBuild) {
      return;
    }
    Log.newLine();
    Log.warn(
      `⚠️ Detected that your app uses Expo Go for development, this is not recommended when building production apps.`
    );
    Log.warn(
      learnMore('https://expo.fyi/why-not-build-expo-go-for-production', {
        dim: false,
      })
    );
    Log.warn(
      chalk.dim(`To suppress this warning, set ${chalk.bold(`${suppressionEnvVarName}=true`)}.`)
    );
    Log.newLine();
  } catch (err) {
    Log.isDebug && Log.warn('Error detecting whether Expo Go is used:', err);
  }
}

export async function detectExpoGoProdBuildAsync(
  buildProfiles: ProfileData<'build'>[] | undefined,
  projectDir: string,
  vcsClient: Client
): Promise<boolean> {
  const shouldSuppressWarning = getenv.boolish(suppressionEnvVarName, false);

  const isProductionBuild = buildProfiles?.map(it => it.profileName).includes('production');
  if (shouldSuppressWarning || !isProductionBuild) {
    return false;
  }

  // Expo Go runs only apps built on the expo package
  if (!isExpoInstalled(projectDir)) {
    return false;
  }

  const hasExpoDevClient = isExpoDevClientInstalled(projectDir);
  if (hasExpoDevClient) {
    return false;
  }

  return await checkIfManagedWorkflowAsync(projectDir, vcsClient);
}

function isExpoInstalled(projectDir: string): boolean {
  try {
    resolveFrom(projectDir, 'expo/package.json');
    return true;
  } catch (err: any) {
    Log.debug(err);
    return false;
  }
}

async function checkIfManagedWorkflowAsync(
  projectDir: string,
  vcsClient: Client
): Promise<boolean> {
  const workflows = await resolveWorkflowPerPlatformAsync(projectDir, vcsClient);

  return workflows.android === Workflow.MANAGED && workflows.ios === Workflow.MANAGED;
}

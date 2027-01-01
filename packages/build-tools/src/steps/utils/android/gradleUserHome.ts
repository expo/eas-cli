import { BuildStepEnv } from '@expo/steps';
import os from 'node:os';
import path from 'node:path';

export function resolveGradleUserHome(androidDirectory: string, env: BuildStepEnv): string {
  // Gradle reads a relative GRADLE_USER_HOME from the directory that it runs in.
  return path.resolve(androidDirectory, env.GRADLE_USER_HOME ?? path.join(os.homedir(), '.gradle'));
}

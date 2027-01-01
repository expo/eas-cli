import { UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import fs from 'node:fs';
import path from 'node:path';

import {
  ProjectLocation,
  describeHowToSetProjectDirectory,
  pathFromRepositoryRoot,
} from '../projectDirectory';

const FLUTTER_ADVICE =
  'In a Flutter project, run "flutter build" before the Gradle build, because it creates the script.';

export async function ensureGradleWrapperAsync(
  location: ProjectLocation,
  { flutterAdvice = FLUTTER_ADVICE, logger }: { flutterAdvice?: string; logger: bunyan }
): Promise<void> {
  const { projectDirectory, repositoryDirectory } = location;
  const gradlewPath = path.join(projectDirectory, 'gradlew');
  if (!fs.existsSync(gradlewPath)) {
    throw new UserError(
      'GRADLE_WRAPPER_NOT_FOUND',
      `Found no Gradle wrapper script ("gradlew") in "${pathFromRepositoryRoot(repositoryDirectory, projectDirectory)}" (a path from the repository root). EAS builds the project with its Gradle wrapper. Check that "gradlew" is committed. ${describeHowToSetProjectDirectory(location)} ${flutterAdvice}`
    );
  }
  const gradlew = await fs.promises.readFile(gradlewPath, 'utf8');
  if (gradlew.includes('\r')) {
    logger.info('Replacing CRLF line endings with LF in gradlew script');
    await fs.promises.writeFile(gradlewPath, gradlew.replace(/\r\n/g, '\n'));
  }
}

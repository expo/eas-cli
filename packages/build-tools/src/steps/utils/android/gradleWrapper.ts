import { UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import fs from 'node:fs';
import path from 'node:path';

import {
  ProjectLocation,
  describeHowToSetProjectDirectory,
  pathFromRepositoryRoot,
} from '../projectDirectory';

export async function ensureGradleWrapperAsync(
  { projectDirectory, baseDirectory, repositoryDirectory }: ProjectLocation,
  logger: bunyan
): Promise<void> {
  const gradlewPath = path.join(projectDirectory, 'gradlew');
  if (!fs.existsSync(gradlewPath)) {
    throw new UserError(
      'GRADLE_WRAPPER_NOT_FOUND',
      `Found no Gradle wrapper script ("gradlew") in "${pathFromRepositoryRoot(repositoryDirectory, projectDirectory)}" (a path from the repository root). EAS builds the project with its Gradle wrapper. Check that "gradlew" is committed. ${describeHowToSetProjectDirectory(
        { baseDirectory, repositoryDirectory }
      )}`
    );
  }
  const gradlew = await fs.promises.readFile(gradlewPath, 'utf8');
  if (gradlew.includes('\r')) {
    logger.info('Replacing CRLF line endings with LF in gradlew script');
    await fs.promises.writeFile(gradlewPath, gradlew.replace(/\r\n/g, '\n'));
  }
}

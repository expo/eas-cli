import { UserError } from '@expo/eas-build-job';
import { BuildStepContext } from '@expo/steps';
import fs from 'node:fs';
import path from 'node:path';

import { describeHowToSetProjectDirectory, pathFromRepositoryRoot } from '../projectDirectory';

export async function ensureGradleWrapperAsync(stepsCtx: BuildStepContext): Promise<void> {
  const repositoryDirectory = stepsCtx.global.projectTargetDirectory;
  const gradlewPath = path.join(stepsCtx.workingDirectory, 'gradlew');
  if (!fs.existsSync(gradlewPath)) {
    throw new UserError(
      'GRADLE_WRAPPER_NOT_FOUND',
      `Found no Gradle wrapper script ("gradlew") in "${pathFromRepositoryRoot(repositoryDirectory, stepsCtx.workingDirectory)}" (a path from the repository root). EAS builds the project with its Gradle wrapper. Check that "gradlew" is committed. ${describeHowToSetProjectDirectory(
        { baseDirectory: stepsCtx.global.defaultWorkingDirectory, repositoryDirectory }
      )}`
    );
  }
  const gradlew = await fs.promises.readFile(gradlewPath, 'utf8');
  if (gradlew.includes('\r')) {
    stepsCtx.logger.info('Replacing CRLF line endings with LF in gradlew script');
    await fs.promises.writeFile(gradlewPath, gradlew.replace(/\r\n/g, '\n'));
  }
}

import {
  BuildFunction,
  BuildStepInput,
  BuildStepInputValueTypeName,
  BuildStepOutput,
} from '@expo/steps';
import { templateString } from '@expo/template-file';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { GradleSetBuildNumberInitScriptTemplate } from '../../../templates/GradleSetBuildNumberInitScript';
import { GradleVariantsZ } from '../../utils/android/gradleVariants';

export function createSetGradleBuildNumberBuildFunction(): BuildFunction {
  return new BuildFunction({
    namespace: 'eas',
    id: 'set_gradle_build_number',
    name: 'Set the build number',
    __metricsId: 'eas/set_gradle_build_number',
    inputProviders: [
      BuildStepInput.createProvider({
        id: 'variants',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.JSON,
      }),
      BuildStepInput.createProvider({
        id: 'build_number',
        required: true,
        allowedValueTypeName: BuildStepInputValueTypeName.NUMBER,
      }),
    ],
    outputProviders: [BuildStepOutput.createProvider({ id: 'init_script_path', required: true })],
    fn: async ({ logger }, { inputs, outputs }) => {
      const buildNumber = inputs.build_number.value as number;
      const variants = GradleVariantsZ.parse(inputs.variants.value);

      const initScriptPath = path.join(
        await fs.promises.mkdtemp(path.join(os.tmpdir(), 'gradle-build-number-')),
        'set-build-number.init.gradle'
      );
      await fs.promises.writeFile(
        initScriptPath,
        templateString({
          input: GradleSetBuildNumberInitScriptTemplate,
          vars: {
            VARIANTS_JSON_BASE64: Buffer.from(JSON.stringify(variants)).toString('base64'),
            BUILD_NUMBER: String(buildNumber),
          },
          mustache: false,
        })
      );
      logger.info(
        `The build sets the version code to ${buildNumber} for ${variants
          .map(({ projectPath, variant }) => `the variant "${variant}" of "${projectPath}"`)
          .join(', ')}.`
      );
      outputs.init_script_path.set(initScriptPath);
    },
  });
}

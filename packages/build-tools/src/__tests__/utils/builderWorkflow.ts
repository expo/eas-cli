import { BuildJob } from '@expo/eas-build-job';
import { BuildStepGlobalContext, BuildWorkflow } from '@expo/steps';
import { vol } from 'memfs';

import { createTestBuildContext } from './context';
import { createBuilderWorkflowAsync } from '../../builders/builderWorkflow';
import { prepareProjectSourcesAsync } from '../../common/projectSources';
import { CustomBuildContext } from '../../customBuildContext';

export async function createWorkflowAsync(job: BuildJob): Promise<BuildWorkflow> {
  const customBuildCtx = new CustomBuildContext(createTestBuildContext(job));
  return await createBuilderWorkflowAsync(
    new BuildStepGlobalContext(customBuildCtx, false),
    customBuildCtx,
    job.hooks
  );
}

export function mockEmptyProjectSources(): void {
  jest.mocked(prepareProjectSourcesAsync).mockImplementation(async () => {
    vol.mkdirSync('/workingdir/env', { recursive: true });
    vol.fromJSON({ 'README.md': '' }, '/workingdir/temporary-custom-build');
    return { handled: true };
  });
}

import downloadFile from '@expo/downloader';
import { ArchiveSourceType, Env, Job, SystemError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { asyncResult } from '@expo/results';
import spawn from '@expo/turtle-spawn';
import fs from 'fs/promises';
import { graphql } from 'gql.tada';
import nullthrows from 'nullthrows';
import path from 'path';
import { z } from 'zod';

import { shallowCloneRepositoryAsync } from './git';
import { type ProjectArchiveSource, ProjectArchiveSourceSchema } from './projectArchiveSource';
import { BuildContext } from '../context';
import { getSandboxWorkerApi } from '../steps/utils/sandboxWorkerApi';
import { uploadContentWithSignedUrl } from '../storage/uploadWithSignedUrl';
import { turtleFetch } from '../utils/turtleFetch';

export async function prepareProjectSourcesAsync<TJob extends Job>(
  ctx: BuildContext<TJob>,
  destinationDirectory: string
): // Return type required to make switch exhaustive.
Promise<{ handled: boolean }> {
  if (ctx.job.projectArchive.type === ArchiveSourceType.NONE) {
    return { handled: true };
  }

  if (ctx.isLocal) {
    if (ctx.job.projectArchive.type !== ArchiveSourceType.PATH) {
      throw new SystemError(
        `Expected a PATH project source for a local build, received ${ctx.job.projectArchive.type}.`,
        { trackingCode: 'INVALID_LOCAL_PROJECT_SOURCE' }
      );
    }
    await prepareProjectSourcesLocallyAsync(ctx, ctx.job.projectArchive.path, destinationDirectory);
    return { handled: true };
  }

  const projectArchiveResult = await asyncResult(fetchProjectArchiveSourceAsync(ctx));
  if (!projectArchiveResult.ok) {
    throw new SystemError('Failed to fetch project sources. Re-run the job.', {
      cause: projectArchiveResult.reason,
    });
  }
  const projectArchive = projectArchiveResult.value;

  switch (projectArchive.type) {
    case ArchiveSourceType.NONE: {
      // May be used in no-sources jobs like submission jobs.
      return { handled: true };
    }

    case ArchiveSourceType.URL: {
      await downloadAndUnpackProjectFromTarGzAsync(ctx, projectArchive.url, destinationDirectory);

      await listProjectFilesThenUploadMetadataInBackgroundAsync(ctx, {
        projectDirectory: destinationDirectory,
      });

      return { handled: true };
    }

    case ArchiveSourceType.GIT: {
      await shallowCloneRepositoryAsync({
        logger: ctx.logger,
        archiveSource: projectArchive,
        destinationDirectory,
      });

      await listProjectFilesThenUploadMetadataInBackgroundAsync(ctx, {
        projectDirectory: destinationDirectory,
      });

      return { handled: true };
    }
  }
}

export async function downloadAndUnpackProjectFromTarGzAsync<TJob extends Job>(
  ctx: BuildContext<TJob>,
  projectArchiveUrl: string,
  destinationDirectory: string
): Promise<void> {
  const projectTarball = path.join(ctx.workingdir, 'project.tar.gz');
  try {
    await downloadFile(projectArchiveUrl, projectTarball, { retry: 3 });
  } catch (err: any) {
    ctx.reportError?.('Failed to download project archive', err, {
      extras: { buildId: ctx.env.EAS_BUILD_ID },
    });
    throw err;
  }

  await unpackTarGzAsync({
    destination: destinationDirectory,
    source: projectTarball,
    logger: ctx.logger,
  });
}

async function prepareProjectSourcesLocallyAsync<TJob extends Job>(
  ctx: BuildContext<TJob>,
  projectArchivePath: string,
  destinationDirectory: string
): Promise<void> {
  const projectTarball = path.join(ctx.workingdir, 'project.tar.gz');
  await fs.copyFile(projectArchivePath, projectTarball);

  await unpackTarGzAsync({
    destination: destinationDirectory,
    source: projectTarball,
    logger: ctx.logger,
  });
}

export async function unpackTarGzAsync({
  logger,
  source,
  destination,
}: {
  logger: bunyan;
  source: string;
  destination: string;
}): Promise<void> {
  await spawn('tar', ['-C', destination, '--strip-components', '1', '-zxf', source], {
    logger,
  });
  logger.info('Normalizing project source permissions');
  await spawn('chmod', ['-R', 'u+rwX', destination], { logger });
}

async function listProjectFilesThenUploadMetadataInBackgroundAsync(
  ctx: BuildContext<Job>,
  { projectDirectory }: { projectDirectory: string }
): Promise<void> {
  if (!ctx.job.platform) {
    // Not a build job, skip.
    return;
  } else if (
    ctx.job.projectArchive.type === ArchiveSourceType.GCS &&
    ctx.job.projectArchive.metadataLocation
  ) {
    // Build already has project metadata, skip.
    return;
  }

  const filesResult = await asyncResult(listProjectFilesAsync(projectDirectory));
  if (!filesResult.ok) {
    ctx.logger.warn(`Failed to list project files for project metadata: ${filesResult.reason}`);
    return;
  }

  void uploadProjectMetadataAsync(ctx, { sortedFiles: filesResult.value }).catch(err => {
    ctx.logger.warn(`Failed to upload project metadata: ${err}`);
  });
}

async function listProjectFilesAsync(projectDirectory: string): Promise<string[]> {
  const files: string[] = [];

  const directoriesToScan: { dir: string; relativePath: string }[] = [
    { dir: projectDirectory, relativePath: '' },
  ];

  while (directoriesToScan.length > 0) {
    const { dir, relativePath } = directoriesToScan.shift()!;

    if (relativePath === '.git') {
      // Do not include whole `.git` directory in the archive, just that it exists.
      files.push('.git/...');
      continue;
    }

    const entries = await fs.readdir(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relativeFilePath = path.join(relativePath, entry.name);

      if (entry.isDirectory()) {
        directoriesToScan.push({ dir: fullPath, relativePath: relativeFilePath });
      } else {
        files.push(relativeFilePath);
      }
    }
  }
  return files
    .map(
      // Prepend entries with "project/"
      f => path.join('project', f)
    )
    .sort(); // Sort for consistent ordering
}

async function uploadProjectMetadataAsync(
  ctx: BuildContext<Job>,
  { sortedFiles }: { sortedFiles: string[] }
): Promise<void> {
  const result = await ctx.graphqlClient
    .mutation(
      graphql(`
        mutation {
          uploadSession {
            createUploadSession(type: EAS_BUILD_GCS_PROJECT_METADATA)
          }
        }
      `),
      {}
    )
    .toPromise();

  if (result.error) {
    throw result.error;
  }

  const uploadSession = result.data!.uploadSession.createUploadSession as {
    url: string;
    bucketKey: string;
    headers: Record<string, string>;
  };

  await uploadContentWithSignedUrl({
    signedUrl: uploadSession,
    content: JSON.stringify({ archiveContent: sortedFiles }),
  });

  const updateMetadataResult = await ctx.graphqlClient
    .mutation(
      graphql(`
        mutation UpdateTurtleBuildMetadataMutation(
          $buildId: ID!
          $projectMetadataFile: ProjectMetadataFileInput!
        ) {
          build {
            updateBuildMetadata(
              buildId: $buildId
              metadata: { projectMetadataFile: $projectMetadataFile }
            ) {
              id
            }
          }
        }
      `),
      {
        buildId: nullthrows(ctx.env.EAS_BUILD_ID, 'EAS_BUILD_ID is not set'),
        projectMetadataFile: {
          type: 'GCS',
          bucketKey: uploadSession.bucketKey,
        },
      }
    )
    .toPromise();

  if (updateMetadataResult.error) {
    throw updateMetadataResult.error;
  }
}

export async function fetchProjectArchiveSourceAsync(ctx: {
  job: Job;
  env: Env;
  logger: bunyan;
  expoApiV2BaseUrl?: string;
}): Promise<ProjectArchiveSource> {
  const sandboxWorkerApi = getSandboxWorkerApi(ctx);
  if (sandboxWorkerApi) {
    return await sandboxWorkerApi.getProjectArchiveSourceAsync({
      timeoutMs: 20000,
      retries: 3,
      logger: ctx.logger,
    });
  }

  const taskId = nullthrows(ctx.env.EAS_BUILD_ID, 'EAS_BUILD_ID is not set');
  const expoApiServerURL = nullthrows(ctx.env.__API_SERVER_URL, '__API_SERVER_URL is not set');
  const robotAccessToken = nullthrows(
    ctx.job.secrets?.robotAccessToken,
    'robot access token is not set'
  );

  const response = await turtleFetch(
    new URL(
      ctx.job.platform
        ? `/v2/turtle-builds/${taskId}/download-project-archive`
        : `/v2/turtle-job-runs/${taskId}/download-project-archive`,
      expoApiServerURL
    ).toString(),
    'POST',
    {
      headers: {
        Authorization: `Bearer ${robotAccessToken}`,
      },
      timeout: 20000,
      retries: 3,
      logger: ctx.logger,
    }
  );

  if (!response.ok) {
    const textResult = await asyncResult(response.text());
    throw new Error(`Unexpected response from server (${response.status}): ${textResult.value}`);
  }

  const jsonResult = await asyncResult(response.json());
  if (!jsonResult.ok) {
    throw new Error(
      `Expected JSON response from server (${response.status}): ${jsonResult.reason}`
    );
  }

  const dataResult = z.object({ data: ProjectArchiveSourceSchema }).safeParse(jsonResult.value);
  if (!dataResult.success) {
    throw new Error(
      `Unexpected data from server (${response.status}): ${z.prettifyError(dataResult.error)}`
    );
  }

  return dataResult.data.data;
}

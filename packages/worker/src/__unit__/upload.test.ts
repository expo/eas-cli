import { BuildContext, uploadWithSignedUrl } from '@expo/build-tools';
import { EnvironmentSecretType, Job, errors } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { randomBytes, randomUUID } from 'crypto';
import { vol } from 'memfs';
import { Response } from 'node-fetch';

import { Event } from '../external/analytics';
import { createBuildLoggerWithSecretsFilter } from '../logger';
import {
  uploadApplicationArchiveAsync,
  uploadBuildArtifactsAsync,
  uploadDebugSymbolsAsync,
  uploadSourceMapAsync,
  uploadWithAnalyticsAsync,
  uploadWorkflowArtifactAsync,
} from '../upload';
import { TurtleFetchError, turtleFetch } from '../utils/turtleFetch';

const mockLogger = {
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
  child: jest.fn().mockReturnThis(),
} as unknown as bunyan;

jest.mock('fs');
jest.mock('fs/promises');
jest.mock('../utils/turtleFetch', () => ({
  ...jest.requireActual('../utils/turtleFetch'),
  turtleFetch: jest.fn(),
}));
const turtleFetchMock = jest.mocked(turtleFetch);
jest.mock('../config', () => ({
  loggers: {
    base: {
      name: 'test',
    },
    gcs: {},
    http: {},
  },
  sentry: {},
  rudderstack: {},
  wwwApiV2BaseUrl: 'https://api.expo.test/v2/',
}));

describe(uploadWithAnalyticsAsync, () => {
  it('masks secrets in the failure reason that analytics gets', async () => {
    const { cleanUp } = await createBuildLoggerWithSecretsFilter({
      environmentSecrets: [
        { name: 'TOKEN', value: 'hunter2-secret', type: EnvironmentSecretType.STRING },
      ],
    });
    const analytics = { logEvent: jest.fn() };
    const error = new Error('hunter2-secret.ipa not found');

    await expect(
      uploadWithAnalyticsAsync(async () => {
        throw error;
      }, analytics as any)
    ).rejects.toBe(error);
    await cleanUp();

    expect(analytics.logEvent).toHaveBeenCalledWith(Event.ARTIFACT_UPLOAD_FAIL, {
      reason: '**************.ipa not found',
    });
  });
});

describe(uploadApplicationArchiveAsync.name, () => {
  it('should throw if configuration is missing', async () => {
    // @ts-expect-error
    const ctx: BuildContext<Job> = {
      env: {},
      job: {
        secrets: {},
      } as Job,
      logger: mockLogger,
    };
    vol.fromJSON({
      './artifact.ipa': JSON.stringify(randomBytes(20)),
    });

    await expect(
      uploadApplicationArchiveAsync(ctx, {
        artifactPaths: ['./artifact.ipa'],
        buildId: 'buildId',
        logger: ctx.logger,
      })
    ).rejects.toMatchObject({
      errorCode: errors.ErrorCode.SERVER_ERROR,
      trackingCode: 'EAS_BUILD_UPLOAD_APPLICATION_ARCHIVE_FAILED',
      message: 'Failed to upload application archive.',
      cause: expect.objectContaining({
        message: expect.stringContaining('env variables are not set'),
      }),
    });

    ctx.env.__WORKFLOW_JOB_ID = randomUUID();

    await expect(
      uploadApplicationArchiveAsync(ctx, {
        artifactPaths: ['./artifact.ipa'],
        buildId: 'buildId',
        logger: ctx.logger,
      })
    ).rejects.toMatchObject({
      errorCode: errors.ErrorCode.SERVER_ERROR,
      trackingCode: 'EAS_BUILD_UPLOAD_APPLICATION_ARCHIVE_FAILED',
      message: 'Failed to upload application archive.',
      cause: expect.objectContaining({
        message: expect.stringContaining('robot access token is not set'),
      }),
    });
  });

  it('should upload the application archive', async () => {
    vol.fromJSON({
      './artifact.ipa': JSON.stringify(randomBytes(20)),
    });
    const workflowJobId = randomUUID();

    // @ts-expect-error
    const ctx: BuildContext<Job> = {
      env: {
        __WORKFLOW_JOB_ID: workflowJobId,
      },
      job: {
        secrets: {
          robotAccessToken: 'fake-token',
        },
      } as Job,
      logger: mockLogger,
    };

    const bucketKey = `test/${randomUUID()}/artifact.ipa`;
    const uploadUrl = `https://upload.url/${randomUUID()}`;
    const testSignedUploadAuthorization = randomUUID();

    turtleFetchMock.mockImplementation(async url => {
      if (url === `https://api.expo.test/v2/workflows/${workflowJobId}/artifacts/`) {
        return {
          ok: true,
          status: 200,
        } as Response;
      } else if (url === `https://api.expo.test/v2/workflows/${workflowJobId}/upload-sessions/`) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              bucketKey,
              url: uploadUrl,
              headers: {
                authorization: testSignedUploadAuthorization,
              },
              storageType: 'GCS',
            },
          }),
        } as Response;
      } else {
        return {
          ok: false,
          status: 404,
        } as Response;
      }
    });

    await uploadApplicationArchiveAsync(ctx, {
      artifactPaths: ['./artifact.ipa'],
      buildId: randomUUID(),
      logger: ctx.logger,
    });

    expect(uploadWithSignedUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        signedUrl: {
          url: uploadUrl,
          headers: {
            authorization: testSignedUploadAuthorization,
          },
        },
      })
    );

    expect(turtleFetchMock).toHaveBeenCalledTimes(2);
    expect(turtleFetchMock).toHaveBeenNthCalledWith(
      1,
      `https://api.expo.test/v2/workflows/${workflowJobId}/upload-sessions/`,
      'POST',
      expect.objectContaining({
        json: { filename: expect.any(String), name: expect.any(String), size: expect.any(Number) },
        headers: {
          Authorization: `Bearer ${ctx.job.secrets!.robotAccessToken}`,
        },
        retries: 2,
        retryIntervalMs: 1000,
        logger: ctx.logger,
      })
    );
    expect(turtleFetchMock).toHaveBeenNthCalledWith(
      2,
      `https://api.expo.test/v2/workflows/${workflowJobId}/artifacts/`,
      'POST',
      expect.objectContaining({
        json: { source: { bucketKey, type: 'GCS' }, type: 'applicationArchive' },
        headers: {
          Authorization: `Bearer ${ctx.job.secrets!.robotAccessToken}`,
        },
        retries: 2,
        retryIntervalMs: 1000,
        logger: ctx.logger,
      })
    );
  });

  it('should throw a system error if the application archive upload fails', async () => {
    vol.fromJSON({
      './artifact.ipa': JSON.stringify(randomBytes(20)),
    });
    const workflowJobId = randomUUID();

    // @ts-expect-error
    const ctx: BuildContext<Job> = {
      env: {
        __WORKFLOW_JOB_ID: workflowJobId,
      },
      job: {
        secrets: {
          robotAccessToken: 'fake-token',
        },
      } as Job,
      logger: mockLogger,
    };

    const bucketKey = `test/${randomUUID()}/artifact.ipa`;
    const uploadUrl = `https://upload.url/${randomUUID()}`;
    const testSignedUploadAuthorization = randomUUID();
    const uploadError = new Error('upload failed');

    turtleFetchMock.mockImplementation(async () => {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            bucketKey,
            url: uploadUrl,
            headers: {
              authorization: testSignedUploadAuthorization,
            },
            storageType: 'GCS',
          },
        }),
      } as Response;
    });
    jest.mocked(uploadWithSignedUrl).mockRejectedValueOnce(uploadError);

    let thrownError: unknown;
    try {
      await uploadApplicationArchiveAsync(ctx, {
        artifactPaths: ['./artifact.ipa'],
        buildId: randomUUID(),
        logger: ctx.logger,
      });
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).toBeInstanceOf(errors.SystemError);
    expect(thrownError).toMatchObject({
      errorCode: errors.ErrorCode.SERVER_ERROR,
      trackingCode: 'EAS_BUILD_UPLOAD_APPLICATION_ARCHIVE_FAILED',
      message: 'Failed to upload application archive.',
      buildPhase: undefined,
      metadata: expect.objectContaining({
        filename: expect.stringMatching(/^application-.*\.ipa$/),
        size: expect.any(Number),
        url: uploadUrl,
        headers: {
          authorization: testSignedUploadAuthorization,
        },
      }),
      cause: uploadError,
    });
  });
});

describe(uploadBuildArtifactsAsync.name, () => {
  it('should throw if configuration is missing', async () => {
    // @ts-expect-error
    const ctx: BuildContext<Job> = {
      env: {},
      job: {
        secrets: {},
      } as Job,
      logger: mockLogger,
    };
    vol.fromJSON({
      './video.mp4': JSON.stringify(randomBytes(20)),
    });
    await expect(
      uploadBuildArtifactsAsync(ctx, {
        artifactPaths: ['./video.mp4'],
        buildId: 'buildId',
        logger: ctx.logger,
      })
    ).rejects.toMatchObject({
      errorCode: errors.ErrorCode.SERVER_ERROR,
      trackingCode: 'EAS_BUILD_UPLOAD_BUILD_ARTIFACTS_FAILED',
      message: 'Failed to upload build artifacts.',
      cause: expect.objectContaining({
        message: expect.stringContaining('env variables are not set'),
      }),
    });
    ctx.env.__WORKFLOW_JOB_ID = randomUUID();
    await expect(
      uploadBuildArtifactsAsync(ctx, {
        artifactPaths: ['./video.mp4'],
        buildId: 'buildId',
        logger: ctx.logger,
      })
    ).rejects.toMatchObject({
      errorCode: errors.ErrorCode.SERVER_ERROR,
      trackingCode: 'EAS_BUILD_UPLOAD_BUILD_ARTIFACTS_FAILED',
      message: 'Failed to upload build artifacts.',
      cause: expect.objectContaining({
        message: expect.stringContaining('robot access token is not set'),
      }),
    });
  });

  it('should upload the build artifacts', async () => {
    vol.fromJSON({
      './video.mp4': JSON.stringify(randomBytes(20)),
    });
    const workflowJobId = randomUUID();
    // @ts-expect-error
    const ctx: BuildContext<Job> = {
      env: {
        __WORKFLOW_JOB_ID: workflowJobId,
      },
      job: {
        secrets: {
          robotAccessToken: 'fake-token',
        },
      } as Job,
      logger: mockLogger,
    };
    const bucketKey = `test/${randomUUID()}/artifact.ipa`;
    const uploadUrl = `https://upload.url/${randomUUID()}`;
    const testSignedUploadAuthorization = randomUUID();
    turtleFetchMock.mockImplementation(async url => {
      if (url === `https://api.expo.test/v2/workflows/${workflowJobId}/artifacts/`) {
        return {
          ok: true,
          status: 200,
        } as Response;
      } else if (url === `https://api.expo.test/v2/workflows/${workflowJobId}/upload-sessions/`) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              bucketKey,
              url: uploadUrl,
              headers: {
                authorization: testSignedUploadAuthorization,
              },
              storageType: 'GCS',
            },
          }),
        } as Response;
      } else {
        return {
          ok: false,
          status: 404,
        } as Response;
      }
    });
    await uploadBuildArtifactsAsync(ctx, {
      artifactPaths: ['./video.mp4'],
      buildId: randomUUID(),
      logger: ctx.logger,
    });
    expect(uploadWithSignedUrl).toHaveBeenCalledTimes(1);
    expect(uploadWithSignedUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        signedUrl: {
          url: uploadUrl,
          headers: {
            authorization: testSignedUploadAuthorization,
          },
        },
      })
    );
    expect(turtleFetchMock).toHaveBeenCalledTimes(2);
    expect(turtleFetchMock).toHaveBeenNthCalledWith(
      1,
      `https://api.expo.test/v2/workflows/${workflowJobId}/upload-sessions/`,
      'POST',
      expect.objectContaining({
        json: { filename: expect.any(String), name: expect.any(String), size: expect.any(Number) },
        headers: {
          Authorization: `Bearer ${ctx.job.secrets!.robotAccessToken}`,
        },
        retries: 2,
        retryIntervalMs: 1000,
        logger: ctx.logger,
      })
    );
    expect(turtleFetchMock).toHaveBeenNthCalledWith(
      2,
      `https://api.expo.test/v2/workflows/${workflowJobId}/artifacts/`,
      'POST',
      expect.objectContaining({
        json: { source: { bucketKey, type: 'GCS' }, type: 'buildArtifacts' },
        headers: {
          Authorization: `Bearer ${ctx.job.secrets!.robotAccessToken}`,
        },
        retries: 2,
        retryIntervalMs: 1000,
        logger: ctx.logger,
      })
    );
  });

  it('should throw a system error if the build artifacts upload fails', async () => {
    vol.fromJSON({
      './video.mp4': JSON.stringify(randomBytes(20)),
    });
    const workflowJobId = randomUUID();
    // @ts-expect-error
    const ctx: BuildContext<Job> = {
      env: {
        __WORKFLOW_JOB_ID: workflowJobId,
      },
      job: {
        secrets: {
          robotAccessToken: 'fake-token',
        },
      } as Job,
      logger: mockLogger,
    };
    const bucketKey = `test/${randomUUID()}/artifact.ipa`;
    const uploadUrl = `https://upload.url/${randomUUID()}`;
    const testSignedUploadAuthorization = randomUUID();
    const uploadError = new Error('upload failed');
    turtleFetchMock.mockImplementation(async () => {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            bucketKey,
            url: uploadUrl,
            headers: {
              authorization: testSignedUploadAuthorization,
            },
            storageType: 'GCS',
          },
        }),
      } as Response;
    });
    jest.mocked(uploadWithSignedUrl).mockRejectedValueOnce(uploadError);

    let thrownError: unknown;
    try {
      await uploadBuildArtifactsAsync(ctx, {
        artifactPaths: ['./video.mp4'],
        buildId: randomUUID(),
        logger: ctx.logger,
      });
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).toBeInstanceOf(errors.SystemError);
    expect(thrownError).toMatchObject({
      errorCode: errors.ErrorCode.SERVER_ERROR,
      trackingCode: 'EAS_BUILD_UPLOAD_BUILD_ARTIFACTS_FAILED',
      message: 'Failed to upload build artifacts.',
      buildPhase: undefined,
      metadata: expect.objectContaining({
        filename: expect.stringMatching(/^artifacts-.*\.mp4$/),
        size: expect.any(Number),
        url: uploadUrl,
        headers: {
          authorization: testSignedUploadAuthorization,
        },
      }),
      cause: uploadError,
    });
  });
});

describe(uploadSourceMapAsync.name, () => {
  it('uploads and registers a source map with its dedicated artifact type', async () => {
    vol.fromJSON({
      './source-map.map': JSON.stringify({ version: 3, sources: [], names: [], mappings: '' }),
    });
    const buildId = randomUUID();
    // @ts-expect-error
    const ctx: BuildContext<Job> = {
      env: {
        EAS_BUILD_ID: buildId,
      },
      job: {
        platform: 'android',
        secrets: {
          robotAccessToken: 'fake-token',
        },
      } as Job,
      logger: mockLogger,
    };
    const bucketKey = `source-maps/${buildId}/source-map.map`;
    const uploadUrl = `https://upload.url/${randomUUID()}`;
    const authorization = randomUUID();

    turtleFetchMock.mockImplementation(async url => {
      if (url === `https://api.expo.test/v2/turtle-builds/${buildId}/artifacts/`) {
        return {
          ok: true,
          status: 200,
        } as Response;
      } else if (url === `https://api.expo.test/v2/turtle-builds/${buildId}/upload-sessions/`) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              bucketKey,
              url: uploadUrl,
              headers: { authorization },
              storageType: 'GCS',
            },
          }),
        } as Response;
      }
      return { ok: false, status: 404 } as Response;
    });

    await uploadSourceMapAsync(ctx, {
      sourceMapPath: './source-map.map',
      buildId,
      logger: ctx.logger,
    });

    expect(uploadWithSignedUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        signedUrl: {
          url: uploadUrl,
          headers: { authorization },
        },
      })
    );
    expect(turtleFetchMock).toHaveBeenNthCalledWith(
      1,
      `https://api.expo.test/v2/turtle-builds/${buildId}/upload-sessions/`,
      'POST',
      expect.objectContaining({
        json: {
          filename: `source-map-${buildId}.map`,
          name: 'Source Map',
          size: expect.any(Number),
          type: 'sourceMap',
        },
      })
    );
    expect(turtleFetchMock).toHaveBeenNthCalledWith(
      2,
      `https://api.expo.test/v2/turtle-builds/${buildId}/artifacts/`,
      'POST',
      expect.objectContaining({
        json: { source: { bucketKey, type: 'GCS' }, type: 'sourceMap' },
      })
    );
  });
});

describe(uploadDebugSymbolsAsync.name, () => {
  function createContext(buildId: string): BuildContext<Job> {
    // @ts-expect-error
    return {
      env: {
        EAS_BUILD_ID: buildId,
      },
      job: {
        platform: 'ios',
        secrets: {
          robotAccessToken: 'fake-token',
        },
      } as Job,
      logger: mockLogger,
    };
  }

  it('uploads the archive with its own name and registers it as debug symbols', async () => {
    vol.fromJSON({
      './ios/build/Remember.app.dSYM.zip': JSON.stringify(randomBytes(20)),
    });
    const buildId = randomUUID();
    const ctx = createContext(buildId);
    const bucketKey = `debug-symbols/${randomUUID()}/Remember.app.dSYM.zip`;
    const uploadUrl = `https://upload.url/${randomUUID()}`;
    const authorization = randomUUID();

    turtleFetchMock.mockImplementation(async url => {
      if (url === `https://api.expo.test/v2/turtle-builds/${buildId}/artifacts/`) {
        return {
          ok: true,
          status: 200,
        } as Response;
      } else if (url === `https://api.expo.test/v2/turtle-builds/${buildId}/upload-sessions/`) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              bucketKey,
              url: uploadUrl,
              headers: { authorization },
              storageType: 'GCS',
            },
          }),
        } as Response;
      }
      return { ok: false, status: 404 } as Response;
    });

    await uploadDebugSymbolsAsync(ctx, {
      debugSymbolsPath: './ios/build/Remember.app.dSYM.zip',
      logger: ctx.logger,
    });

    expect(uploadWithSignedUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        signedUrl: {
          url: uploadUrl,
          headers: { authorization },
        },
      })
    );
    expect(turtleFetchMock).toHaveBeenNthCalledWith(
      1,
      `https://api.expo.test/v2/turtle-builds/${buildId}/upload-sessions/`,
      'POST',
      expect.objectContaining({
        json: {
          filename: 'Remember.app.dSYM.zip',
          name: 'Debug Symbols',
          size: expect.any(Number),
          type: 'debugSymbols',
        },
      })
    );
    expect(turtleFetchMock).toHaveBeenNthCalledWith(
      2,
      `https://api.expo.test/v2/turtle-builds/${buildId}/artifacts/`,
      'POST',
      expect.objectContaining({
        json: { source: { bucketKey, type: 'GCS' }, type: 'debugSymbols' },
      })
    );
  });

  it('includes the server error in the thrown message', async () => {
    vol.fromJSON({
      './ios/build/Remember.app.dSYM.zip': JSON.stringify(randomBytes(20)),
    });
    const buildId = randomUUID();
    const ctx = createContext(buildId);
    const serverMessage = 'This feature is not available on the Free plan.';

    turtleFetchMock.mockImplementation(async () => {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          errors: [
            { code: 'EAS_OBSERVE_FEATURE_NOT_AVAILABLE_IN_FREE_TIER', message: serverMessage },
          ],
        }),
      } as Response;
    });

    const uploadPromise = uploadDebugSymbolsAsync(ctx, {
      debugSymbolsPath: './ios/build/Remember.app.dSYM.zip',
      logger: ctx.logger,
    });

    await expect(uploadPromise).rejects.toThrow(errors.SystemError);
    await expect(uploadPromise).rejects.toThrow(serverMessage);
    expect(uploadWithSignedUrl).not.toHaveBeenCalled();
  });
  it('throws only the server message when the server rejects the archive', async () => {
    vol.fromJSON({
      './ios/build/Remember.app.dSYM.zip': '',
    });
    const buildId = randomUUID();
    const ctx = createContext(buildId);
    const serverMessage =
      'The debug symbols archive is empty. Upload a zip that contains dSYM files.';

    turtleFetchMock.mockImplementation(async url => {
      if (url === `https://api.expo.test/v2/turtle-builds/${buildId}/upload-sessions/`) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              bucketKey: `debug-symbols/${randomUUID()}/Remember.app.dSYM.zip`,
              url: `https://upload.url/${randomUUID()}`,
              headers: {},
              storageType: 'GCS',
            },
          }),
        } as Response;
      }
      throw new TurtleFetchError(
        'Request failed',
        new Response(
          JSON.stringify({
            errors: [{ code: 'VALIDATION_ERROR', type: 'USER', message: serverMessage }],
          }),
          { status: 400 }
        )
      );
    });

    await expect(
      uploadDebugSymbolsAsync(ctx, {
        debugSymbolsPath: './ios/build/Remember.app.dSYM.zip',
        logger: ctx.logger,
      })
    ).rejects.toMatchObject({ message: serverMessage });
  });
});

describe('with signed upload url provided via www', () => {
  it('should use www signed upload url', async () => {
    vol.fromJSON({
      './video.mp4': JSON.stringify(randomBytes(20)),
    });
    const buildId = randomUUID();

    // @ts-expect-error
    const ctx: BuildContext<Job> = {
      env: {
        EAS_BUILD_ID: buildId,
      },
      job: {
        platform: 'ios',
        secrets: {
          robotAccessToken: 'fake-token',
        },
      } as Job,
      logger: mockLogger,
    };

    const bucketKey = `test/${randomUUID()}/artifact.ipa`;
    const uploadUrl = `https://upload.url/${randomUUID()}`;
    const testSignedUploadAuthorization = randomUUID();

    turtleFetchMock.mockImplementation(async url => {
      if (url === `https://api.expo.test/v2/turtle-builds/${buildId}/artifacts/`) {
        return {
          ok: true,
          status: 200,
        } as Response;
      } else if (url === `https://api.expo.test/v2/turtle-builds/${buildId}/upload-sessions/`) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              bucketKey,
              url: uploadUrl,
              headers: {
                authorization: testSignedUploadAuthorization,
              },
              storageType: 'R2',
            },
          }),
        } as Response;
      } else {
        return {
          ok: false,
          status: 404,
        } as Response;
      }
    });

    await uploadBuildArtifactsAsync(ctx, {
      artifactPaths: ['./video.mp4'],
      buildId: randomUUID(),
      logger: ctx.logger,
    });

    expect(uploadWithSignedUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        signedUrl: {
          url: uploadUrl,
          headers: {
            authorization: testSignedUploadAuthorization,
          },
        },
      })
    );

    expect(turtleFetchMock).toHaveBeenCalledTimes(2);
    expect(turtleFetchMock).toHaveBeenNthCalledWith(
      1,
      `https://api.expo.test/v2/turtle-builds/${buildId}/upload-sessions/`,
      'POST',
      expect.objectContaining({
        json: {
          filename: expect.any(String),
          name: expect.any(String),
          size: expect.any(Number),
        },
        headers: {
          Authorization: `Bearer ${ctx.job.secrets!.robotAccessToken}`,
        },
        retries: 2,
        retryIntervalMs: 1000,
        logger: ctx.logger,
      })
    );
    expect(turtleFetchMock).toHaveBeenNthCalledWith(
      2,
      `https://api.expo.test/v2/turtle-builds/${buildId}/artifacts/`,
      'POST',
      expect.objectContaining({
        json: { source: { bucketKey, type: 'R2' }, type: 'buildArtifacts' },
        headers: {
          Authorization: `Bearer ${ctx.job.secrets!.robotAccessToken}`,
        },
        retries: 2,
        retryIntervalMs: 1000,
        logger: ctx.logger,
      })
    );
  });
});

describe(uploadWorkflowArtifactAsync.name, () => {
  it('should upload a workflow artifact', async () => {
    vol.fromJSON({
      './video.mp4': JSON.stringify(randomBytes(20)),
    });
    const workflowJobId = randomUUID();
    // @ts-expect-error
    const ctx: BuildContext<Job> = {
      env: {
        __WORKFLOW_JOB_ID: workflowJobId,
      },
      job: {
        secrets: {
          robotAccessToken: 'fake-token',
        },
      } as Job,
      logger: mockLogger,
    };
    const bucketKey = `test/${randomUUID()}/video.mp4`;
    const uploadUrl = `https://upload.url/${randomUUID()}`;
    const testSignedUploadAuthorization = randomUUID();
    const expectedArtifactId = randomUUID();
    turtleFetchMock.mockImplementation(async url => {
      if (url === `https://api.expo.test/v2/workflows/${workflowJobId}/upload-sessions/`) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              id: expectedArtifactId,
              bucketKey,
              url: uploadUrl,
              headers: {
                authorization: testSignedUploadAuthorization,
              },
              storageType: 'GCS',
            },
          }),
        } as Response;
      } else {
        return {
          ok: false,
          status: 404,
        } as Response;
      }
    });
    const { artifactId } = await uploadWorkflowArtifactAsync(ctx, {
      artifactPaths: ['./video.mp4'],
      name: 'maestro-video',
      logger: ctx.logger,
    });
    expect(artifactId).toBe(expectedArtifactId);
    expect(uploadWithSignedUrl).toHaveBeenCalledTimes(1);
    expect(uploadWithSignedUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        signedUrl: {
          url: uploadUrl,
          headers: {
            authorization: testSignedUploadAuthorization,
          },
        },
      })
    );
    expect(turtleFetchMock).toHaveBeenCalledTimes(1);
    expect(turtleFetchMock).toHaveBeenNthCalledWith(
      1,
      `https://api.expo.test/v2/workflows/${workflowJobId}/upload-sessions/`,
      'POST',
      expect.objectContaining({
        json: { filename: 'video.mp4', name: 'maestro-video', size: expect.any(Number) },
        headers: {
          Authorization: `Bearer ${ctx.job.secrets!.robotAccessToken}`,
        },
        retries: 2,
        retryIntervalMs: 1000,
        logger: ctx.logger,
      })
    );
  });
});

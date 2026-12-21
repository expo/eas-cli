import {
  ArchiveSourceType,
  EnvironmentSecretType,
  SystemError,
  UserError,
} from '@expo/eas-build-job';
import fetch from 'node-fetch';

import {
  configureGlobalGitIdentityAsync,
  stripRepositoryCredentialsAsync,
} from '../../../common/git';
import * as sandboxDaemon from '../../utils/sandboxDaemon';
import { SandboxWorkerApi } from '../../utils/sandboxWorkerApi';
import { createStartSandboxBuildFunction } from '../startSandbox';

const { AbortError, Response } = jest.requireActual('node-fetch') as typeof import('node-fetch');

jest.mock('../../../common/git');

const checkedOutStepCtx = { logger: {}, global: { wasCheckedOut: () => true } } as any;
const notCheckedOutStepCtx = { logger: {}, global: { wasCheckedOut: () => false } } as any;

const URL_JOB = {
  projectArchive: { type: ArchiveSourceType.URL, url: 'https://example.com/project.tar.gz' },
};

const context = {
  job: {
    ...URL_JOB,
    secrets: {
      environmentSecrets: [
        {
          name: 'EAS_SANDBOX_WORKER_TOKEN',
          type: EnvironmentSecretType.STRING,
          value: 'worker-token',
        },
      ],
    },
  },
  env: {},
  expoApiV2BaseUrl: 'https://api.expo.test/v2/',
  mcpServerUrl: 'ws://localhost:8787',
};
const inputs = { sandbox_id: { value: 'sandbox-id' } };

describe('sandbox build functions', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    { completion: 'duration', duration: 0.02 },
    { completion: 'cancellation', duration: 60 },
    { completion: 'duration', duration: 0.0001 },
  ])(
    'stops after $completion with $duration seconds only after readiness',
    async ({ completion, duration }) => {
      const controller = new AbortController();
      let ready!: () => void;
      const stopAsync = jest.fn(async () => {});
      jest.spyOn(sandboxDaemon, 'startSandboxDaemonAsync').mockResolvedValue({
        ready: new Promise<void>(resolve => {
          ready = resolve;
        }),
        stopAsync,
      });
      const markReady = jest
        .spyOn(SandboxWorkerApi.prototype, 'markReadyAsync')
        .mockResolvedValue(undefined);
      const logger = { info: jest.fn(), child: jest.fn() };
      logger.child.mockReturnValue(logger);
      const fn = createStartSandboxBuildFunction(context as any);
      const pending = fn.fn!({ logger } as any, {
        inputs: { ...inputs, max_duration_seconds: { value: duration } },
        outputs: {},
        env: {},
        signal: controller.signal,
      });
      await new Promise(resolve => setTimeout(resolve, 40));
      expect(markReady).not.toHaveBeenCalled();
      expect(stopAsync).not.toHaveBeenCalled();
      ready();
      if (completion === 'cancellation') {
        await new Promise(resolve => setImmediate(resolve));
        expect(stopAsync).not.toHaveBeenCalled();
        controller.abort();
      }
      await pending;
      expect(markReady).toHaveBeenCalledTimes(1);
      expect(stopAsync).toHaveBeenCalledTimes(1);
      const timeoutMessage = `Sandbox reached its maximum runtime of ${duration} seconds. Stopping.`;
      if (completion === 'duration') {
        expect(logger.info).toHaveBeenCalledWith(timeoutMessage);
      } else {
        expect(logger.info).not.toHaveBeenCalledWith(timeoutMessage);
      }
    }
  );

  it.each([0, -1, Infinity, NaN])(
    'rejects invalid maximum duration %s before starting the daemon',
    async duration => {
      const start = jest.spyOn(sandboxDaemon, 'startSandboxDaemonAsync');
      const fn = createStartSandboxBuildFunction(context as any);
      const result = fn.fn!({} as any, {
        inputs: { ...inputs, max_duration_seconds: { value: duration } },
        outputs: {},
        env: {},
      });
      await expect(result).rejects.toBeInstanceOf(UserError);
      await expect(result).rejects.toThrow(
        `Invalid sandbox maximum duration: ${duration}. Provide a finite number greater than zero, or omit max_duration_seconds.`
      );
      expect(start).not.toHaveBeenCalled();
    }
  );

  it('connects with the worker token from the job secrets, which the step env does not have', async () => {
    const env = { PREPARED_BY_EARLIER_STEP: 'value' };
    const startupError = new Error('stop after checking options');
    const start = jest
      .spyOn(sandboxDaemon, 'startSandboxDaemonAsync')
      .mockRejectedValue(startupError);
    const fn = createStartSandboxBuildFunction(context as any);

    await expect(fn.fn!({ logger: {} } as any, { inputs, outputs: {}, env })).rejects.toBe(
      startupError
    );
    expect(start.mock.calls[0][0]).toMatchObject({ credential: 'worker-token', env });
  });

  it('does not mark the sandbox ready if startup was canceled', async () => {
    const controller = new AbortController();
    const stopAsync = jest.fn(async () => {});
    jest.spyOn(sandboxDaemon, 'startSandboxDaemonAsync').mockImplementation(async options => {
      expect(options.signal).toBe(controller.signal);
      controller.abort();
      return { ready: Promise.resolve(), stopAsync };
    });
    const fn = createStartSandboxBuildFunction(context as any);

    await expect(
      fn.fn!({ logger: {} } as any, { inputs, outputs: {}, env: {}, signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();
    expect(stopAsync).toHaveBeenCalledTimes(1);
  });

  it('marks the sandbox ready with only the worker token and aborts the request when canceled', async () => {
    const controller = new AbortController();
    const stopAsync = jest.fn(async () => {});
    jest
      .spyOn(sandboxDaemon, 'startSandboxDaemonAsync')
      .mockResolvedValue({ ready: Promise.resolve(), stopAsync });
    let requestStarted!: () => void;
    const started = new Promise<void>(resolve => {
      requestStarted = resolve;
    });
    jest.mocked(fetch).mockImplementationOnce(async (url, init) => {
      expect(url).toBe('https://api.expo.test/v2/sandbox-worker/ready');
      expect(init?.headers).toEqual({ 'expo-sandbox-worker-token': 'worker-token' });
      return await new Promise((_resolve, reject) => {
        init!.signal!.addEventListener('abort', () => reject(new AbortError('Aborted')));
        requestStarted();
      });
    });
    const fn = createStartSandboxBuildFunction(context as any);
    const pending = fn.fn!({ logger: {} } as any, {
      inputs,
      outputs: {},
      env: {},
      signal: controller.signal,
    });
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });

    await started;
    controller.abort();
    await rejected;
    expect(stopAsync).toHaveBeenCalledTimes(1);
  });

  it('throws a system error and stops the daemon when readiness fails', async () => {
    const stopAsync = jest.fn(async () => {});
    jest
      .spyOn(sandboxDaemon, 'startSandboxDaemonAsync')
      .mockResolvedValue({ ready: Promise.resolve(), stopAsync });
    jest.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ errors: [{ message: 'Sandbox has stopped.' }] }), {
        status: 400,
      })
    );
    const fn = createStartSandboxBuildFunction(context as any);

    const result = fn.fn!({ logger: {} } as any, { inputs, outputs: {}, env: {} });

    await expect(result).rejects.toBeInstanceOf(SystemError);
    await expect(result).rejects.toMatchObject({
      message: 'Failed to mark sandbox sandbox-id as ready.',
      cause: expect.objectContaining({ status: 400 }),
    });
    expect(stopAsync).toHaveBeenCalledTimes(1);
  });

  it('strips the repository credentials before starting the daemon for git sources', async () => {
    const startupError = new Error('stop after checking options');
    const start = jest
      .spyOn(sandboxDaemon, 'startSandboxDaemonAsync')
      .mockRejectedValue(startupError);
    const fn = createStartSandboxBuildFunction({
      ...context,
      job: {
        ...context.job,
        projectArchive: {
          type: ArchiveSourceType.GIT,
          gitRef: 'refs/heads/main',
          gitCommitHash: '0123456789abcdef0123456789abcdef01234567',
        },
      },
      projectTargetDirectory: '/workingdir/build',
    } as any);

    await expect(fn.fn!(checkedOutStepCtx, { inputs, outputs: {}, env: {} })).rejects.toBe(
      startupError
    );
    expect(stripRepositoryCredentialsAsync).toHaveBeenCalledWith({
      repositoryDirectory: '/workingdir/build',
    });
    expect(jest.mocked(stripRepositoryCredentialsAsync).mock.invocationCallOrder[0]).toBeLessThan(
      start.mock.invocationCallOrder[0]
    );
  });

  it('strips the repository credentials from the source directory before eas/checkout', async () => {
    const startupError = new Error('stop after checking options');
    jest.spyOn(sandboxDaemon, 'startSandboxDaemonAsync').mockRejectedValue(startupError);
    const fn = createStartSandboxBuildFunction({
      ...context,
      job: {
        ...context.job,
        projectArchive: {
          type: ArchiveSourceType.GIT,
          gitRef: null,
          gitCommitHash: '0123456789abcdef0123456789abcdef01234567',
        },
      },
      projectSourceDirectory: '/workingdir/temporary-custom-build',
      projectTargetDirectory: '/workingdir/build',
    } as any);

    await expect(fn.fn!(notCheckedOutStepCtx, { inputs, outputs: {}, env: {} })).rejects.toBe(
      startupError
    );
    expect(stripRepositoryCredentialsAsync).toHaveBeenCalledWith({
      repositoryDirectory: '/workingdir/temporary-custom-build',
    });
  });

  it('does not start the daemon when stripping the repository credentials fails', async () => {
    const stripError = new SystemError('Failed to strip credentials from the origin remote URL.');
    jest.mocked(stripRepositoryCredentialsAsync).mockRejectedValueOnce(stripError);
    const start = jest.spyOn(sandboxDaemon, 'startSandboxDaemonAsync');
    const fn = createStartSandboxBuildFunction({
      ...context,
      job: {
        ...context.job,
        projectArchive: {
          type: ArchiveSourceType.GIT,
          gitRef: null,
          gitCommitHash: '0123456789abcdef0123456789abcdef01234567',
        },
      },
      projectTargetDirectory: '/workingdir/build',
    } as any);

    await expect(fn.fn!(checkedOutStepCtx, { inputs, outputs: {}, env: {} })).rejects.toBe(
      stripError
    );
    expect(start).not.toHaveBeenCalled();
  });

  it('leaves the remote alone for non-git sources', async () => {
    const startupError = new Error('stop after checking options');
    jest.spyOn(sandboxDaemon, 'startSandboxDaemonAsync').mockRejectedValue(startupError);
    const fn = createStartSandboxBuildFunction({
      ...context,
      projectTargetDirectory: '/workingdir/build',
    } as any);

    await expect(fn.fn!({ logger: {} } as any, { inputs, outputs: {}, env: {} })).rejects.toBe(
      startupError
    );
    expect(stripRepositoryCredentialsAsync).not.toHaveBeenCalled();
  });

  describe('default git identity', () => {
    const identityInputs = {
      ...inputs,
      git_user_name: { value: 'example[bot]' },
      git_user_email: { value: '1+example[bot]@users.noreply.github.com' },
    };
    const startupError = new Error('stop after checking options');

    beforeEach(() => {
      jest.mocked(configureGlobalGitIdentityAsync).mockReset();
    });

    it('writes the identity with the step env before starting the daemon', async () => {
      const start = jest
        .spyOn(sandboxDaemon, 'startSandboxDaemonAsync')
        .mockRejectedValue(startupError);
      const env = { HOME: '/home/expo' };
      const fn = createStartSandboxBuildFunction(context as any);

      await expect(
        fn.fn!({ logger: {} } as any, { inputs: identityInputs, outputs: {}, env })
      ).rejects.toBe(startupError);
      expect(configureGlobalGitIdentityAsync).toHaveBeenCalledTimes(1);
      expect(configureGlobalGitIdentityAsync).toHaveBeenCalledWith({
        name: 'example[bot]',
        email: '1+example[bot]@users.noreply.github.com',
        env,
      });
      expect(jest.mocked(configureGlobalGitIdentityAsync).mock.invocationCallOrder[0]).toBeLessThan(
        start.mock.invocationCallOrder[0]
      );
    });

    it('does not touch the git config without the identity inputs', async () => {
      jest.spyOn(sandboxDaemon, 'startSandboxDaemonAsync').mockRejectedValue(startupError);
      const logger = { warn: jest.fn() };
      const fn = createStartSandboxBuildFunction(context as any);

      await expect(fn.fn!({ logger } as any, { inputs, outputs: {}, env: {} })).rejects.toBe(
        startupError
      );
      expect(configureGlobalGitIdentityAsync).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it.each([
      {
        problem: 'git_user_email is not set',
        partialInputs: {
          git_user_name: identityInputs.git_user_name,
          git_user_email: { value: undefined },
        },
      },
      {
        problem: 'git_user_name is not set',
        partialInputs: {
          git_user_name: { value: undefined },
          git_user_email: identityInputs.git_user_email,
        },
      },
      {
        problem: 'git_user_email is empty',
        partialInputs: {
          git_user_name: identityInputs.git_user_name,
          git_user_email: { value: '' },
        },
      },
      {
        problem: 'git_user_name is empty',
        partialInputs: {
          git_user_name: { value: '' },
          git_user_email: identityInputs.git_user_email,
        },
      },
    ])('warns and starts the daemon when $problem', async ({ partialInputs }) => {
      const start = jest
        .spyOn(sandboxDaemon, 'startSandboxDaemonAsync')
        .mockRejectedValue(startupError);
      const logger = { warn: jest.fn() };
      const fn = createStartSandboxBuildFunction(context as any);

      await expect(
        fn.fn!({ logger } as any, {
          inputs: { ...inputs, ...partialInputs },
          outputs: {},
          env: {},
        })
      ).rejects.toBe(startupError);
      expect(configureGlobalGitIdentityAsync).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('needs both git_user_name and git_user_email')
      );
      expect(start).toHaveBeenCalledTimes(1);
    });

    it('warns and starts the daemon when git config fails', async () => {
      const configError = new Error('git config failed');
      jest.mocked(configureGlobalGitIdentityAsync).mockRejectedValueOnce(configError);
      const start = jest
        .spyOn(sandboxDaemon, 'startSandboxDaemonAsync')
        .mockRejectedValue(startupError);
      const logger = { warn: jest.fn() };
      const fn = createStartSandboxBuildFunction(context as any);

      await expect(
        fn.fn!({ logger } as any, { inputs: identityInputs, outputs: {}, env: {} })
      ).rejects.toBe(startupError);
      expect(logger.warn).toHaveBeenCalledWith(
        { err: configError },
        expect.stringContaining('The identity in the sandbox can be missing or incomplete')
      );
      expect(start).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    {
      missing: 'the sandbox worker token',
      overrides: { job: {} },
      message: 'This sandbox job has no EAS_SANDBOX_WORKER_TOKEN secret.',
    },
    {
      missing: 'the MCP server URL',
      overrides: { mcpServerUrl: undefined },
      message: 'MCP server URL is required to start the sandbox daemon.',
    },
    {
      missing: 'the API server URL',
      overrides: { expoApiV2BaseUrl: undefined },
      message: 'The API server URL is not set',
    },
  ])('throws a system error without $missing', async ({ overrides, message }) => {
    const start = jest.spyOn(sandboxDaemon, 'startSandboxDaemonAsync');
    const fn = createStartSandboxBuildFunction({ ...context, ...overrides } as any);

    const result = fn.fn!({} as any, { inputs, outputs: {}, env: {} });

    await expect(result).rejects.toBeInstanceOf(SystemError);
    await expect(result).rejects.toThrow(message);
    expect(start).not.toHaveBeenCalled();
  });
});

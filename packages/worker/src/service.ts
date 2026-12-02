import {
  Artifacts,
  BuildContext,
  Datadog,
  Hook,
  findAndUploadXcodeBuildLogsAsync,
  getDeviceRunSessionTokenFromEnvironmentSecrets,
  getSandboxWorkerTokenFromEnvironmentSecrets,
  runHookIfPresent,
} from '@expo/build-tools';
import { WarmSimulatorCleanupTimeoutError } from '@expo/build-tools/dist/utils/warmSimulatorCleanup';
import {
  BuildJob,
  BuildMode,
  BuildPhase,
  Ios,
  Job,
  Metadata,
  Platform,
  errors,
} from '@expo/eas-build-job';
import { LoggerLevel } from '@expo/logger';
import { asyncResult } from '@expo/results';
import spawn from '@expo/turtle-spawn';
import assert from 'assert';
import fs from 'fs-extra';
import path from 'path';
import semver from 'semver';
import { setTimeout as setTimeoutAsync } from 'timers/promises';

import { build } from './build';
import config from './config';
import { createBuildContext } from './context';
import { Analytics } from './external/analytics';
import { LauncherMessage, Worker, WorkerMessage } from './external/turtle';
import logger, { createBuildLoggerWithSecretsFilter } from './logger';
import sentry from './sentry';
import State from './state';
import { WebSocketServer } from './utils/WebSocketServer';

export const HANGING_WORKER_CHECK_TIMEOUT_MS = 5 * 60 * 1000;

export default class BuildService {
  private readonly _buildId: string;
  private startedProcessingBuild: boolean;
  private readonly state: State = new State();
  private ws: WebSocketServer<LauncherMessage.Message, WorkerMessage.Message> | null = null;
  private shouldCloseWorker = false;
  private logsCleanUp?: () => Promise<void>;
  private _startBuildTime?: number;
  private buildContext?: BuildContext<Job>;

  constructor() {
    this._buildId = config.buildId;
    this.startedProcessingBuild = false;
  }

  get startBuildTime(): number {
    if (!this._startBuildTime) {
      throw new Error('Call startBuild first!');
    }
    return this._startBuildTime;
  }

  get buildId(): string {
    return this._buildId;
  }

  get isConnected(): boolean {
    return !!this.ws;
  }

  get shouldClose(): boolean {
    return this.shouldCloseWorker;
  }

  private getHangingWorkerCheckTimeoutMs(): number {
    return HANGING_WORKER_CHECK_TIMEOUT_MS;
  }

  public setWS(ws: WebSocketServer | null): void {
    this.ws = ws;
  }

  public startBuild({
    job,
    projectId: _projectId,
    initiatingUserId: _initiatingUserId,
    metadata,
    ...rest
  }: LauncherMessage.Dispatch): void {
    if (this.startedProcessingBuild) {
      // the job has already been started
      return;
    }

    logger.level(job.loggerLevel ?? LoggerLevel.INFO);

    const projectId = job.appId ?? _projectId;
    const initiatingUserId = job.initiatingUserId ?? _initiatingUserId;

    const taskId = rest.jobType === 'jobRun' ? rest.jobRunId : rest.buildId;
    if (taskId !== this.buildId) {
      const mismatchMsg = `Launcher handling build with ID ${taskId} attempted to start build on worker assigned for handling build with ID ${this.buildId} (no action needed)`;
      logger.warn(mismatchMsg);
      sentry.capture(mismatchMsg);
      return;
    }

    this.startedProcessingBuild = true;
    this.state.buildStarted();
    this._startBuildTime = Date.now();

    this.startBuildInternal({ job, metadata, initiatingUserId, projectId });
  }

  public async finishError(err: errors.ExpoError, artifacts: Artifacts | null): Promise<void> {
    logger.error({ err }, 'Job finished with error');

    this.state.finish(Worker.Status.ERROR, {
      applicationArchiveName: artifacts?.APPLICATION_ARCHIVE ?? null,
      buildArtifactsName: artifacts?.BUILD_ARTIFACTS ?? null,
      expoError: err,
    });
    const isSocketClosed: boolean = !this.ws;
    // wait 5 seconds to make sure all logs are flushed
    await setTimeoutAsync(5 * 1000);
    await Datadog.flushAsync();
    await this.logsCleanUp?.();
    if (this.ws) {
      logger.info('Send build result - error');
      this.ws.send({
        type: WorkerMessage.MessageType.ERROR,
        applicationArchiveName: artifacts?.APPLICATION_ARCHIVE ?? null,
        buildArtifactsName: artifacts?.BUILD_ARTIFACTS ?? null,
        externalBuildError: err.toExternalExpoError(),
        internalErrorCode: err.trackingCode ?? err.errorCode,
      });
    }
    this.checkForHangingWorker(isSocketClosed);
  }

  public async finishSuccess(artifacts: Artifacts): Promise<void> {
    logger.info('Job finished successfully');
    this.state.finish(Worker.Status.SUCCESS, {
      applicationArchiveName: artifacts.APPLICATION_ARCHIVE ?? null,
      buildArtifactsName: artifacts.BUILD_ARTIFACTS ?? null,
    });
    const isSocketClosed: boolean = !this.ws;
    await Datadog.flushAsync();
    await this.logsCleanUp?.();
    if (this.ws) {
      logger.info('Send build result - success');
      this.ws.send({
        type: WorkerMessage.MessageType.SUCCESS,
        applicationArchiveName: artifacts.APPLICATION_ARCHIVE ?? null,
        buildArtifactsName: artifacts.BUILD_ARTIFACTS ?? null,
      });
    }
    this.checkForHangingWorker(isSocketClosed);
  }

  public async finishAbort({ reason }: LauncherMessage.BuildAbort): Promise<void> {
    const currentState = this.state.stateResponse();
    if ([Worker.Status.SUCCESS, Worker.Status.ERROR].includes(currentState.status)) {
      // Build has finished in the meantime before receiving ABORT message
      return;
    }

    this.state.setAbortReason(reason);
    const wasBuildCanceled = reason === LauncherMessage.AbortReason.CANCEL;
    logger.info('Job aborted - ' + wasBuildCanceled ? 'canceled by user' : 'build timed out');
    await this.maybeUploadXCodeLogs();
    this.state.finish(Worker.Status.ABORTED, {
      applicationArchiveName: null,
      buildArtifactsName: null,
    });

    if (
      wasBuildCanceled &&
      this.buildContext &&
      'mode' in this.buildContext.job &&
      ![BuildMode.CUSTOM, BuildMode.REPACK].includes(this.buildContext.job.mode)
    ) {
      const projectDir = this.buildContext.getReactNativeProjectDirectory();
      const packageJsonPath = path.join(projectDir, 'package.json');
      if (await fs.pathExists(packageJsonPath)) {
        try {
          await this.buildContext?.runBuildPhase(BuildPhase.ON_BUILD_CANCEL_HOOK, async () => {
            assert(this.buildContext);
            await runHookIfPresent(
              this.buildContext as BuildContext<BuildJob>,
              Hook.ON_BUILD_CANCEL
            );
          });
        } catch (err: any) {
          logger.warn({ err }, 'On cancel hook resulted in an error');
        }
      }
    }

    const isSocketClosed: boolean = !this.ws;
    await Datadog.flushAsync();
    await this.logsCleanUp?.();
    if (this.ws) {
      logger.info('Send build result - aborted');
      this.ws.send({
        type: WorkerMessage.MessageType.ABORTED,
        reason,
      });
    }
    this.checkForHangingWorker(isSocketClosed);
  }

  public async checkForHangingWorker(wasSocketClosedAtBuildFinish: boolean): Promise<void> {
    await setTimeoutAsync(this.getHangingWorkerCheckTimeoutMs());
    if (!this.shouldCloseWorker) {
      // after sending BuildSuccess/BuildError message, worker should receive close message, which would set shouldCloseWorker to true
      // if it's still false after 5 minutes it may mean that the communication failed and worker is hanging
      logger.info(
        'Worker still alive 5 minutes after sending BuildSuccess/BuildError message - notifying Sentry'
      );
      await this.reportHangingWorker(wasSocketClosedAtBuildFinish);
    }
  }

  public async reportHangingWorker(wasSocketClosedAtBuildFinish: boolean): Promise<void> {
    const hangingMsg =
      'Worker still alive 5 minutes after sending BuildSuccess/BuildError message - possibly hanging';
    logger.error(hangingMsg);
    sentry.capture(hangingMsg, {
      tags: {
        errorCode: 'WORKER_POSSIBLY_HANGING',
      },
      extras: {
        buildId: this.buildId,
        state: this.state.stateResponse().status,
        shouldCloseWorker: String(this.shouldCloseWorker),
        startBuildTime: String(this.startBuildTime),
        isSockedClosed: String(!this.ws),
        wasSocketClosedAtBuildFinish: String(wasSocketClosedAtBuildFinish),
      },
    });
  }

  public syncLauncherState({ buildId }: LauncherMessage.StateQuery): void {
    if (this.buildId !== buildId) {
      // should not happen (malicious or invalid connection)
    } else {
      const response = this.state.stateResponse();
      if (this.ws) {
        this.ws.send(response);
      }
    }
  }

  public closeWorker(): void {
    if (this.ws) {
      this.ws.close();
    }
    this.ws = null;
    this.shouldCloseWorker = true;
  }

  private async startBuildInternal({
    job,
    metadata,
    projectId,
    initiatingUserId,
  }: {
    job: Job;
    metadata: Metadata | undefined;
    projectId: string;
    initiatingUserId: string;
  }): Promise<void> {
    let warmSimulatorStop: Promise<void> | undefined;
    try {
      const {
        logger: buildLogger,
        addBuildLogMask,
        cleanUp,
        logBuffer,
      } = await createBuildLoggerWithSecretsFilter(job.secrets ?? {});
      this.logsCleanUp = cleanUp;

      const analytics = new Analytics(initiatingUserId, metadata?.trackingContext ?? {});
      const robotAccessToken = job.secrets?.robotAccessToken;
      // Resolves duplicate secrets like the build env does, so metrics and steps use one token.
      const deviceRunSessionToken = getDeviceRunSessionTokenFromEnvironmentSecrets(
        job.secrets?.environmentSecrets
      );
      const sandboxWorkerToken = getSandboxWorkerTokenFromEnvironmentSecrets(
        job.secrets?.environmentSecrets
      );
      if (!job.platform && deviceRunSessionToken) {
        // A device run session job reports metrics with its session token, which names the
        // session and its job run, so it does not need the account-wide robot access token.
        Datadog.setup({
          expoApiV2BaseUrl: config.wwwApiV2BaseUrl,
          deviceRunSessionToken,
          target: { kind: 'deviceRunSession' },
        });
      } else if (!job.platform && sandboxWorkerToken) {
        Datadog.setup({
          expoApiV2BaseUrl: config.wwwApiV2BaseUrl,
          sandboxWorkerToken,
          target: { kind: 'sandbox' },
        });
      } else if (robotAccessToken) {
        Datadog.setup({
          expoApiV2BaseUrl: config.wwwApiV2BaseUrl,
          robotAccessToken,
          // job.platform is set only for build jobs; for a jobRun, this.buildId is the
          // turtle-job-run id (verified by the jobType === 'jobRun' guard in startBuild()).
          target: job.platform
            ? { kind: 'build', turtleBuildId: this.buildId }
            : { kind: 'jobRun', turtleJobRunId: this.buildId },
        });
      }

      const { ctx, warmSimulatorStop: stopping } = await createBuildContext({
        job,
        logBuffer,
        analytics,
        metadata: metadata ?? {},
        projectId,
        buildId: this.buildId,
        buildLogger,
        addBuildLogMask,
      });
      warmSimulatorStop = stopping;
      this.buildContext = ctx;

      const artifacts = await build({
        ctx,
        buildId: this.buildId,
        analytics,
      });
      await this.finishSuccess(artifacts);
    } catch (error: any) {
      if (error instanceof WarmSimulatorCleanupTimeoutError && warmSimulatorStop) {
        // Reporting the result releases the VM. Let the existing stop finish its bounded wait.
        await warmSimulatorStop;
        if (this.state.stateResponse().abortReason || this.shouldCloseWorker) {
          return;
        }
      }
      const maybeArtifacts = (error.artifacts as Artifacts | undefined) ?? null;
      const err =
        error instanceof errors.ExpoError
          ? error
          : 'mode' in job && [BuildMode.CUSTOM, BuildMode.REPACK].includes(job.mode)
            ? new errors.UnknownCustomBuildError()
            : new errors.UnknownBuildError();
      const maybeRawError =
        error instanceof errors.ExpoError && error.cause instanceof Error ? error.cause : error;

      logger.error({ err: maybeRawError }, err.message);
      sentry.capture(err.message, maybeRawError, {
        tags: {
          ...(err.buildPhase ? { buildPhase: err.buildPhase } : {}),
          errorCode: err.trackingCode ?? err.errorCode,
          ...('type' in job ? { workflow: job.type } : {}),
        },
        extras: {
          buildId: this.buildId,
          ...(err.metadata ? { errorMetadata: err.metadata } : {}),
          ...(maybeRawError?.stdout ? { stdout: getLastNLines(100, maybeRawError.stdout) } : {}),
          ...(maybeRawError?.stderr ? { stderr: getLastNLines(100, maybeRawError.stderr) } : {}),
        },
      });

      await this.finishError(err, maybeArtifacts);
    }
  }

  private async maybeUploadXCodeLogs(): Promise<void> {
    if (this.buildContext?.job.platform === Platform.IOS) {
      await findAndUploadXcodeBuildLogsAsync(this.buildContext as BuildContext<Ios.Job>, {
        logger: this.buildContext.logger,
      });
    } else {
      logger.debug('Not uploading XCode logs for Android job');
    }
  }
}

function getLastNLines(numberOfLines: number, stream: string): string {
  const lines = stream.split('\n');
  if (lines.length <= numberOfLines) {
    return stream;
  } else {
    return lines.slice(lines.length - numberOfLines, lines.length).join('\n');
  }
}

export async function getExpoPackageVersionAsync(ctx: BuildContext<Job>): Promise<string> {
  const reactNativeProjectDirectory = ctx.getReactNativeProjectDirectory();
  const expoPackageJsonPathResult = await asyncResult(
    spawn('node', ['--print', "require.resolve('expo/package.json')"], {
      cwd: reactNativeProjectDirectory,
      env: ctx.env,
      stdio: 'pipe',
    })
  );
  if (!expoPackageJsonPathResult.ok) {
    throw new errors.UserError(
      'EAS_BUILD_EXPO_PACKAGE_VERSION_NOT_FOUND',
      'Cannot resolve the installed expo package version because require.resolve("expo/package.json") failed.',
      { cause: expoPackageJsonPathResult.reason }
    );
  }

  const expoPackageJsonPath = expoPackageJsonPathResult.value.stdout.toString().trim();
  const expoPackageJsonResult = await asyncResult(fs.readJson(expoPackageJsonPath));
  if (!expoPackageJsonResult.ok) {
    throw new errors.UserError(
      'EAS_BUILD_EXPO_PACKAGE_VERSION_READ_FAILED',
      'Cannot resolve the installed expo package version because expo/package.json could not be read.',
      { cause: expoPackageJsonResult.reason }
    );
  }

  const expoPackageVersion = expoPackageJsonResult.value.version;
  if (typeof expoPackageVersion !== 'string' || !semver.valid(expoPackageVersion)) {
    throw new errors.UserError(
      'EAS_BUILD_EXPO_PACKAGE_VERSION_INVALID',
      'Cannot resolve the installed expo package version because expo/package.json has an invalid version.'
    );
  }

  return expoPackageVersion;
}

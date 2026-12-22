import { ManageAndroid } from './ManageAndroid';
import { ManageIos } from './ManageIos';
import { Analytics } from '../../analytics/AnalyticsManager';
import { DynamicConfigContextFn } from '../../commandUtils/context/DynamicProjectConfigContextField';
import { ExpoGraphqlClient } from '../../commandUtils/context/contextUtils/createGraphqlClient';
import { selectPlatformWithExitOptionAsync } from '../../platform';
import { Actor } from '../../user/User';
import { Client } from '../../vcs/vcs';
import { CredentialsContextProjectInfo } from '../context';

export class SelectPlatform {
  constructor(
    public readonly actor: Actor,
    public readonly graphqlClient: ExpoGraphqlClient,
    public readonly vcsClient: Client,
    public readonly analytics: Analytics,
    public readonly projectInfo: CredentialsContextProjectInfo | null,
    public readonly getDynamicPrivateProjectConfigAsync: DynamicConfigContextFn,
    private readonly projectDir: string,
    private readonly flagPlatform?: string,
    private readonly flagProfile?: string
  ) {}

  async runAsync(): Promise<void> {
    const platform = await selectPlatformWithExitOptionAsync(this.flagPlatform);

    if (platform === 'ios') {
      await new ManageIos(this, this.projectDir, this.flagProfile).runAsync();
      return;
    }
    await new ManageAndroid(this, this.projectDir, this.flagProfile).runAsync();
  }
}

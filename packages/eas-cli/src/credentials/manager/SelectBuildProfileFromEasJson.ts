import { Platform } from '@expo/eas-build-job';
import { BuildProfile, EasJsonAccessor, EasJsonUtils } from '@expo/eas-json';

import Log from '../../log';
import { promptAsync } from '../../prompts';

export class SelectBuildProfileFromEasJson<T extends Platform> {
  private readonly easJsonAccessor: EasJsonAccessor;

  constructor(
    projectDir: string,
    private readonly platform: T,
    private readonly options: { profileName?: string; nonInteractive?: boolean } = {}
  ) {
    this.easJsonAccessor = EasJsonAccessor.fromProjectPath(projectDir);
  }

  async runAsync(): Promise<{ buildProfile: BuildProfile<T>; buildProfileName: string }> {
    const profileName = await this.getProfileNameFromEasConfigAsync();
    const easConfig = await EasJsonUtils.getBuildProfileAsync<T>(
      this.easJsonAccessor,
      this.platform,
      profileName
    );
    Log.succeed(`Using build profile: ${profileName}`);
    return { buildProfile: easConfig, buildProfileName: profileName };
  }

  async getProfileNameFromEasConfigAsync(): Promise<string> {
    const buildProfileNames = await EasJsonUtils.getBuildProfileNamesAsync(this.easJsonAccessor);
    if (buildProfileNames.length === 0) {
      throw new Error(
        'You need at least one build profile declared in eas.json. Go to https://docs.expo.dev/build/eas-json/ for more details'
      );
    } else if (this.options.profileName !== undefined) {
      return this.options.profileName;
    } else if (buildProfileNames.length === 1) {
      return buildProfileNames[0];
    } else if (this.options.nonInteractive) {
      throw new Error(
        `The --profile flag is required in non-interactive mode when eas.json has more than one build profile. Available profiles: [${buildProfileNames
          .map(profileName => `"${profileName}"`)
          .join(', ')}]`
      );
    }
    const { profileName } = await promptAsync({
      type: 'select',
      name: 'profileName',
      message: 'Which build profile do you want to configure?',
      choices: buildProfileNames.map(profileName => ({ value: profileName, title: profileName })),
    });
    return profileName;
  }
}

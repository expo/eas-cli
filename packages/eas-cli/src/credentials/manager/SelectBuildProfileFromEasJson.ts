import { Platform } from '@expo/eas-build-job';
import { BuildProfile, EasJsonAccessor, EasJsonUtils } from '@expo/eas-json';

import { EasCommandError } from '../../commandUtils/errors';
import Log from '../../log';
import { promptAsync } from '../../prompts';

export class SelectBuildProfileFromEasJson<T extends Platform> {
  private readonly easJsonAccessor: EasJsonAccessor;

  constructor(
    projectDir: string,
    private readonly platform: T,
    private readonly options: { profileNameFromFlag?: string; nonInteractive?: boolean } = {}
  ) {
    this.easJsonAccessor = EasJsonAccessor.fromProjectPath(projectDir);
  }

  async runAsync(): Promise<{ buildProfile: BuildProfile<T>; buildProfileName: string }> {
    const buildProfileName =
      this.options.profileNameFromFlag ?? (await this.getProfileNameFromEasConfigAsync());
    const buildProfile = await EasJsonUtils.getBuildProfileAsync<T>(
      this.easJsonAccessor,
      this.platform,
      buildProfileName
    );
    Log.succeed(`Using build profile: ${buildProfileName}`);
    return { buildProfile, buildProfileName };
  }

  private async getProfileNameFromEasConfigAsync(): Promise<string> {
    const buildProfileNames = await EasJsonUtils.getBuildProfileNamesAsync(this.easJsonAccessor);
    if (buildProfileNames.length === 0) {
      throw new Error(
        'You need at least one iOS build profile declared in eas.json. Go to https://docs.expo.dev/build/eas-json/ for more details'
      );
    } else if (buildProfileNames.length === 1) {
      return buildProfileNames[0];
    }
    if (this.options.nonInteractive) {
      throw new EasCommandError(
        `--profile is required in non-interactive mode if eas.json has more than one build profile. Available profiles: ${buildProfileNames.join(', ')}.`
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

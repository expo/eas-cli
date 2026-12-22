import { Flags } from '@oclif/core';

import CredentialsCommand from '../../credentials/CredentialsCommand';

export default class Credentials extends CredentialsCommand {
  static override description = 'manage credentials';

  static override flags = {
    platform: Flags.option({ char: 'p', options: ['android', 'ios'] as const })(),
  };

  async runAsync(): Promise<void> {
    const { flags } = await this.parse(Credentials);
    await this.openMenuAsync(flags.platform);
  }
}

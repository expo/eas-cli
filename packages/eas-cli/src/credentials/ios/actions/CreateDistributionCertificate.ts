import { provideOrGenerateDistributionCertificateAsync } from './DistributionCertificateUtils';
import { EasCommandError } from '../../../commandUtils/errors';
import { AccountFragment } from '../../../graphql/generated';
import Log from '../../../log';
import { CredentialsContext } from '../../context';
import { AppleDistributionCertificateMutationResult } from '../api/graphql/mutations/AppleDistributionCertificateMutation';
import { DistributionCertificate } from '../appstore/Credentials.types';

export class CreateDistributionCertificate {
  constructor(private readonly account: AccountFragment) {}

  public async runAsync(
    ctx: CredentialsContext
  ): Promise<AppleDistributionCertificateMutationResult> {
    const distCert = await provideOrGenerateDistributionCertificateAsync(ctx);
    const result = await ctx.ios.createDistributionCertificateAsync(
      ctx.graphqlClient,
      this.account,
      distCert
    );
    Log.succeed('Created distribution certificate');
    return result;
  }

  /** Uploads an existing certificate. Does not ask, and does not log in to Apple. */
  public async runWithDistributionCertificateAsync(
    ctx: CredentialsContext,
    distCert: DistributionCertificate
  ): Promise<AppleDistributionCertificateMutationResult> {
    const serialNumber = distCert.distCertSerialNumber;
    const existingDistCerts = await ctx.ios.getDistributionCertificatesForAccountAsync(
      ctx.graphqlClient,
      this.account
    );
    if (existingDistCerts.some(existing => existing.serialNumber === serialNumber)) {
      throw new EasCommandError(
        `The account ${this.account.name} already has the distribution certificate ${serialNumber} on EAS. To use it, run eas credentials:ios:distribution-certificate:set ${serialNumber}`
      );
    }
    return await ctx.ios.createDistributionCertificateAsync(
      ctx.graphqlClient,
      this.account,
      distCert
    );
  }
}

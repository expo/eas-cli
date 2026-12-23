import { SetUpAdhocProvisioningProfile } from './SetUpAdhocProvisioningProfile';
import { SetUpProvisioningProfile } from './SetUpProvisioningProfile';
import {
  AppleDistributionCertificateFragment,
  IosAppBuildCredentialsFragment,
  IosDistributionType,
} from '../../../graphql/generated';
import Log from '../../../log';
import { CredentialsContext } from '../../context';
import { AppLookupParams } from '../api/graphql/types/AppLookupParams';
import { Target } from '../types';

/** Assigns the certificate to the target, together with a provisioning profile for it. */
export class AssignDistributionCertificate {
  constructor(
    private readonly app: AppLookupParams,
    private readonly target: Target,
    private readonly distributionType: IosDistributionType
  ) {}

  public async runAsync(
    ctx: CredentialsContext,
    distCert: AppleDistributionCertificateFragment
  ): Promise<IosAppBuildCredentialsFragment> {
    Log.log(`Setting up ${this.app.projectName} to use Distribution Certificate`);
    Log.log(`Creating provisioning profile...`);
    if (this.distributionType === IosDistributionType.AdHoc) {
      return await new SetUpAdhocProvisioningProfile({
        app: this.app,
        target: this.target,
      }).runWithDistributionCertificateAsync(ctx, distCert);
    } else {
      return await new SetUpProvisioningProfile(
        this.app,
        this.target,
        this.distributionType
      ).createAndAssignProfileAsync(ctx, distCert);
    }
  }
}

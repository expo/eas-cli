import { selectDistributionCertificateWithDependenciesAsync } from './DistributionCertificateUtils';
import { RemoveProvisioningProfiles } from './RemoveProvisioningProfile';
import { EasCommandError } from '../../../commandUtils/errors';
import {
  AccountFragment,
  AppleDistributionCertificateFragment,
  AppleProvisioningProfileIdentifiersFragment,
} from '../../../graphql/generated';
import Log from '../../../log';
import { confirmAsync } from '../../../prompts';
import { CredentialsContext } from '../../context';
import { AppLookupParams } from '../api/graphql/types/AppLookupParams';

export class SelectAndRemoveDistributionCertificate {
  constructor(private readonly account: AccountFragment) {}

  async runAsync(ctx: CredentialsContext): Promise<void> {
    const selected = await selectDistributionCertificateWithDependenciesAsync(ctx, this.account);
    if (selected) {
      await new RemoveDistributionCertificate(this.account, [selected]).runAsync(ctx);
      Log.succeed('Removed distribution certificate');
      Log.newLine();
    }
  }
}

export class RemoveDistributionCertificate {
  constructor(
    private readonly account: AccountFragment,
    /** More than one only if EAS has the same certificate more than once. */
    private readonly distributionCertificates: AppleDistributionCertificateFragment[],
    private readonly options: { revoke?: boolean; confirmIfUnused?: boolean } = {}
  ) {}

  /** Returns false if the user cancels. */
  public async runAsync(ctx: CredentialsContext): Promise<boolean> {
    const apps = this.distributionCertificates.flatMap(({ iosAppBuildCredentialsList }) =>
      iosAppBuildCredentialsList.map(buildCredentials => buildCredentials.iosAppCredentials.app)
    );
    if (!ctx.nonInteractive && (apps.length !== 0 || this.options.confirmIfUnused)) {
      // iosAppBuildCredentialsList is capped at 20 on www
      const appFullNames = apps
        .map(app => app.fullName)
        .slice(0, 19)
        .join(',');
      const andMaybeMore = apps.length > 19 ? ' (and more)' : '';

      const confirm = await confirmAsync({
        message:
          apps.length !== 0
            ? `You are removing certificate used by ${appFullNames}${andMaybeMore}. Do you want to continue?`
            : `Delete the distribution certificate ${this.distributionCertificates[0].serialNumber}?`,
      });
      if (!confirm) {
        Log.log('Aborting');
        return false;
      }
    }

    if (this.options.revoke) {
      await this.revokeAsync(ctx);
    }

    Log.log('Removing Distribution Certificate');
    for (const { id } of this.distributionCertificates) {
      await ctx.ios.deleteDistributionCertificateAsync(ctx.graphqlClient, id);
    }

    const { developerPortalIdentifier } = this.distributionCertificates[0];
    if (developerPortalIdentifier && !this.options.revoke) {
      let shouldRevoke = false;
      if (!ctx.nonInteractive) {
        shouldRevoke = await confirmAsync({
          message: `Do you also want to revoke this Distribution Certificate on Apple Developer Portal?`,
        });
      } else if (ctx.nonInteractive) {
        Log.log('Skipping certificate revocation on the Apple Developer Portal.');
      }
      if (shouldRevoke) {
        await ctx.appStore.revokeDistributionCertificateAsync([developerPortalIdentifier]);
      }
    }

    await this.removeInvalidProvisioningProfilesAsync(ctx);
    return true;
  }

  /** Finds the certificate by serial number, because EAS has no Apple ID of an uploaded certificate. */
  private async revokeAsync(ctx: CredentialsContext): Promise<void> {
    const { serialNumber } = this.distributionCertificates[0];
    const { team } = await ctx.appStore.ensureAuthenticatedAsync();
    const certificateFromApple = (await ctx.appStore.listDistributionCertificatesAsync()).find(
      certificate => certificate.serialNumber === serialNumber
    );
    if (!certificateFromApple) {
      throw new EasCommandError(
        `The Apple team ${team.id} has no distribution certificate with the serial number "${serialNumber}". Nothing was deleted. To delete the certificate only from EAS, do not use --revoke.`
      );
    }
    await ctx.appStore.revokeDistributionCertificateAsync([certificateFromApple.id]);
  }

  private async removeInvalidProvisioningProfilesAsync(ctx: CredentialsContext): Promise<void> {
    const buildCredentialsList = this.distributionCertificates.flatMap(
      ({ iosAppBuildCredentialsList }) => iosAppBuildCredentialsList
    );
    const appsWithProfilesToRemove: AppLookupParams[] = [];
    const profilesToRemove: AppleProvisioningProfileIdentifiersFragment[] = [];
    for (const buildCredentials of buildCredentialsList) {
      const projectName = buildCredentials.iosAppCredentials.app.slug;
      const { bundleIdentifier } = buildCredentials.iosAppCredentials.appleAppIdentifier;
      const appLookupParams = { account: this.account, projectName, bundleIdentifier };
      const maybeProvisioningProfile = buildCredentials.provisioningProfile;
      if (maybeProvisioningProfile) {
        appsWithProfilesToRemove.push(appLookupParams);
        profilesToRemove.push(maybeProvisioningProfile);
      }
    }
    await new RemoveProvisioningProfiles(appsWithProfilesToRemove, profilesToRemove).runAsync(ctx);
  }
}

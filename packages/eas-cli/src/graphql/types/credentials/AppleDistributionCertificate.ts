import { print } from 'graphql';
import gql from 'graphql-tag';

import { AppleAppIdentifierFragmentNode } from './AppleAppIdentifier';
import { AppleProvisioningProfileIdentifiersFragmentNode } from './AppleProvisioningProfile';
import { AppleTeamFragmentNode } from './AppleTeam';
import { AppFragmentNode } from '../App';

export const AppleDistributionCertificateFragmentNode = gql`
  fragment AppleDistributionCertificateFragment on AppleDistributionCertificate {
    id
    certificateP12
    certificatePassword
    serialNumber
    developerPortalIdentifier
    validityNotBefore
    validityNotAfter
    revokedAt
    revocationReason
    updatedAt
    appleTeam {
      id
      ...AppleTeamFragment
    }
    iosAppBuildCredentialsList {
      id
      iosAppCredentials {
        id
        app {
          id
          ...AppFragment
        }
        appleAppIdentifier {
          id
          ...AppleAppIdentifierFragment
        }
      }
      provisioningProfile {
        id
        ...AppleProvisioningProfileIdentifiersFragment
      }
    }
  }
  ${print(AppleTeamFragmentNode)}
  ${print(AppFragmentNode)}
  ${print(AppleAppIdentifierFragmentNode)}
  ${print(AppleProvisioningProfileIdentifiersFragmentNode)}
`;

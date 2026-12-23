import { updateAndroidAppCredentialsAsync } from './api/GraphqlClient';
import { CommonAndroidAppCredentialsFragment } from '../../graphql/generated';

/** What an app uses a Google Service Account Key for, and the fields that read and set this key. */
export const googleServiceAccountKeyPurposes = {
  submissions: {
    field: 'googleServiceAccountKeyForSubmissions',
    inputField: 'googleServiceAccountKeyForSubmissionsId',
  },
  'fcm-v1': {
    field: 'googleServiceAccountKeyForFcmV1',
    inputField: 'googleServiceAccountKeyForFcmV1Id',
  },
} as const satisfies Record<
  string,
  {
    field: keyof CommonAndroidAppCredentialsFragment;
    inputField: keyof Parameters<typeof updateAndroidAppCredentialsAsync>[2];
  }
>;

export type GoogleServiceAccountKeyPurpose = keyof typeof googleServiceAccountKeyPurposes;

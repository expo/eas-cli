import { FakeEasResource } from './fakeEasServer';

/** The submissions on the fake EAS servers. */
export class FakeSubmissions implements FakeEasResource {
  /** The ID of the key that each submission uses. */
  public readonly keyIds: string[] = [];

  public readonly operations: FakeEasResource['operations'] = {
    StatuspageServiceByServiceNamesQuery: () => ({ statuspageService: { byServiceNames: [] } }),
    CreateAndroidSubmissionMutation: ({ config }) => {
      this.keyIds.push(config.googleServiceAccountKeyId);
      const submission = {
        id: 'submission-id',
        app: { slug: 'testApp', ownerAccount: { name: 'jester' } },
      };
      return { submission: { createAndroidSubmission: { submission } } };
    },
  };
}

import fs from 'fs';
import path from 'path';

import { EAS_CLI_BUNDLE_DIR } from '../easCliBundle';

jest.unmock('fs');

const REPO_ROOT = path.join(__dirname, '../../../..');

function readJson(filePath: string): any {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

describe('eas-cli bundle', () => {
  it('bundles the eas-cli versions from cli-versions.json', () => {
    const versions = readJson(path.join(REPO_ROOT, 'cli-versions.json'));
    const { dependencies } = readJson(path.join(EAS_CLI_BUNDLE_DIR, 'package.json'));

    expect(dependencies).toEqual({
      'eas-cli-production': `npm:eas-cli@${versions.PRODUCTION}`,
      'eas-cli-staging': `npm:eas-cli@${versions.STAGING}`,
    });
  });
});

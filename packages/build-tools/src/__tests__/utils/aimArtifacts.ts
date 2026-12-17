import { createHash } from 'node:crypto';

import type { AimArtifacts } from '../../steps/utils/aim/artifacts';

export const testAimArtifacts: AimArtifacts = {
  runtime: { url: 'https://example.test/runtime.tar.gz', bytes: 7 },
  image: { url: 'https://example.test/image.dmg', bytes: 5 },
};

export const testGuardedAimArtifacts: AimArtifacts = {
  ...testAimArtifacts,
  runtime: {
    ...testAimArtifacts.runtime,
    sha256: createHash('sha256').update('runtime').digest('hex'),
  },
};

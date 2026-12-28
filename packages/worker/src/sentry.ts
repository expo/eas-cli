import { Sentry } from '@expo/build-tools';

import config from './config';
import { maskJobSecrets } from './logger';

Sentry.setup({
  // SENTRY_DSN defaults to '' in config; coerce to null so Sentry.setup skips SDK init.
  dsn: config.sentry.dsn || null,
  environment: config.env,
  tags: {
    service: `worker:${process.platform}`,
  },
  maskSecrets: maskJobSecrets,
});

export default Sentry;

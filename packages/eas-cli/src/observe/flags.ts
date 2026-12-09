import { Flags } from '@oclif/core';

import { ObserveAttributeFilter, parseObserveAttributeFilterAsync } from './attributeFilters';
import { allowedPlatformFlagValues } from './platforms';

// Repeatable key=value filter. Each command gives its own description.
export const observeAttributeFlag = Flags.custom<ObserveAttributeFilter>({
  multiple: true,
  parse: parseObserveAttributeFilterAsync,
});

export const ObservePlatformFlag = {
  platform: Flags.option({
    description: 'Filter by platform ("apple" covers iOS, iPadOS, tvOS, and macOS)',
    options: allowedPlatformFlagValues,
  })(),
};

export const ObserveEnvironmentFlag = {
  environment: Flags.string({
    description: 'Filter by environment (e.g. production, development)',
  }),
};

export const ObserveTimeRangeFlags = {
  start: Flags.string({
    description: 'Start of time range (ISO date)',
    exclusive: ['days'],
  }),
  end: Flags.string({
    description: 'End of time range (ISO date)',
    exclusive: ['days'],
  }),
  days: Flags.integer({
    description: 'Show results from the last N days (mutually exclusive with --start/--end)',
    min: 1,
    exclusive: ['start', 'end'],
  }),
};

export const ObserveAfterFlag = {
  after: Flags.string({
    description:
      'Cursor for pagination. Use the endCursor from a previous query to fetch the next page.',
  }),
};

export const ObserveAppVersionFlag = {
  'app-version': Flags.string({
    description: 'Filter by app version',
  }),
};

export const ObserveUpdateIdFlag = {
  'update-id': Flags.string({
    description: 'Filter by EAS update ID',
  }),
};

export const ObserveBuildNumberFlag = {
  'build-number': Flags.string({
    description: 'Filter by app build number',
  }),
};

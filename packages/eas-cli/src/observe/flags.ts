import { Flags, Interfaces } from '@oclif/core';

import {
  MAX_OBSERVE_ATTRIBUTE_FILTERS,
  ObserveAttributeFilter,
  parseObserveAttributeFilterAsync,
} from './attributeFilters';
import { allowedPlatformFlagValues } from './platforms';

const repeatableAttributeFlag = Flags.custom<ObserveAttributeFilter>({
  multiple: true,
});

export function observeAttributeFlag({
  subject,
  details,
  aliases,
  flagName = '--attribute',
}: {
  subject: string;
  details?: string;
  aliases?: string[];
  flagName?: string;
}): Interfaces.OptionFlag<ObserveAttributeFilter[] | undefined> {
  const description = `Filter by ${subject} (key=value, exact match). Repeat up to ${MAX_OBSERVE_ATTRIBUTE_FILTERS} times to require all (each key may be used once).`;
  return repeatableAttributeFlag({
    description: details ? `${description} ${details}` : description,
    aliases,
    parse: input => parseObserveAttributeFilterAsync(input, flagName),
  });
}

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

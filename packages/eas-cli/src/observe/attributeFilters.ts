// The API rejects more filters than this on errors, spans, and events.
export const MAX_OBSERVE_ATTRIBUTE_FILTERS = 5;

// Same shape as the error, span, and event filter inputs in the GraphQL API.
export interface ObserveAttributeFilter {
  key: string;
  value: string;
}

// Split on the first "=" so values may contain "=".
export async function parseObserveAttributeFilterAsync(
  input: string,
  flagName: string
): Promise<ObserveAttributeFilter> {
  const separatorIndex = input.indexOf('=');
  if (separatorIndex <= 0) {
    throw new Error(`Invalid ${flagName} filter "${input}". Expected key=value format.`);
  }
  const value = input.slice(separatorIndex + 1);
  // The span API matches an empty value against spans without the key, so empty values are rejected everywhere.
  if (!value) {
    throw new Error(`Invalid ${flagName} filter "${input}". The value cannot be empty.`);
  }
  return { key: input.slice(0, separatorIndex), value };
}

// Filters are combined with AND, so two values for one key never match.
export function assertValidObserveAttributeFilters(
  filters: ObserveAttributeFilter[] | undefined,
  flagName: string
): void {
  if (!filters) {
    return;
  }
  if (filters.length > MAX_OBSERVE_ATTRIBUTE_FILTERS) {
    throw new Error(
      `${flagName} can be used up to ${MAX_OBSERVE_ATTRIBUTE_FILTERS} times, but got ${filters.length}.`
    );
  }
  const keys = filters.map(filter => filter.key);
  const repeatedKey = keys.find((key, index) => keys.indexOf(key) !== index);
  if (repeatedKey) {
    throw new Error(
      `${flagName} key "${repeatedKey}" is used more than once. Each key can be filtered by only one value.`
    );
  }
}

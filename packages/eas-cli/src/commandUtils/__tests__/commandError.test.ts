import { CombinedError } from '@urql/core';

import { describeCommandError } from '../commandError';

it('keeps the outer context and reads permission metadata through nested causes', () => {
  const cause = new CombinedError({
    graphQLErrors: [
      { message: 'Access denied', extensions: { errorCode: 'UNAUTHORIZED', requestId: 'fixture' } },
    ],
  });
  const error = new Error('Workflow revision lookup failed', {
    cause: new Error('API request failed', { cause }),
  });
  expect(describeCommandError(error, 'workflow:run').error).toEqual({
    message: error.message,
    errorCode: 'EAS_PERMISSION_DENIED',
    requestId: 'fixture',
  });
});

it('handles a circular cause chain', () => {
  const error = new Error('Build request failed');
  error.cause = error;
  expect(describeCommandError(error, 'build').error.message).toBe(error.message);
});

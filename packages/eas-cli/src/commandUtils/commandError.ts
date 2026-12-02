import { Errors } from '@oclif/core';
import { CombinedError } from '@urql/core';
import chalk from 'chalk';
import { GraphQLError } from 'graphql/error';

import { EasCommandError } from './errors';
import { link } from '../log';
import type { JsonErrorOutput } from '../utils/json';

function formatGraphQLError(graphQLError: GraphQLError): string {
  const messageLine = graphQLError.message.replace('[GraphQL] ', '');
  const requestIdLine = graphQLError.extensions?.requestId
    ? `\nRequest ID: ${graphQLError.extensions.requestId}`
    : '';

  const defaultMsg = `${messageLine}${requestIdLine}`;

  if (graphQLError.extensions?.errorCode === 'UNAUTHORIZED_ERROR') {
    if (defaultMsg.includes('ScopedAccountActorViewerContext')) {
      if (process.env.EAS_BUILD) {
        // We're within an EAS job, authenticated with our minted scoped account actor access token.
        // There's a chance that this operation should be allowed, so we want to provide a way for the user to report this to us.
        return `${chalk.bold(
          `You don't have the required permissions to perform this operation.`
        )}\n\nWe are in the process of migrating EAS to a more granular permissioning system. If you believe what you're doing is a legitimate operation you should be able to perform, report this to us at ${link(
          'https://expo.dev/contact'
        )}\n\nOriginal error message: ${defaultMsg}`;
      } else {
        // We're not in EAS, authenticated with a scoped account actor access token.
        return `${chalk.bold(
          `You don't have the required permissions to perform this operation.`
        )}\n\nThis can sometimes happen if you are logged in as incorrect user or if the permissions granted during authentication are insufficient to perform the operation.\nRun ${chalk.bold(
          'eas whoami'
        )} to check the user you are logged in as and your permission grant.\nRun ${chalk.bold(
          'eas login'
        )} to change the user or permission grant.\n\nOriginal error message: ${defaultMsg}`;
      }
    }

    return `${chalk.bold(
      `You don't have the required permissions to perform this operation.`
    )}\n\nThis can sometimes happen if you are logged in as incorrect user.\nRun ${chalk.bold(
      'eas whoami'
    )} to check the user you are logged in as.\nRun ${chalk.bold(
      'eas login'
    )} to change users.\n\nOriginal error message: ${defaultMsg}`;
  }

  return defaultMsg;
}

export function isPermissionDenied(
  graphQLErrors: readonly GraphQLError[],
  networkError?: Error
): boolean {
  return (
    !networkError &&
    graphQLErrors.length > 0 &&
    graphQLErrors.every(
      ({ extensions }) =>
        extensions?.errorCode === 'UNAUTHORIZED_ERROR' || extensions?.errorCode === 'UNAUTHORIZED'
    )
  );
}

export function describeCommandError(
  err: Error,
  commandId: string
): { summary: string; error: JsonErrorOutput } {
  const summary = `${commandId} command failed.`;
  if (err instanceof CombinedError) {
    const messages = err.graphQLErrors.map(formatGraphQLError);
    if (err.networkError) {
      messages.push(err.networkError.message);
    }
    const requestId = err.graphQLErrors[0]?.extensions?.requestId;
    return {
      summary: 'GraphQL request failed.',
      error: {
        message: messages.join('\n') || err.message,
        errorCode: isPermissionDenied(err.graphQLErrors, err.networkError)
          ? 'EAS_PERMISSION_DENIED'
          : undefined,
        requestId: typeof requestId === 'string' ? requestId : undefined,
      },
    };
  }
  if (err instanceof Errors.ExitError) {
    return { summary, error: { message: summary } };
  }
  return {
    summary,
    error: {
      ...(err instanceof EasCommandError ? err.details : undefined),
      message: err.message || summary,
      errorCode: err instanceof Errors.CLIError ? err.code : undefined,
    },
  };
}

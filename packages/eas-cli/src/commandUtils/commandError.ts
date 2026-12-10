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

  if (graphQLError.extensions?.errorCode !== 'UNAUTHORIZED_ERROR') {
    return defaultMsg;
  }
  if (defaultMsg.includes('ScopedAccountActorViewerContext')) {
    if (process.env.EAS_BUILD) {
      return `${chalk.bold(
        `You don't have the required permissions to perform this operation.`
      )}\n\nWe are in the process of migrating EAS to a more granular permissioning system. If you believe what you're doing is a legitimate operation you should be able to perform, report this to us at ${link(
        'https://expo.dev/contact'
      )}\n\nOriginal error message: ${defaultMsg}`;
    }

    return `${chalk.bold(
      `You don't have the required permissions to perform this operation.`
    )}\n\nThis can sometimes happen if you are logged in as incorrect user or if the permissions granted during authentication are insufficient to perform the operation.\nRun ${chalk.bold(
      'eas whoami'
    )} to check the user you are logged in as and your permission grant.\nRun ${chalk.bold(
      'eas login'
    )} to change the user or permission grant.\n\nOriginal error message: ${defaultMsg}`;
  }

  return `${chalk.bold(
    `You don't have the required permissions to perform this operation.`
  )}\n\nThis can sometimes happen if you are logged in as incorrect user.\nRun ${chalk.bold(
    'eas whoami'
  )} to check the user you are logged in as.\nRun ${chalk.bold(
    'eas login'
  )} to change users.\n\nOriginal error message: ${defaultMsg}`;
}

export function isPermissionErrorCode(code: unknown): boolean {
  return code === 'UNAUTHORIZED_ERROR' || code === 'UNAUTHORIZED';
}

export function isPermissionDenied(
  graphQLErrors: readonly GraphQLError[],
  networkError?: Error
): boolean {
  return (
    !networkError &&
    graphQLErrors.length > 0 &&
    graphQLErrors.every(({ extensions }) => isPermissionErrorCode(extensions?.errorCode))
  );
}

function findGraphQLError(error: Error): CombinedError | undefined {
  const seen = new Set<Error>();
  let current: unknown = error;
  while (current instanceof Error && !seen.has(current)) {
    if (current instanceof CombinedError) {
      return current;
    }
    seen.add(current);
    current = current.cause;
  }
  return undefined;
}

export function describeCommandError(
  err: Error,
  commandId: string
): { summary: string; error: JsonErrorOutput } {
  const summary = `${commandId} command failed.`;
  const graphQLError = findGraphQLError(err);
  const requestId = graphQLError?.graphQLErrors[0]?.extensions?.requestId;
  const metadata = {
    errorCode:
      graphQLError && isPermissionDenied(graphQLError.graphQLErrors, graphQLError.networkError)
        ? 'EAS_PERMISSION_DENIED'
        : undefined,
    requestId: typeof requestId === 'string' ? requestId : undefined,
  };
  if (err instanceof CombinedError) {
    const messages = err.graphQLErrors.map(formatGraphQLError);
    if (err.networkError) {
      messages.push(err.networkError.message);
    }
    return {
      summary: 'GraphQL request failed.',
      error: { ...metadata, message: messages.join('\n') || err.message },
    };
  }
  if (err instanceof Errors.ExitError) {
    return { summary, error: { message: summary } };
  }
  return {
    summary,
    error: {
      ...metadata,
      ...(err instanceof EasCommandError ? err.details : undefined),
      message: err.message || summary,
      errorCode:
        err instanceof Errors.CLIError ? (err.code ?? metadata.errorCode) : metadata.errorCode,
    },
  };
}

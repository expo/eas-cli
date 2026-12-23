import { CombinedError } from '@urql/core';
import { DocumentNode, GraphQLError, OperationDefinitionNode } from 'graphql';

import { jester, testAppQueryByIdResponse } from '../../credentials/__tests__/fixtures-constants';

/**
 * One kind of record on the EAS servers: its state, and the operations that read or change it. An
 * operation throws a `GraphQLError` to refuse a request.
 */
export interface FakeEasResource {
  operations: Record<string, (variables: any) => object>;
}

interface FailureOptions {
  /** The number of times that the operation fails. The default is each time. */
  times?: number;
  /** Selects the requests that fail by their variables. The default is each request. */
  when?: (variables: any) => boolean;
}

/** Stands for the EAS servers. It has one user, one app, and the resources that a test gives it. */
export class FakeEasServer {
  public app = testAppQueryByIdResponse;
  /** The EAS environment variables of the app, by environment. */
  public readonly environmentVariables: Record<string, Record<string, string>> = {};
  private readonly operations: FakeEasResource['operations'];
  private readonly failures: Record<string, Required<FailureOptions>> = {};

  constructor(...resources: FakeEasResource[]) {
    this.operations = Object.assign(
      {
        CurrentUser: () => ({ meActor: jester }),
        AppByIdQuery: () => ({ app: { byId: this.app } }),
        AppByFullNameQuery: () => ({ app: { byFullName: this.app } }),
        EnvironmentVariablesIncludingSensitiveByAppId: ({ environment }: any) => {
          const variables = Object.entries(this.environmentVariables[environment] ?? {});
          const environmentVariablesIncludingSensitive = variables.map(([name, value]) => ({
            name,
            value,
          }));
          return { app: { byId: { environmentVariablesIncludingSensitive } } };
        },
      },
      ...resources.map(({ operations }) => operations)
    );
  }

  /** Makes an operation fail with a server error. */
  public failOn(
    operationName: string,
    { times = Infinity, when = () => true }: FailureOptions = {}
  ): void {
    this.failures[operationName] = { times, when };
  }

  /**
   * A new client, for 1 run of a command. It answers a repeated query from its cache. A successful
   * mutation empties the cache. The real client removes only the queries with a matching record type.
   */
  public get graphqlClient(): object {
    const cache = new Map<string, object>();
    return {
      query: (document: DocumentNode, variables: object, context?: { requestPolicy?: string }) => ({
        toPromise: async () => {
          const key = JSON.stringify([getOperationName(document), variables]);
          if (!cache.has(key) || context?.requestPolicy === 'network-only') {
            const result = this.execute(document, variables);
            if (result.error) {
              return result;
            }
            cache.set(key, result);
          }
          return structuredClone(cache.get(key));
        },
      }),
      mutation: (document: DocumentNode, variables: object) => ({
        toPromise: async () => {
          const result = this.execute(document, variables);
          if (!result.error) {
            cache.clear();
          }
          return result;
        },
      }),
    };
  }

  private execute(
    document: DocumentNode,
    variables: object
  ): { data?: object; error?: CombinedError } {
    const name = getOperationName(document);
    const operation = this.operations[name];
    if (!operation) {
      throw new Error(`The fake EAS server does not support ${name}`);
    }
    const failure = this.failures[name];
    if (failure?.times > 0 && failure.when(variables)) {
      failure.times--;
      return { error: new CombinedError({ graphQLErrors: ['EAS server error'] }) };
    }
    try {
      return { data: structuredClone(operation(variables)) };
    } catch (error) {
      if (error instanceof GraphQLError) {
        return { error: new CombinedError({ graphQLErrors: [error] }) };
      }
      throw error;
    }
  }
}

function getOperationName({ definitions }: DocumentNode): string {
  return definitions.find(
    (definition): definition is OperationDefinitionNode => definition.kind === 'OperationDefinition'
  )!.name!.value;
}

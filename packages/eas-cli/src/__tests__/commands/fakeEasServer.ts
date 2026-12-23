import { CombinedError } from '@urql/core';
import { DocumentNode, OperationDefinitionNode } from 'graphql';

import { jester, testAppQueryByIdResponse } from '../../credentials/__tests__/fixtures-constants';

/** One kind of record on the EAS servers: its state, and the operations that read or change it. */
export interface FakeEasResource {
  operations: Record<string, (variables: any) => object>;
}

/** Stands for the EAS servers. It has one user, one app, and the resources that a test gives it. */
export class FakeEasServer {
  public app = testAppQueryByIdResponse;
  /** The EAS environment variables of the app, by environment. */
  public readonly environmentVariables: Record<string, Record<string, string>> = {};
  private readonly operations: FakeEasResource['operations'];
  private readonly failingOperations = new Set<string>();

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

  public failOn(operationName: string): void {
    this.failingOperations.add(operationName);
  }

  public readonly graphqlClient = {
    query: (document: DocumentNode, variables: object) => this.execute(document, variables),
    mutation: (document: DocumentNode, variables: object) => this.execute(document, variables),
  };

  private execute(document: DocumentNode, variables: object): { toPromise: () => Promise<object> } {
    const { name } = document.definitions.find(
      (definition): definition is OperationDefinitionNode =>
        definition.kind === 'OperationDefinition'
    )!;
    return {
      toPromise: async () => {
        const operation = this.operations[name!.value];
        if (!operation) {
          throw new Error(`The fake EAS server does not support ${name!.value}`);
        }
        if (this.failingOperations.has(name!.value)) {
          return { error: new CombinedError({ graphQLErrors: ['EAS server error'] }) };
        }
        return { data: structuredClone(operation(variables)) };
      },
    };
  }
}

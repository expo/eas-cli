import { InvalidEasJsonError, MissingEasJsonError } from '@expo/eas-json/build/errors';
import { CombinedError } from '@urql/core';
import { promises as fs } from 'fs';
import path from 'path';
import addFormats from 'ajv-formats';
import * as YAML from 'yaml';

import { validateWorkflowLocalCompositeFunctionsAsync } from './compositeFunctions';
import { buildProfileNamesFromProjectAsync } from './buildProfileUtils';
import { getExpoApiWorkflowSchemaURL } from '../../api';
import { WorkflowRevisionMutation } from '../../graphql/mutations/WorkflowRevisionMutation';
import Log from '../../log';
import { createValidator, getReadableErrors } from '../../metadata/utils/ajv';
import { WorkflowFile } from '../../utils/workflowFile';
import { ExpoGraphqlClient } from '../context/contextUtils/createGraphqlClient';
import { parsedYamlFromWorkflowContents } from './parse';

const jobTypesWithBuildProfile = new Set(['build', 'repack']);
const validateUri = addFormats.get('uri') as (value: string) => boolean;

const stringIsInterpolated = (value: string): boolean => {
  return value.includes('${{') && value.includes('}}');
};

export async function validateWorkflowFileAsync(
  workflowFileContents: { yamlConfig: string; filePath: string },
  projectDir: string,
  graphqlClient: ExpoGraphqlClient,
  projectId: string
): Promise<void> {
  const parsedYaml = parsedYamlFromWorkflowContents(workflowFileContents);
  Log.debug(`Parsed workflow: ${JSON.stringify(parsedYaml, null, 2)}`);

  // Check if the parsed result is empty or null
  Log.debug(`Validating workflow is not empty...`);
  validateWorkflowIsNotEmpty(parsedYaml);

  const workflowSchema = await fetchWorkflowSchemaAsync();

  // Check that all job types are valid
  Log.debug(`Validating workflow job types...`);
  await runLocalCheckAsync('job types', () => {
    validateWorkflowJobTypes(parsedYaml, workflowSchema);
  });

  // Check for build jobs that do not match any EAS build profiles
  Log.debug(`Validating workflow build jobs...`);
  await runLocalCheckAsync('build jobs', () =>
    validateWorkflowBuildJobsAsync(parsedYaml, projectDir)
  );

  // Check that result passes validation against workflow schema
  Log.debug(`Validating workflow structure...`);
  await runLocalCheckAsync('workflow structure', () => {
    validateWorkflowStructure(parsedYaml, workflowSchema);
  });

  Log.debug(`Validating workflow local composite functions...`);
  await runLocalCheckAsync('local composite functions', () =>
    validateWorkflowLocalCompositeFunctionsAsync(parsedYaml, projectDir)
  );

  // Check for other errors using the server-side validation
  Log.debug(`Validating workflow on server...`);
  await validateWorkflowOnServerAsync(graphqlClient, projectId, workflowFileContents);
}

async function runLocalCheckAsync(
  checkName: string,
  check: () => void | Promise<void>
): Promise<void> {
  try {
    await check();
  } catch (error) {
    if (
      error instanceof TypeError ||
      error instanceof ReferenceError ||
      error instanceof RangeError
    ) {
      throw new Error(
        `Could not check the ${checkName} of this workflow: ${error.message}\n` +
          'Make sure that the workflow file matches the documented format. ' +
          'If the file is correct, this is a bug in EAS CLI. Report it at https://github.com/expo/eas-cli/issues.',
        { cause: error }
      );
    }
    throw error;
  }
}

export function logWorkflowValidationErrors(error: unknown): void {
  if (error instanceof MissingEasJsonError) {
    throw new Error(
      'Workflows require a valid eas.json. Please run "eas build:configure" to create it.'
    );
  } else if (error instanceof InvalidEasJsonError) {
    throw new Error(
      'Workflows require a valid eas.json. Please fix the errors in your eas.json and try again.\n\n' +
        error.message
    );
  } else if (error instanceof YAML.YAMLParseError) {
    Log.error(`YAML syntax error: ${error.message}`);
  } else if (error instanceof CombinedError) {
    WorkflowFile.maybePrintWorkflowFileValidationErrors({
      error,
    });

    throw error;
  } else if (error instanceof Error) {
    Log.error(`Error: ${error.message}`);
  } else {
    Log.error(`Unexpected error: ${String(error)}`);
  }
}

function validateWorkflowIsNotEmpty(parsedYaml: any): void {
  if (
    parsedYaml === null ||
    parsedYaml === undefined ||
    (typeof parsedYaml === 'object' && Object.keys(parsedYaml).length === 0)
  ) {
    throw new Error('YAML file is empty or contains only comments.');
  }
}

async function validateWorkflowOnServerAsync(
  graphqlClient: ExpoGraphqlClient,
  projectId: string,
  workflowFileContents: { yamlConfig: string }
): Promise<void> {
  await WorkflowRevisionMutation.validateWorkflowYamlConfigAsync(graphqlClient, {
    appId: projectId,
    yamlConfig: workflowFileContents.yamlConfig,
  });
}

async function validateWorkflowBuildJobsAsync(parsedYaml: any, projectDir: string): Promise<void> {
  const jobs = jobsFromWorkflow(parsedYaml);
  // `profile` is optional (e.g. on `repack`), so only jobs that set one can be checked against eas.json.
  const buildJobs = jobs.filter(
    job =>
      jobTypesWithBuildProfile.has(job.value.type) && typeof job.value.params?.profile === 'string'
  );
  if (buildJobs.length === 0) {
    return;
  }
  const buildProfileNames = await buildProfileNamesFromProjectAsync(projectDir);

  const invalidBuildJobs = buildJobs.filter(
    job =>
      !buildProfileNames.has(job.value.params.profile) &&
      // If a profile name is interpolated, we can't check if it's valid until the workflow actually runs
      !stringIsInterpolated(job.value.params.profile)
  );

  if (invalidBuildJobs.length > 0) {
    const invalidBuildProfiles = new Set(invalidBuildJobs.map(job => job.value.params.profile));
    throw new Error(
      `The build jobs in this workflow refer to the following build profiles that are not present in your eas.json file: ${[
        ...invalidBuildProfiles,
      ].join(', ')}`
    );
  }
}

function validateWorkflowJobTypes(parsedYaml: any, workflowJsonSchema: any): void {
  const jobs = jobsFromWorkflow(parsedYaml);
  const jobTypes = jobTypesFromWorkflowSchema(workflowJsonSchema);
  if (jobTypes.length === 0) {
    // The schema no longer lists job types where we expect them; leave job validation to the schema.
    Log.debug('No job types found in the workflow schema, skipping job type validation.');
    return;
  }
  const invalidJobs = jobs.filter(job => job.value.type && !jobTypes.includes(job.value.type));
  if (invalidJobs.length > 0) {
    throw new Error(
      `The following jobs have invalid types: ${invalidJobs
        .map(job => job.key)
        .join(', ')}. Valid types are: ${jobTypes.join(', ')}`
    );
  }
}

export function validateWorkflowStructure(parsedYaml: any, workflowJsonSchema: any): void {
  delete workflowJsonSchema['$schema'];

  const ajv = createValidator();
  // Interpolated values cannot be format-checked until the workflow runs.
  ajv.addFormat('uri', value => stringIsInterpolated(value) || validateUri(value));
  const validate = ajv.compile(workflowJsonSchema);
  const result = validate(parsedYaml);

  if (!result) {
    Log.debug(
      JSON.stringify(
        {
          errors: validate.errors,
        },
        null,
        2
      )
    );
    const readableErrors = getReadableErrors(validate.errors ?? []);
    const processedErrors = new Set<string>();
    for (const err of readableErrors) {
      if (err.message) {
        processedErrors.add(err.message);
      }
    }
    throw new Error([...processedErrors].join('\n'));
  }
}

export function workflowContentsFromParsedYaml(parsedYaml: any): string {
  return YAML.stringify(parsedYaml);
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
async function fetchWorkflowSchemaAsync(): Promise<any> {
  // EXPO_TESTING_WORKFLOW_SCHEMA_PATH is used only for testing against a different schema
  if (process.env.EXPO_TESTING_WORKFLOW_SCHEMA_PATH) {
    const schemaPath = path.resolve(process.env.EXPO_TESTING_WORKFLOW_SCHEMA_PATH);
    Log.debug(`Loading workflow schema from ${schemaPath}`);
    const jsonString = await fs.readFile(schemaPath, 'utf-8');
    const jsonFromFile = JSON.parse(jsonString);
    return jsonFromFile.data;
  }
  // Otherwise, we fetch from <ApiBaseUrl>/v2/workflows/schema
  const schemaUrl = getExpoApiWorkflowSchemaURL();
  Log.debug(`Fetching workflow schema from ${schemaUrl}`);
  const response = await fetch(schemaUrl);
  if (!response.ok) {
    throw new Error(`Unable to fetch EAS Workflow schema, received status: ${response.status}`);
  }
  const jsonResponse: any = (await response.json()) as any;
  return jsonResponse.data;
}

function jobsFromWorkflow(parsedYaml: any): { key: string; value: any }[] {
  const jobs = parsedYaml?.jobs;
  if (jobs === null || typeof jobs !== 'object' || Array.isArray(jobs)) {
    return [];
  }
  return Object.entries(jobs)
    .filter(([, value]) => value !== null && typeof value === 'object')
    .map(([key, value]) => ({ key, value }));
}

function jobTypesFromWorkflowSchema(workflowJsonSchema: any): string[] {
  // Not every job variant has a `type` (e.g. a job that calls a reusable workflow with `uses`).
  return (workflowJsonSchema?.properties?.jobs?.additionalProperties?.anyOf ?? [])
    .map((props: any) => props?.properties?.type?.const)
    .filter((jobType: unknown): jobType is string => typeof jobType === 'string');
}

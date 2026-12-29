import { IOSConfig } from '@expo/config-plugins';
import { UserError } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import groupBy from 'lodash/groupBy';
import mapValues from 'lodash/mapValues';
import { AssertionError } from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { XcodeProject, project as createProject } from 'xcode';

import { XcodeTarget, getBuildConfigurations, openXcodeProject, quote } from './pbxproj';

type PlistValue = string | PlistValue[] | PlistFields;
type PlistFields = { [key: string]: PlistValue };
type PbxObjects = Record<string, PlistFields & { isa: string }>;
type ProjectData = PlistFields & { objects: PbxObjects };

const ERROR_CODES_THAT_A_MISREAD_PROJECT_CAN_CAUSE = [
  'XCODE_PROJECT_UNREADABLE',
  'XCODE_NO_APPLICATION_TARGET',
  'XCODE_BUILD_CONFIGURATION_NOT_FOUND',
  'XCODE_EMBEDDED_PRODUCT_TARGET_NOT_FOUND',
];

// Workaround for the `xcode` package, which rejects some valid files and loses the targets of others: it
// finds an object by its section comment and returns a list item without a comment as a plain string.
// Remove this when the package reads such files.
export async function retryWithConvertedProjectsAsync<T>(
  readProjectsAsync: () => Promise<T>,
  {
    listXcodeprojPathsAsync,
    logger,
  }: { listXcodeprojPathsAsync: () => Promise<string[]>; logger: bunyan }
): Promise<T> {
  let firstError: unknown;
  try {
    return await readProjectsAsync();
  } catch (err) {
    if (!canComeFromMisreadProject(err)) {
      throw err;
    }
    firstError = err;
  }

  const xcodeprojPaths = await listXcodeprojPathsAsync();
  const convertedFiles = xcodeprojPaths.map(xcodeprojPath => {
    const pbxprojPath = path.join(xcodeprojPath, 'project.pbxproj');
    const contents = tryConvertPbxproj(pbxprojPath);
    if (!contents) {
      throw firstError;
    }
    return { pbxprojPath, contents };
  });
  for (const { pbxprojPath, contents } of convertedFiles) {
    fs.writeFileSync(pbxprojPath, contents);
  }

  try {
    const result = await readProjectsAsync();
    logger.info(
      `EAS could not read the Xcode project, so it rewrote the project file in another format for this build: ${xcodeprojPaths.join(', ')}.`
    );
    return result;
  } catch (secondError) {
    throw isProgrammingError(secondError) ? firstError : secondError;
  }
}

function canComeFromMisreadProject(err: unknown): boolean {
  return (
    isProgrammingError(err) ||
    (err instanceof UserError &&
      ERROR_CODES_THAT_A_MISREAD_PROJECT_CAN_CAUSE.includes(err.errorCode))
  );
}

function isProgrammingError(err: unknown): boolean {
  return err instanceof TypeError || err instanceof AssertionError;
}

export function assertProjectCanBeEdited(
  project: XcodeProject,
  { targets, buildConfiguration }: { targets: XcodeTarget[]; buildConfiguration: string }
): void {
  // The writer of the `xcode` package damages an object that has no section comments around it.
  const hasObjectOutsideOfSection = Object.values(project.hash.project.objects).some(section =>
    Object.keys(section).some(key => IOSConfig.XcodeUtils.unquote(key) === 'isa')
  );
  if (hasObjectOutsideOfSection) {
    throw new UserError(
      'XCODE_PROJECT_UNREADABLE',
      `EAS cannot edit the Xcode project file "${project.filepath}", because some of its objects are outside of the section for their type. Change a setting of the project in Xcode, so that Xcode writes the file again, and commit the file.`
    );
  }
  for (const { id, name } of targets) {
    const hasEditableBuildConfiguration = getBuildConfigurations(project, id).some(
      configuration =>
        IOSConfig.XcodeUtils.unquote(configuration.name) === buildConfiguration &&
        configuration.buildSettings
    );
    if (!hasEditableBuildConfiguration) {
      throw new UserError(
        'XCODE_BUILD_CONFIGURATION_NOT_FOUND',
        `The target "${name}" has no build configuration named "${buildConfiguration}". EAS changes the build settings of this target for the build, so the target needs this build configuration. Add it to the project in Xcode, or set "xcode_configuration" to a build configuration that every target of the app has.`
      );
    }
  }
}

function tryConvertPbxproj(pbxprojPath: string): string | undefined {
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'pbxproj-'));
  try {
    const data = readProjectData(fs.readFileSync(pbxprojPath));
    if (hasTargetIdThatNeedsQuotes(data)) {
      return undefined;
    }
    const convertedProject = createProject(path.join(temporaryDirectory, 'project.pbxproj'));
    convertedProject.hash = convertToProjectHash(data);
    const convertedPbxproj = convertedProject.writeSync();
    fs.writeFileSync(convertedProject.filepath, convertedPbxproj);
    const dataAfterNextEdit = readProjectData(openXcodeProject(temporaryDirectory).writeSync());
    return isDeepStrictEqual(dataAfterNextEdit, data) ? convertedPbxproj : undefined;
  } catch {
    return undefined;
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

// The `xcode` package keeps the quotes in an ID, so a scheme that names the target does not match it.
function hasTargetIdThatNeedsQuotes({ objects }: ProjectData): boolean {
  return Object.entries(objects).some(
    ([id, { isa }]) => isa === 'PBXNativeTarget' && quoteKey(id) !== id
  );
}

function readProjectData(pbxproj: string | Buffer): ProjectData {
  // @expo/spawn-async damages a multi-byte character that is split between two chunks of the output.
  const json = execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], {
    input: pbxproj,
    stdio: 'pipe',
    maxBuffer: Infinity,
  });
  return JSON.parse(json.toString());
}

export function convertToProjectHash({
  objects,
  ...projectFields
}: ProjectData): XcodeProject['hash'] {
  const objectEntriesByIsa = groupBy(Object.entries(objects), ([, { isa }]) => isa);
  const sections = mapValues(objectEntriesByIsa, entries =>
    Object.fromEntries(
      entries.map(([id, object]) => [quoteKey(id), convertFields(object, objects)])
    )
  );
  return {
    headComment: '!$*UTF8*$!',
    project: { ...convertFields(projectFields, objects), objects: sections },
  } as unknown as XcodeProject['hash'];
}

function convertFields(fields: PlistFields, objects: PbxObjects): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([key, value]) => {
      const name = quoteKey(key);
      const reference = findReference(value, objects);
      return reference
        ? [
            [name, reference.value],
            [`${name}_comment`, reference.comment],
          ]
        : [[name, convertValue(value, objects)]];
    })
  );
}

function convertValue(value: PlistValue, objects: PbxObjects): unknown {
  if (Array.isArray(value)) {
    return value.map(item => findReference(item, objects) ?? convertValue(item, objects));
  }
  return typeof value === 'object' ? convertFields(value, objects) : quoteText(value);
}

function findReference(
  value: PlistValue,
  objects: PbxObjects
): { value: string; comment: string } | undefined {
  return typeof value === 'string' && Object.hasOwn(objects, value)
    ? { value: quoteKey(value), comment: objects[value].isa }
    : undefined;
}

// The writer of the `xcode` package leaves out a key that ends in _comment, unless it has quotes.
function quoteKey(key: string): string {
  return /^[\w.]+$/.test(key) && !key.endsWith('_comment') ? key : quote(key);
}

// The `xcode` package reads the text 010 without quotes as the number 10.
function quoteText(text: string): string {
  return /^[A-Za-z_]\w*$/.test(text) ? text : quote(text);
}

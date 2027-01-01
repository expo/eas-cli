import { UserError } from '@expo/eas-build-job';
import { vol } from 'memfs';
import { execFileSync } from 'node:child_process';
import path from 'path';

import { createMockLogger } from '../../../../../__tests__/utils/logger';
import { writeBuildNumberAsync } from '../buildNumber';
import {
  findApplicationTargetById,
  findDependencyTargets,
  findEmbeddedProductNotBuiltBy,
  openXcodeProject,
} from '../pbxproj';
import { assertProjectCanBeEdited, retryWithConvertedProjectsAsync } from '../pbxprojConversion';
import { IOS_PLATFORM } from '../platforms';
import { writeSigningBuildSettingsAsync } from '../signing';

const XCODEPROJ_PATH = '/project/NativeApp.xcodeproj';
const PBXPROJ_PATH = `${XCODEPROJ_PATH}/project.pbxproj`;
const APPLICATION_TARGET = { id: '2870BA69F546F142D461562E', name: 'NativeApp' };
const FIXTURE_PBXPROJ: string = jest
  .requireActual('fs')
  .readFileSync(path.join(__dirname, 'fixtures/app.pbxproj'), 'utf-8');

function runPlutil(pbxproj: string, format: 'json' | 'xml1'): string {
  return execFileSync('plutil', ['-convert', format, '-o', '-', '-'], {
    input: pbxproj,
  }).toString();
}

function readData(pbxproj: string): unknown {
  return JSON.parse(runPlutil(pbxproj, 'json'));
}

async function editProjectAsync(): Promise<unknown> {
  await writeBuildNumberAsync({
    xcodeprojPath: XCODEPROJ_PATH,
    buildConfiguration: 'Release',
    targets: [APPLICATION_TARGET],
    editableInfoPlistPaths: [],
    buildNumber: '42',
    env: {},
    logger: createMockLogger(),
  });
  await writeSigningBuildSettingsAsync({
    xcodeprojPath: XCODEPROJ_PATH,
    buildConfiguration: 'Release',
    targetSignings: [
      {
        target: APPLICATION_TARGET,
        buildSettings: {
          PROVISIONING_PROFILE_SPECIFIER: 'App Store Profile',
          DEVELOPMENT_TEAM: 'ABCDE12345',
          CODE_SIGN_IDENTITY: 'iPhone Distribution',
          CODE_SIGN_STYLE: 'Manual',
        },
      },
    ],
  });
  return readData(vol.readFileSync(PBXPROJ_PATH, 'utf-8') as string);
}

async function readTargetNamesAsync(): Promise<string[]> {
  const project = openXcodeProject(XCODEPROJ_PATH);
  if (!findApplicationTargetById(project, APPLICATION_TARGET.id)) {
    throw new UserError('XCODE_NO_APPLICATION_TARGET', 'no application');
  }
  const dependencies = findDependencyTargets(project, APPLICATION_TARGET.id, IOS_PLATFORM);
  if (findEmbeddedProductNotBuiltBy(project, APPLICATION_TARGET, dependencies, IOS_PLATFORM)) {
    throw new UserError('XCODE_EMBEDDED_PRODUCT_TARGET_NOT_FOUND', 'unknown product');
  }
  assertProjectCanBeEdited(project, {
    targets: [APPLICATION_TARGET, ...dependencies],
    buildConfiguration: 'Release',
  });
  return dependencies.map(({ name }) => name);
}

async function readWithRetryAsync(pbxproj: string): Promise<string[]> {
  vol.fromJSON({ [PBXPROJ_PATH]: pbxproj });
  return await retryWithConvertedProjectsAsync(readTargetNamesAsync, {
    listXcodeprojPathsAsync: async () => [XCODEPROJ_PATH],
    logger: createMockLogger(),
  });
}

function removeSectionComments(objectType: string): string {
  return FIXTURE_PBXPROJ.replace(
    new RegExp(`^/\\* (Begin|End) ${objectType} section \\*/\\n`, 'gm'),
    ''
  );
}

function removeListComments(listName: string): string {
  return FIXTURE_PBXPROJ.replace(new RegExp(`${listName} = \\([^)]*\\)`, 'g'), removeComments);
}

function removeComments(pbxproj: string): string {
  return pbxproj.replace(/\/\*.*?\*\//g, '');
}

function writeListsOnOneLine(pbxproj: string): string {
  return pbxproj.replace(/\(\s*([^()"]*?),?\s*\)/g, (_list, items: string) => {
    return `(${items.replace(/\s*\n\s*/g, ' ')})`;
  });
}

describe(retryWithConvertedProjectsAsync, () => {
  let expectedTargetNames: string[];
  let expectedData: unknown;

  beforeAll(async () => {
    expectedTargetNames = await readWithRetryAsync(FIXTURE_PBXPROJ);
    expectedData = await editProjectAsync();
  });

  it('leaves a file that Xcode wrote as it is', async () => {
    await readWithRetryAsync(FIXTURE_PBXPROJ);

    expect(vol.readFileSync(PBXPROJ_PATH, 'utf-8')).toBe(FIXTURE_PBXPROJ);
  });

  it.each([
    ['no comma after the last list item', writeListsOnOneLine(FIXTURE_PBXPROJ)],
    ['no section comments', removeSectionComments('\\w+')],
    ...[
      'PBXGroup',
      'PBXNativeTarget',
      'PBXTargetDependency',
      'XCBuildConfiguration',
      'XCConfigurationList',
    ].map(type => [`no section comments for ${type}`, removeSectionComments(type)]),
    ['no comments on build configurations', removeListComments('buildConfigurations')],
    ['no comments on dependencies', removeListComments('dependencies')],
    [
      'no comments on the build configuration of the build',
      FIXTURE_PBXPROJ.replaceAll(/(buildConfigurations = \([^)]*) \/\* Release \*\//g, '$1'),
    ],
    ['no comments', removeComments(FIXTURE_PBXPROJ)],
    ['no comments and one-line lists', writeListsOnOneLine(removeComments(FIXTURE_PBXPROJ))],
    ['no final line break', FIXTURE_PBXPROJ.trimEnd()],
    ['an asterisk in a comment', FIXTURE_PBXPROJ.replace('/* NativeApp */', '/* Native*App */')],
    ['quotes around the first keys', FIXTURE_PBXPROJ.replace('objects = {', '"objects" = {')],
    [
      'quotes around the build settings keys',
      FIXTURE_PBXPROJ.replaceAll('buildSettings = {', '"buildSettings" = {'),
    ],
    [
      'quotes around the type of the groups and no section comments for them',
      removeSectionComments('PBXGroup').replaceAll('isa = PBXGroup;', '"isa" = PBXGroup;'),
    ],
    [
      'a space after the product type',
      FIXTURE_PBXPROJ.replaceAll(/"(com\.apple\.product-type\.application)";/g, '$1 ;'),
    ],
    ['the XML format', runPlutil(FIXTURE_PBXPROJ, 'xml1')],
  ])('makes a file with %s equal to one that Xcode wrote', async (_description, pbxproj) => {
    expect(await readWithRetryAsync(pbxproj)).toEqual(expectedTargetNames);
    const convertedPbxproj = vol.readFileSync(PBXPROJ_PATH, 'utf-8') as string;
    expect(convertedPbxproj).not.toBe(pbxproj);
    expect(readData(convertedPbxproj)).toEqual(readData(pbxproj));
    expect(await editProjectAsync()).toEqual(expectedData);
  });
});

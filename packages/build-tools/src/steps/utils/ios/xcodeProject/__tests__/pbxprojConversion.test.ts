import { UserError } from '@expo/eas-build-job';
import { vol } from 'memfs';
import { execFileSync } from 'node:child_process';
import path from 'path';

import { createMockLogger } from '../../../../../__tests__/utils/logger';
import { openXcodeProject } from '../pbxproj';
import {
  assertProjectCanBeEdited,
  convertToProjectHash,
  retryWithConvertedProjectsAsync,
} from '../pbxprojConversion';

jest.mock('node:child_process', () => ({
  ...jest.requireActual('node:child_process'),
  execFileSync: jest.fn(),
}));

const XCODEPROJ_PATH = '/project/App.xcodeproj';
const PBXPROJ_PATH = `${XCODEPROJ_PATH}/project.pbxproj`;
const ORIGINAL_CONTENTS = 'a project file that only plutil can read';
const PROJECT_DATA = {
  objects: {
    AAAA01: { isa: 'PBXNativeTarget', buildConfigurationList: 'BBBB01', name: 'App' },
    BBBB01: { isa: 'XCConfigurationList', buildConfigurations: ['CCCC01'] },
    CCCC01: { isa: 'XCBuildConfiguration', buildSettings: {}, name: 'Debug' },
  },
};

function mockPlutil(...results: object[]): void {
  for (const result of results) {
    jest.mocked(execFileSync).mockReturnValueOnce(Buffer.from(JSON.stringify(result)));
  }
}

function convertProject(data: Parameters<typeof convertToProjectHash>[0]): any {
  return convertToProjectHash(data).project;
}

async function readTargetNamesAsync(): Promise<string[]> {
  return Object.values(openXcodeProject(XCODEPROJ_PATH).pbxNativeTargetSection()).flatMap(
    target => target.name ?? []
  );
}

async function retryAsync<T>(readProjectsAsync: () => Promise<T>): Promise<T> {
  return await retryWithConvertedProjectsAsync(readProjectsAsync, {
    listXcodeprojPathsAsync: async () => [XCODEPROJ_PATH],
    logger: createMockLogger(),
  });
}

const FIXTURE_PBXPROJ: string = jest
  .requireActual('fs')
  .readFileSync(path.join(__dirname, 'fixtures/app.pbxproj'), 'utf-8');

beforeEach(() => {
  vol.fromJSON({ [PBXPROJ_PATH]: ORIGINAL_CONTENTS });
});

afterEach(() => {
  jest.mocked(execFileSync).mockReset();
});

describe(convertToProjectHash, () => {
  it('groups the objects by type and marks every reference to an object', () => {
    const project = convertProject({
      archiveVersion: '1',
      objects: {
        AAAA01: { isa: 'PBXNativeTarget', buildConfigurationList: 'BBBB01', name: 'App' },
        BBBB01: { isa: 'XCConfigurationList', buildConfigurations: ['CCCC01', 'CCCC02'] },
        CCCC01: { isa: 'XCBuildConfiguration', name: 'Debug' },
        CCCC02: { isa: 'XCBuildConfiguration', name: 'Release' },
      },
      rootObject: 'DDDD01',
    });

    expect(project).toEqual({
      archiveVersion: '"1"',
      objects: {
        PBXNativeTarget: {
          AAAA01: {
            isa: 'PBXNativeTarget',
            buildConfigurationList: 'BBBB01',
            buildConfigurationList_comment: 'XCConfigurationList',
            name: 'App',
          },
        },
        XCConfigurationList: {
          BBBB01: {
            isa: 'XCConfigurationList',
            buildConfigurations: [
              { value: 'CCCC01', comment: 'XCBuildConfiguration' },
              { value: 'CCCC02', comment: 'XCBuildConfiguration' },
            ],
          },
        },
        XCBuildConfiguration: {
          CCCC01: { isa: 'XCBuildConfiguration', name: 'Debug' },
          CCCC02: { isa: 'XCBuildConfiguration', name: 'Release' },
        },
      },
      rootObject: 'DDDD01',
    });
  });

  it('keeps every value as the text in the file', () => {
    const { objects } = convertProject({
      objects: {
        AAAA01: {
          isa: 'XCBuildConfiguration',
          buildSettings: {
            build_comment: 'ship',
            CURRENT_PROJECT_VERSION: '010',
            EMPTY: '',
            'EXCLUDED_ARCHS[sdk=iphonesimulator*]': 'arm64',
            EMPTY_LIST: [],
            HELP_URL: '//example.com',
            LD_RUNPATH_SEARCH_PATHS: ['$(inherited)', '@executable_path/Frameworks'],
            SCRIPT: 'echo "hi"\n\u001b',
          },
        },
      },
    });

    expect(objects.XCBuildConfiguration.AAAA01.buildSettings).toEqual({
      '"build_comment"': 'ship',
      CURRENT_PROJECT_VERSION: '"010"',
      EMPTY: '""',
      '"EXCLUDED_ARCHS[sdk=iphonesimulator*]"': 'arm64',
      EMPTY_LIST: [],
      HELP_URL: '"//example.com"',
      LD_RUNPATH_SEARCH_PATHS: ['"$(inherited)"', '"@executable_path/Frameworks"'],
      SCRIPT: '"echo \\"hi\\"\n\u001b"',
    });
  });
});

describe(retryWithConvertedProjectsAsync, () => {
  it('leaves the file as it is when the first read succeeds', async () => {
    await expect(retryAsync(async () => 'result')).resolves.toBe('result');

    expect(vol.readFileSync(PBXPROJ_PATH, 'utf-8')).toBe(ORIGINAL_CONTENTS);
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('reads the converted file when the first read fails', async () => {
    mockPlutil(PROJECT_DATA, PROJECT_DATA);

    await expect(retryAsync(readTargetNamesAsync)).resolves.toEqual(['App']);

    expect(execFileSync).toHaveBeenCalledWith(
      'plutil',
      ['-convert', 'json', '-o', '-', '-'],
      expect.objectContaining({ input: Buffer.from(ORIGINAL_CONTENTS) })
    );
  });

  it.each([
    new UserError('XCODE_APP_IDENTIFIER_MISMATCH', 'other cause'),
    new SyntaxError('xcodebuild printed no JSON'),
  ])('leaves the file as it is when the error has another cause: %s', async error => {
    await expect(retryAsync(() => Promise.reject(error))).rejects.toBe(error);

    expect(execFileSync).not.toHaveBeenCalled();
  });

  it.each([
    [
      'plutil cannot read it',
      () =>
        jest.mocked(execFileSync).mockImplementation(() => {
          throw new Error('plutil failed');
        }),
    ],
    [
      'the converted file has other data',
      () => {
        mockPlutil(PROJECT_DATA, { objects: {} });
      },
    ],
    [
      'the ID of a target needs quotes',
      () => {
        const data = { objects: { 'AAAA-01': PROJECT_DATA.objects.AAAA01 } };
        mockPlutil(data, data);
      },
    ],
  ])('keeps the file and fails with the first error when %s', async (_description, mock) => {
    mock();

    await expect(retryAsync(readTargetNamesAsync)).rejects.toMatchObject({
      errorCode: 'XCODE_PROJECT_UNREADABLE',
    });

    expect(vol.readFileSync(PBXPROJ_PATH, 'utf-8')).toBe(ORIGINAL_CONTENTS);
  });

  it('keeps every file and fails with the first error when one of the projects cannot be converted', async () => {
    const otherPbxprojPath = '/project/Other.xcodeproj/project.pbxproj';
    vol.fromJSON({ [otherPbxprojPath]: ORIGINAL_CONTENTS });
    mockPlutil(PROJECT_DATA, PROJECT_DATA, { objects: {} }, PROJECT_DATA);

    await expect(
      retryWithConvertedProjectsAsync(readTargetNamesAsync, {
        listXcodeprojPathsAsync: async () => [XCODEPROJ_PATH, path.dirname(otherPbxprojPath)],
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({ errorCode: 'XCODE_PROJECT_UNREADABLE' });

    expect(vol.readFileSync(PBXPROJ_PATH, 'utf-8')).toBe(ORIGINAL_CONTENTS);
    expect(vol.readFileSync(otherPbxprojPath, 'utf-8')).toBe(ORIGINAL_CONTENTS);
  });

  it('fails with the first error when one of the project files cannot be opened', async () => {
    vol.mkdirSync('/project/Other.xcodeproj/project.pbxproj', { recursive: true });
    mockPlutil(PROJECT_DATA, PROJECT_DATA);

    await expect(
      retryWithConvertedProjectsAsync(readTargetNamesAsync, {
        listXcodeprojPathsAsync: async () => [XCODEPROJ_PATH, '/project/Other.xcodeproj'],
        logger: createMockLogger(),
      })
    ).rejects.toMatchObject({ errorCode: 'XCODE_PROJECT_UNREADABLE' });

    expect(vol.readFileSync(PBXPROJ_PATH, 'utf-8')).toBe(ORIGINAL_CONTENTS);
  });

  it('fails with the error of the second read when that error is for the user', async () => {
    mockPlutil(PROJECT_DATA, PROJECT_DATA);
    const error = new UserError('XCODE_BUILD_CONFIGURATION_NOT_FOUND', 'not found');

    await expect(
      retryAsync(async () => {
        await readTargetNamesAsync();
        throw error;
      })
    ).rejects.toBe(error);
  });

  it('names the missing build configuration of a target in a converted project', async () => {
    mockPlutil(PROJECT_DATA, PROJECT_DATA);

    await expect(
      retryAsync(async () => {
        assertProjectCanBeEdited(openXcodeProject(XCODEPROJ_PATH), {
          targets: [{ id: 'AAAA01', name: 'App' }],
          buildConfiguration: 'Release',
        });
      })
    ).rejects.toMatchObject({ errorCode: 'XCODE_BUILD_CONFIGURATION_NOT_FOUND' });
  });

  it('fails with the first error when the second read fails in another way', async () => {
    mockPlutil(PROJECT_DATA, PROJECT_DATA);

    await expect(
      retryAsync(async () => {
        await readTargetNamesAsync();
        throw new TypeError('damaged project');
      })
    ).rejects.toMatchObject({ errorCode: 'XCODE_PROJECT_UNREADABLE' });
  });
});

describe(assertProjectCanBeEdited, () => {
  const target = { id: '2870BA69F546F142D461562E', name: 'NativeApp' };

  it('accepts a project that Xcode wrote', () => {
    vol.fromJSON({ [PBXPROJ_PATH]: FIXTURE_PBXPROJ });

    expect(() => {
      assertProjectCanBeEdited(openXcodeProject(XCODEPROJ_PATH), {
        targets: [target],
        buildConfiguration: 'Release',
      });
    }).not.toThrow();
  });

  it.each([
    [
      'an object is outside of its section',
      FIXTURE_PBXPROJ.replace(/^\/\* (Begin|End) PBXGroup section \*\/\n/gm, ''),
      'Release',
      'are outside of the section for their type',
    ],
    [
      'a target has no such build configuration',
      FIXTURE_PBXPROJ,
      'Staging',
      'has no build configuration named "Staging"',
    ],
  ])('fails when %s', (_description, pbxproj, buildConfiguration, message) => {
    vol.fromJSON({ [PBXPROJ_PATH]: pbxproj });

    expect(() => {
      assertProjectCanBeEdited(openXcodeProject(XCODEPROJ_PATH), {
        targets: [target],
        buildConfiguration,
      });
    }).toThrow(message);
  });
});

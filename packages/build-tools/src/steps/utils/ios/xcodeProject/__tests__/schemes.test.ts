import { vol } from 'memfs';

import {
  XcodeScheme,
  findSharedSchemesAsync,
  readSchemeAsync,
  selectRequestedScheme,
} from '../schemes';

interface Buildable {
  id: string;
  container: string;
  buildForArchiving?: 'YES' | 'NO';
  buildForRunning?: 'YES' | 'NO';
}

function createBuildableReferenceXml({ id, container }: Buildable): string {
  return `<BuildableReference
          BuildableIdentifier = "primary"
          BlueprintIdentifier = "${id}"
          ReferencedContainer = "container:${container}">
        </BuildableReference>`;
}

function createSchemeXml({
  buildables,
  runExecutable,
  archiveConfiguration = 'Release',
  launchConfiguration = 'Debug',
}: {
  buildables: Buildable[];
  runExecutable?: Buildable;
  archiveConfiguration?: string;
  launchConfiguration?: string;
}): string {
  const entries = buildables
    .map(buildable => {
      const flags = (['buildForArchiving', 'buildForRunning'] as const)
        .filter(flag => buildable[flag])
        .map(flag => `${flag} = "${buildable[flag]}"`)
        .join(' ');
      return `
      <BuildActionEntry ${flags}>
        ${createBuildableReferenceXml(buildable)}
      </BuildActionEntry>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion = "1600" version = "1.3">
  <BuildAction parallelizeBuildables = "YES">
    <BuildActionEntries>${entries}
    </BuildActionEntries>
  </BuildAction>
  <LaunchAction buildConfiguration = "${launchConfiguration}">${
    runExecutable
      ? `
    <BuildableProductRunnable runnableDebuggingMode = "0">
        ${createBuildableReferenceXml(runExecutable)}
    </BuildableProductRunnable>`
      : ''
  }
  </LaunchAction>
  <ArchiveAction buildConfiguration = "${archiveConfiguration}" revealArchiveInOrganizer = "YES"></ArchiveAction>
</Scheme>`;
}

function createScheme(name: string): XcodeScheme {
  return {
    name,
    path: `/project/App.xcodeproj/xcshareddata/xcschemes/${name}.xcscheme`,
    containerPathBase: '/project',
  };
}

afterEach(() => {
  vol.reset();
});

describe(findSharedSchemesAsync, () => {
  it('lists the shared schemes of a project', async () => {
    vol.fromJSON({
      '/project/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme': '',
      '/project/App.xcodeproj/xcshareddata/xcschemes/App Staging.xcscheme': '',
      '/project/App.xcodeproj/xcshareddata/xcschemes/xcschememanagement.plist': '',
      '/project/App.xcodeproj/xcuserdata/user.xcuserdatad/xcschemes/Private.xcscheme': '',
    });

    const schemes = await findSharedSchemesAsync('/project/App.xcodeproj');

    expect(schemes).toEqual(
      expect.arrayContaining([createScheme('App'), createScheme('App Staging')])
    );
    expect(schemes).toHaveLength(2);
  });

  it('returns no scheme when the project has no shared scheme', async () => {
    vol.fromJSON({ '/project/App.xcodeproj/project.pbxproj': '' });

    await expect(findSharedSchemesAsync('/project/App.xcodeproj')).resolves.toEqual([]);
  });

  it('lists the shared schemes of a workspace and of the projects it references', async () => {
    vol.fromJSON({
      '/project/App.xcworkspace/contents.xcworkspacedata': `<?xml version="1.0" encoding="UTF-8"?>
<Workspace version = "1.0">
  <FileRef location = "group:App.xcodeproj"></FileRef>
  <FileRef location = "group:README.md"></FileRef>
  <FileRef location = "group:Modules/Core/Core.xcodeproj"></FileRef>
  <FileRef location = "container:Tools/Tools.xcodeproj"></FileRef>
</Workspace>`,
      '/project/App.xcworkspace/xcshareddata/xcschemes/Everything.xcscheme': '',
      '/project/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme': '',
      '/project/Modules/Core/Core.xcodeproj/xcshareddata/xcschemes/Core.xcscheme': '',
      '/project/Tools/Tools.xcodeproj/xcshareddata/xcschemes/Tools.xcscheme': '',
      '/project/Unreferenced.xcodeproj/xcshareddata/xcschemes/Unreferenced.xcscheme': '',
    });

    const schemes = await findSharedSchemesAsync('/project/App.xcworkspace');

    expect(schemes.map(({ name, containerPathBase }) => [name, containerPathBase])).toEqual([
      ['Everything', '/project'],
      ['App', '/project'],
      ['Core', '/project/Modules/Core'],
      ['Tools', '/project/Tools'],
    ]);
  });

  it('lists the shared schemes of the projects that a workspace keeps in groups', async () => {
    vol.fromJSON({
      '/project/App.xcworkspace/contents.xcworkspacedata': `<?xml version="1.0" encoding="UTF-8"?>
<Workspace version = "1.0">
  <Group location = "group:Apps" name = "Apps">
    <FileRef location = "group:App/App.xcodeproj"></FileRef>
    <FileRef location = "container:Tools/Tools.xcodeproj"></FileRef>
    <Group location = "group:Modules" name = "Modules">
      <FileRef location = "group:Core.xcodeproj"></FileRef>
    </Group>
  </Group>
</Workspace>`,
      '/project/Apps/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme': '',
      '/project/Tools/Tools.xcodeproj/xcshareddata/xcschemes/Tools.xcscheme': '',
      '/project/Apps/Modules/Core.xcodeproj/xcshareddata/xcschemes/Core.xcscheme': '',
    });

    const schemes = await findSharedSchemesAsync('/project/App.xcworkspace');

    expect(schemes.map(({ name, containerPathBase }) => [name, containerPathBase])).toEqual([
      ['App', '/project/Apps/App'],
      ['Tools', '/project/Tools'],
      ['Core', '/project/Apps/Modules'],
    ]);
  });

  it('keeps the scheme of the workspace when a referenced project has a scheme with the same name', async () => {
    vol.fromJSON({
      '/project/App.xcworkspace/contents.xcworkspacedata':
        '<Workspace version = "1.0"><FileRef location = "group:App.xcodeproj"></FileRef></Workspace>',
      '/project/App.xcworkspace/xcshareddata/xcschemes/App.xcscheme': '',
      '/project/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme': '',
    });

    await expect(findSharedSchemesAsync('/project/App.xcworkspace')).resolves.toEqual([
      {
        name: 'App',
        path: '/project/App.xcworkspace/xcshareddata/xcschemes/App.xcscheme',
        containerPathBase: '/project',
      },
    ]);
  });
});

describe(selectRequestedScheme, () => {
  it('returns the scheme with the name', () => {
    expect(selectRequestedScheme([createScheme('App'), createScheme('Widget')], 'Widget')).toEqual(
      createScheme('Widget')
    );
  });

  it('fails with the shared schemes when none has the name', () => {
    expect(() =>
      selectRequestedScheme([createScheme('Widget'), createScheme('App')], 'Missing')
    ).toThrow(
      expect.objectContaining({
        errorCode: 'XCODE_SCHEME_NOT_FOUND',
        message: expect.stringContaining('Shared schemes: App, Widget.'),
      })
    );
  });
});

describe(readSchemeAsync, () => {
  const APP = { targetId: 'APP', xcodeprojPath: '/project/App.xcodeproj' };
  const ADMIN = { targetId: 'ADMIN', xcodeprojPath: '/project/App.xcodeproj' };
  const CORE = { targetId: 'CORE', xcodeprojPath: '/project/Core/Core.xcodeproj' };

  async function readSchemeXmlAsync(
    options: Parameters<typeof createSchemeXml>[0]
  ): ReturnType<typeof readSchemeAsync> {
    const scheme = createScheme('App');
    vol.fromJSON({
      [scheme.path]: createSchemeXml(options),
      '/project/App.xcodeproj/project.pbxproj': '',
      '/project/Core/Core.xcodeproj/project.pbxproj': '',
      '/project/Packages/Networking/Package.swift': '',
    });
    return await readSchemeAsync(scheme);
  }

  it('reads the targets and the build configuration of the Archive and Run actions', async () => {
    await expect(
      readSchemeXmlAsync({
        buildables: [
          { id: 'CORE', container: 'Core/Core.xcodeproj' },
          { id: 'APP', container: 'App.xcodeproj' },
        ],
        runExecutable: { id: 'APP', container: 'App.xcodeproj' },
        archiveConfiguration: 'App Store',
        launchConfiguration: 'Development',
      })
    ).resolves.toEqual({
      archiveAction: { targetReferences: [CORE, APP], buildConfiguration: 'App Store' },
      runAction: { targetReferences: [APP, CORE], buildConfiguration: 'Development' },
    });
  });

  it('leaves a target out of the action that its build entry is unchecked for', async () => {
    const { archiveAction, runAction } = await readSchemeXmlAsync({
      buildables: [
        {
          id: 'ADMIN',
          container: 'App.xcodeproj',
          buildForArchiving: 'NO',
          buildForRunning: 'YES',
        },
        { id: 'APP', container: 'App.xcodeproj', buildForArchiving: 'YES', buildForRunning: 'NO' },
      ],
    });

    expect(archiveAction.targetReferences).toEqual([APP]);
    expect(runAction.targetReferences).toEqual([ADMIN]);
  });

  it('puts the Run executable first in the Run action, also when the scheme does not build it for running', async () => {
    const { archiveAction, runAction } = await readSchemeXmlAsync({
      buildables: [
        { id: 'ADMIN', container: 'App.xcodeproj' },
        { id: 'APP', container: 'App.xcodeproj', buildForRunning: 'NO' },
      ],
      runExecutable: { id: 'APP', container: 'App.xcodeproj' },
    });

    expect(runAction.targetReferences).toEqual([APP, ADMIN]);
    expect(archiveAction.targetReferences).toEqual([ADMIN, APP]);
  });

  it.each([
    ['a Swift package', { id: 'Networking', container: 'Packages/Networking' }],
    ['a project that does not exist', { id: 'REMOVED', container: 'Removed.xcodeproj' }],
  ])('leaves out a buildable of %s', async (_description, buildable) => {
    const { archiveAction, runAction } = await readSchemeXmlAsync({
      buildables: [buildable, { id: 'APP', container: 'App.xcodeproj' }],
      runExecutable: buildable,
    });

    expect(archiveAction.targetReferences).toEqual([APP]);
    expect(runAction.targetReferences).toEqual([APP]);
  });

  it('reads no target from a scheme without build entries and without a Run executable', async () => {
    await expect(readSchemeXmlAsync({ buildables: [] })).resolves.toEqual({
      archiveAction: { targetReferences: [], buildConfiguration: 'Release' },
      runAction: { targetReferences: [], buildConfiguration: 'Debug' },
    });
  });
});

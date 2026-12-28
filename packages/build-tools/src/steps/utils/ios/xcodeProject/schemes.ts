import { UserError } from '@expo/eas-build-job';
import { XMLParser } from 'fast-xml-parser';
import uniqBy from 'lodash/uniqBy';
import fs from 'node:fs';
import path from 'node:path';

import { isWorkspace } from './projectFile';

export interface XcodeScheme {
  name: string;
  path: string;
  containerPathBase: string;
}

interface XcodeSchemeTargetReference {
  targetId: string;
  xcodeprojPath: string;
}

export interface XcodeSchemeAction {
  targetReferences: XcodeSchemeTargetReference[];
  buildConfiguration?: string;
}

interface XcodeSchemeDetails {
  archiveAction: XcodeSchemeAction;
  runAction: XcodeSchemeAction;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  isArray: name => ['BuildActionEntry', 'FileRef', 'Group'].includes(name),
});

export async function findSharedSchemesAsync(projectFilePath: string): Promise<XcodeScheme[]> {
  const schemeOwnersByPrecedence = isWorkspace(projectFilePath)
    ? [projectFilePath, ...(await findWorkspaceProjectsAsync(projectFilePath))]
    : [projectFilePath];

  const schemesByOwner = await Promise.all(
    schemeOwnersByPrecedence.map(async schemeOwner => {
      const schemesDirectory = path.join(schemeOwner, 'xcshareddata', 'xcschemes');
      const fileNames = fs.existsSync(schemesDirectory)
        ? await fs.promises.readdir(schemesDirectory)
        : [];
      return fileNames
        .filter(fileName => path.extname(fileName) === '.xcscheme')
        .map(fileName => ({
          name: path.basename(fileName, '.xcscheme'),
          path: path.join(schemesDirectory, fileName),
          containerPathBase: path.dirname(schemeOwner),
        }));
    })
  );
  return uniqBy(schemesByOwner.flat(), scheme => scheme.name);
}

export function selectRequestedScheme(schemes: XcodeScheme[], name: string): XcodeScheme {
  const scheme = schemes.find(candidate => candidate.name === name);
  if (!scheme) {
    throw new UserError(
      'XCODE_SCHEME_NOT_FOUND',
      `"xcode_scheme" is "${name}", but the Xcode project has no shared scheme with this name. Shared schemes: ${schemes
        .map(candidate => candidate.name)
        .sort()
        .join(
          ', '
        )}. Set "xcode_scheme" to one of them, or mark the scheme as "Shared" in Xcode and commit its ".xcscheme" file.`
    );
  }
  return scheme;
}

export async function readSchemeAsync(scheme: XcodeScheme): Promise<XcodeSchemeDetails> {
  const { Scheme } = xmlParser.parse(await fs.promises.readFile(scheme.path, 'utf8'));
  const buildEntries: any[] = Scheme?.BuildAction?.BuildActionEntries?.BuildActionEntry ?? [];
  const listBuildablesBuiltFor = (action: 'buildForArchiving' | 'buildForRunning'): any[] =>
    buildEntries.filter(entry => entry[action] !== 'NO').map(entry => entry.BuildableReference);

  return {
    archiveAction: {
      targetReferences: toTargetReferences(scheme, listBuildablesBuiltFor('buildForArchiving')),
      buildConfiguration: Scheme?.ArchiveAction?.buildConfiguration,
    },
    runAction: {
      // xcodebuild builds the Run executable of a scheme also when its Build list does not hold it.
      targetReferences: toTargetReferences(scheme, [
        Scheme?.LaunchAction?.BuildableProductRunnable?.BuildableReference,
        ...listBuildablesBuiltFor('buildForRunning'),
      ]),
      buildConfiguration: Scheme?.LaunchAction?.buildConfiguration,
    },
  };
}

function toTargetReferences(
  scheme: XcodeScheme,
  buildableReferences: any[]
): XcodeSchemeTargetReference[] {
  return (
    uniqBy(
      buildableReferences
        .filter(reference => reference?.BlueprintIdentifier && reference.ReferencedContainer)
        .map(reference => ({
          targetId: reference.BlueprintIdentifier,
          xcodeprojPath: path.resolve(
            scheme.containerPathBase,
            reference.ReferencedContainer.replace(/^container:/, '')
          ),
        })),
      ({ targetId, xcodeprojPath }) => `${xcodeprojPath}:${targetId}`
    )
      // Xcode builds a scheme without the buildables of a project that was removed, and the
      // container of a Swift package product is not a project.
      .filter(({ xcodeprojPath }) => fs.existsSync(path.join(xcodeprojPath, 'project.pbxproj')))
  );
}

interface WorkspaceGroup {
  location?: string;
  FileRef?: { location: string }[];
  Group?: WorkspaceGroup[];
}

async function findWorkspaceProjectsAsync(workspacePath: string): Promise<string[]> {
  const { Workspace } = xmlParser.parse(
    await fs.promises.readFile(path.join(workspacePath, 'contents.xcworkspacedata'), 'utf8')
  );
  const workspaceDirectory = path.dirname(workspacePath);
  // Xcode: "group:" is relative to the enclosing group, "container:" to the workspace directory.
  const resolveLocation = (location: string, groupDirectory: string): string =>
    location.startsWith('container:')
      ? path.resolve(workspaceDirectory, location.slice('container:'.length))
      : path.resolve(groupDirectory, location.replace(/^group:/, ''));
  const listFileLocations = (group: WorkspaceGroup, groupDirectory: string): string[] => [
    ...(group.FileRef ?? []).map(({ location }) => resolveLocation(location, groupDirectory)),
    ...(group.Group ?? []).flatMap(subgroup =>
      listFileLocations(subgroup, resolveLocation(subgroup.location ?? '', groupDirectory))
    ),
  ];
  return listFileLocations(Workspace ?? {}, workspaceDirectory).filter(
    location => path.extname(location) === '.xcodeproj'
  );
}

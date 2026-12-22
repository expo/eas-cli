import { IOSConfig } from '@expo/config-plugins';
import { UserError } from '@expo/eas-build-job';
import assert from 'node:assert';
import path from 'path';
import {
  PBXNativeTarget,
  XCBuildConfiguration,
  XcodeProject,
  project as parseProject,
} from 'xcode';
import { z } from 'zod';

import { ApplePlatform } from './platforms';

const { TargetType, getNativeTargets, isTargetOfType } = IOSConfig.Target;
const { getBuildConfigurationsForListId, unquote } = IOSConfig.XcodeUtils;

const PROVISIONED_PRODUCT_EXTENSIONS = ['.app', '.appex'];
// Xcode gives this product type to the iOS stub target that embeds the app of a watch-only app.
const WATCH_ONLY_APP_CONTAINER_PRODUCT_TYPE =
  'com.apple.product-type.application.watchapp2-container';

export interface XcodeTarget {
  id: string;
  name: string;
}

const XcodeTargetWithBundleIdentifierZ = z.object({
  id: z.string(),
  name: z.string(),
  bundleIdentifier: z.string(),
});
export const XcodeTargetsWithBundleIdentifierZ = z.array(XcodeTargetWithBundleIdentifierZ);

export type XcodeTargetWithBundleIdentifier = z.output<typeof XcodeTargetWithBundleIdentifierZ>;

interface PlatformFiltered {
  platformFilter?: string;
  platformFilters?: string[];
}

export function openXcodeProject(xcodeprojPath: string): XcodeProject {
  const pbxprojPath = path.join(xcodeprojPath, 'project.pbxproj');
  const project = parseProject(pbxprojPath);
  try {
    project.parseSync();
  } catch (err: any) {
    throw new UserError(
      'XCODE_PROJECT_UNREADABLE',
      `Failed to read the Xcode project file "${pbxprojPath}": ${err.message}. Check that the file is committed and that Xcode can open the project.`,
      { cause: err }
    );
  }
  return project;
}

export function findApplicationTargetById(
  project: XcodeProject,
  targetId: string
): XcodeTarget | undefined {
  const target = findNativeTarget(project, targetId);
  return target && isTargetOfType(target, TargetType.APPLICATION)
    ? { id: targetId, name: unquote(target.name) }
    : undefined;
}

export function findWatchOnlyAppContainer(
  project: XcodeProject,
  targetId: string
): XcodeTarget | undefined {
  const productReference = findNativeTarget(project, targetId)?.productReference;
  if (!productReference) {
    return undefined;
  }
  const container = listNativeTargets(project).find(
    ([, nativeTarget]) =>
      unquote(nativeTarget.productType) === WATCH_ONLY_APP_CONTAINER_PRODUCT_TYPE &&
      listCopyFilesEntries(project, nativeTarget).some(
        ({ fileRef }) => fileRef === productReference
      )
  );
  return container ? { id: container[0], name: unquote(container[1].name) } : undefined;
}

export function findDependencyTargets(
  project: XcodeProject,
  targetId: string,
  platformOfTarget?: ApplePlatform
): XcodeTarget[] {
  const dependencyTargetById = new Map<string, XcodeTarget>();
  const rootTarget = findNativeTarget(project, targetId);
  const visit = (parentTarget: PBXNativeTarget): void => {
    const dependencies: { value: string }[] = parentTarget.dependencies ?? [];
    for (const { value: dependencyId } of dependencies) {
      const dependency = project.getPBXGroupByKeyAndType(dependencyId, 'PBXTargetDependency') as {
        target?: string;
      } & PlatformFiltered;
      const [id, target] =
        listNativeTargets(project).find(
          ([nativeTargetId]) => nativeTargetId === dependency.target
        ) ?? [];
      if (!id || !target || dependencyTargetById.has(id)) {
        continue;
      }
      // Xcode finds implicit dependencies: it builds a dependency that its platform filter excludes
      // when a Copy Files entry of the parent copies the product of the dependency for the platform.
      if (
        platformOfTarget &&
        parentTarget === rootTarget &&
        !isForPlatform(dependency, platformOfTarget) &&
        !copiesProductForPlatform(project, parentTarget, target, platformOfTarget)
      ) {
        continue;
      }
      dependencyTargetById.set(id, { id, name: unquote(target.name) });
      visit(target);
    }
    for (const [id, target] of listTargetsEmbeddedForEveryPlatform(project, parentTarget)) {
      if (!dependencyTargetById.has(id)) {
        dependencyTargetById.set(id, { id, name: unquote(target.name) });
        visit(target);
      }
    }
  };
  if (rootTarget) {
    visit(rootTarget);
  }
  return [...dependencyTargetById.values()];
}

// Xcode also builds a target that has no target dependency when the parent embeds its product. When
// several targets have a product of that name, Xcode takes any of them and warns.
function listTargetsEmbeddedForEveryPlatform(
  project: XcodeProject,
  parentTarget: PBXNativeTarget
): ReturnType<typeof getNativeTargets> {
  return listCopyFilesEntries(project, parentTarget)
    .filter(({ platformFilter, platformFilters }) => !platformFilter && !platformFilters)
    .map(({ fileRef }) => readBuiltProductPath(findObject(project, 'PBXFileReference', fileRef)))
    .filter(
      productPath =>
        productPath && PROVISIONED_PRODUCT_EXTENSIONS.includes(path.extname(productPath))
    )
    .flatMap(productPath => {
      const targets = listNativeTargets(project).filter(
        ([, { productReference }]) =>
          readBuiltProductPath(findObject(project, 'PBXFileReference', productReference)) ===
          productPath
      );
      return targets.length === 1 ? targets : [];
    });
}

export function findEmbeddedProductNotBuiltBy(
  project: XcodeProject,
  applicationTarget: XcodeTarget,
  dependencyTargets: XcodeTarget[],
  platformOfApplication: ApplePlatform
): { targetName: string; productPath: string } | undefined {
  const nativeTargets = [applicationTarget, ...dependencyTargets].flatMap(({ id, name }) => {
    const nativeTarget = findNativeTarget(project, id);
    return nativeTarget ? [{ id, name, nativeTarget }] : [];
  });
  const productPathsOfTargets = new Set(
    nativeTargets.map(({ nativeTarget }) =>
      readBuiltProductPath(findObject(project, 'PBXFileReference', nativeTarget.productReference))
    )
  );
  for (const { id, name: targetName, nativeTarget } of nativeTargets) {
    for (const buildFile of listCopyFilesEntries(project, nativeTarget)) {
      if (id === applicationTarget.id && !isForPlatform(buildFile, platformOfApplication)) {
        continue;
      }
      const { fileRef: fileReferenceId } = buildFile;
      const productOfReferencedProject = findObject(project, 'PBXReferenceProxy', fileReferenceId);
      const productPath = readBuiltProductPath(
        productOfReferencedProject ?? findObject(project, 'PBXFileReference', fileReferenceId)
      );
      if (
        productPath &&
        PROVISIONED_PRODUCT_EXTENSIONS.includes(path.extname(productPath)) &&
        (productOfReferencedProject || !productPathsOfTargets.has(productPath))
      ) {
        return { targetName, productPath };
      }
    }
  }
  return undefined;
}

function listCopyFilesEntries(
  project: XcodeProject,
  nativeTarget: PBXNativeTarget
): ({ fileRef: string } & PlatformFiltered)[] {
  return nativeTarget.buildPhases
    .flatMap(
      ({ value: buildPhaseId }): { value: string }[] =>
        findObject(project, 'PBXCopyFilesBuildPhase', buildPhaseId)?.files ?? []
    )
    .flatMap(({ value: buildFileId }) => findObject(project, 'PBXBuildFile', buildFileId) ?? []);
}

function copiesProductForPlatform(
  project: XcodeProject,
  copyingTarget: PBXNativeTarget,
  producingTarget: PBXNativeTarget,
  platform: ApplePlatform
): boolean {
  const productPath = readBuiltProductPath(
    findObject(project, 'PBXFileReference', producingTarget.productReference)
  );
  return (
    productPath !== undefined &&
    listCopyFilesEntries(project, copyingTarget).some(
      buildFile =>
        isForPlatform(buildFile, platform) &&
        readBuiltProductPath(findObject(project, 'PBXFileReference', buildFile.fileRef)) ===
          productPath
    )
  );
}

// Xcode applies the key `platformFilter` only with these values and ignores any other value;
// the list in `platformFilters` has no such limit.
const PLATFORM_FILTER_VALUES_THAT_XCODE_APPLIES = ['ios', 'maccatalyst'];

function isForPlatform(
  { platformFilter, platformFilters }: PlatformFiltered,
  platform: ApplePlatform
): boolean {
  const filters =
    platformFilters?.map(unquote) ??
    [unquote(platformFilter ?? '')].filter(filter =>
      PLATFORM_FILTER_VALUES_THAT_XCODE_APPLIES.includes(filter)
    );
  return filters.length === 0 || filters.includes(platform.platformFilterValue);
}

function readBuiltProductPath(fileReference: Record<string, any> | undefined): string | undefined {
  return fileReference?.path && unquote(fileReference.sourceTree ?? '') === 'BUILT_PRODUCTS_DIR'
    ? unquote(fileReference.path)
    : undefined;
}

function findObject(
  project: XcodeProject,
  isa: string,
  id: string
): Record<string, any> | undefined {
  return (project.getPBXObject(isa) as Record<string, any> | undefined)?.[id];
}

export function getBuildConfigurations(
  project: XcodeProject,
  targetId: string
): XCBuildConfiguration[] {
  const target = findNativeTarget(project, targetId);
  return target
    ? getBuildConfigurationsForListId(project, target.buildConfigurationList).map(
        ([, buildConfiguration]) => buildConfiguration
      )
    : [];
}

export function overrideTargetBuildSettings(
  project: XcodeProject,
  {
    target,
    buildConfiguration,
    overrides,
  }: { target: XcodeTarget; buildConfiguration: string; overrides: Record<string, string> }
): void {
  const targetBuildSettings = getBuildConfigurations(project, target.id).find(
    ({ name }) => unquote(name) === buildConfiguration
  )?.buildSettings;
  assert(
    targetBuildSettings,
    `Target "${target.name}" has no build configuration named "${buildConfiguration}"`
  );
  const overriddenNames = Object.keys(overrides);
  for (const key of Object.keys(targetBuildSettings)) {
    if (isConditionalVariantOfAny(key, overriddenNames)) {
      delete targetBuildSettings[key];
    }
  }
  for (const name of overriddenNames) {
    targetBuildSettings[name] = quote(overrides[name]);
  }
}

function isConditionalVariantOfAny(buildSettingKey: string, names: string[]): boolean {
  const key = unquote(buildSettingKey);
  return names.some(name => key.startsWith(`${name}[`));
}

export function quote(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

function findNativeTarget(project: XcodeProject, targetId: string): PBXNativeTarget | undefined {
  return listNativeTargets(project).find(([id]) => id === targetId)?.[1];
}

function listNativeTargets(project: XcodeProject): ReturnType<typeof getNativeTargets> {
  return project.pbxNativeTargetSection() ? getNativeTargets(project) : [];
}

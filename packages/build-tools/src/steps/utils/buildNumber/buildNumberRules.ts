import { Platform } from '@expo/eas-build-job';
import { bunyan } from '@expo/logger';
import { compact } from 'lodash';

const MAX_ANDROID_VERSION_CODE = 2100000000;

export const BUILD_NUMBER_FORMAT: Record<
  Platform,
  { isValid: (buildNumber: string) => boolean; description: string }
> = {
  [Platform.IOS]: {
    isValid: buildNumber => /^\d+(\.\d+){0,2}$/.test(buildNumber),
    description: 'one to three whole numbers separated by periods',
  },
  [Platform.ANDROID]: {
    isValid: buildNumber =>
      /^\d+$/.test(buildNumber) &&
      Number(buildNumber) > 0 &&
      Number(buildNumber) <= MAX_ANDROID_VERSION_CODE,
    description: `a whole number from 1 to ${MAX_ANDROID_VERSION_CODE}`,
  },
};
const FIRST_BUILD_NUMBER = '1';

export function resolveNextBuildNumber({
  usedBuildNumbers,
  projectBuildNumber,
}: {
  usedBuildNumbers: string[];
  projectBuildNumber?: string;
}): string {
  if (
    usedBuildNumbers.length === 0 &&
    (projectBuildNumber === undefined || projectBuildNumber === FIRST_BUILD_NUMBER)
  ) {
    return FIRST_BUILD_NUMBER;
  }
  const highestBuildNumber = compact([...usedBuildNumbers, projectBuildNumber]).reduce(
    (highest, buildNumber) =>
      compareBuildNumbers(buildNumber, highest) > 0 ? buildNumber : highest
  );
  return incrementBuildNumber(highestBuildNumber);
}

function incrementBuildNumber(buildNumber: string): string {
  const components = buildNumber.split('.');
  const lastIndex = components.length - 1;
  components[lastIndex] = String(BigInt(components[lastIndex]) + 1n);
  return components.join('.');
}

export function dropUnusableBuildNumber(
  buildNumber: string | undefined,
  { source, platform, logger }: { source: string; platform: Platform; logger: bunyan }
): string | undefined {
  const { isValid, description } = BUILD_NUMBER_FORMAT[platform];
  if (buildNumber === undefined || isValid(buildNumber)) {
    return buildNumber;
  }
  logger.warn(
    `EAS does not count from ${source}, "${buildNumber}", because it is not ${description}.`
  );
  return undefined;
}

export function compareBuildNumbers(left: string, right: string): number {
  const leftComponents = left.split('.').map(BigInt);
  const rightComponents = right.split('.').map(BigInt);
  for (let index = 0; index < Math.max(leftComponents.length, rightComponents.length); index++) {
    const difference = (leftComponents[index] ?? 0n) - (rightComponents[index] ?? 0n);
    if (difference !== 0n) {
      return difference > 0n ? 1 : -1;
    }
  }
  return 0;
}

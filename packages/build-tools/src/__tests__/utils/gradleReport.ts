import { vol } from 'memfs';

import { runGradleCommand } from '../../steps/utils/android/gradle';
import { PackagedVariant } from '../../steps/utils/android/gradleVariants';
import { GRADLE_VERSIONS_REPORT_DIRECTORY_ENV } from '../../templates/GradleReadVersionsInitScript';

export function reportRow(overrides: Partial<PackagedVariant> = {}): PackagedVariant {
  return {
    projectDir: '/repository/app',
    projectPath: ':app',
    variant: 'release',
    applicationId: 'dev.expo.nativeapp',
    versionName: '1.2',
    versionCodes: [7],
    ...overrides,
  };
}

export function mockGradleReporting(rows: PackagedVariant[]): void {
  jest.mocked(runGradleCommand).mockImplementation(async ({ extraEnv }) => {
    vol.fromJSON(
      Object.fromEntries(rows.map((row, index) => [`row-${index}.json`, JSON.stringify(row)])),
      extraEnv![GRADLE_VERSIONS_REPORT_DIRECTORY_ENV]
    );
  });
}

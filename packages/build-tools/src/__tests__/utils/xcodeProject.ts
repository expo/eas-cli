import { DetectedXcodeProject } from '../../steps/functions/xcode/detectXcodeProject';

export function createTestDetectedXcodeProject(
  overrides: Partial<DetectedXcodeProject> = {}
): DetectedXcodeProject {
  return {
    projectFilePath: '/repository/MyApp.xcworkspace',
    scheme: 'MyApp',
    buildConfiguration: 'Release',
    xcodeprojPath: '/repository/MyApp.xcodeproj',
    sdk: 'iphoneos',
    destination: 'generic/platform=iOS',
    targets: [
      { id: 'APP', name: 'MyApp', bundleIdentifier: 'com.example.app' },
      { id: 'WIDGET', name: 'Widget', bundleIdentifier: 'com.example.app.widget' },
    ],
    buildSettingsOfTargets: [{}, {}],
    ...overrides,
  };
}

import { vol } from 'memfs';

import { getSwiftPMMarkerPath } from '../swiftPM';

describe(getSwiftPMMarkerPath, () => {
  it('returns the marker inside an .xcodeproj directory', () => {
    vol.fromJSON({
      '/app/ios/Podfile': '',
      '/app/ios/App.xcodeproj/project.pbxproj': '',
      '/app/ios/App.xcodeproj/.spm-injected.json': '{}',
    });

    expect(getSwiftPMMarkerPath('/app/ios')).toBe('/app/ios/App.xcodeproj/.spm-injected.json');
  });

  it('returns null when the iOS directory does not exist', () => {
    expect(getSwiftPMMarkerPath('/app/ios')).toBeNull();
  });

  it('returns null when the .xcodeproj directory has no marker', () => {
    vol.fromJSON({ '/app/ios/App.xcodeproj/project.pbxproj': '' });

    expect(getSwiftPMMarkerPath('/app/ios')).toBeNull();
  });

  it('ignores a marker outside the app .xcodeproj directory', () => {
    vol.fromJSON({
      '/app/ios/.spm-injected.json': '{}',
      '/app/ios/App.xcodeproj/project.pbxproj': '',
      '/app/ios/Pods/Pods.xcodeproj/.spm-injected.json': '{}',
    });

    expect(getSwiftPMMarkerPath('/app/ios')).toBeNull();
  });
});

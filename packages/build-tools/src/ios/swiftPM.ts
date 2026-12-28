import fs from 'fs';
import path from 'path';

// Mirrors getSwiftPMMarkerPath in expo/expo packages/@expo/cli/src/prebuild/setupSwiftPM.ts,
// so a build treats a project as SwiftPM exactly when expo prebuild does.
export function getSwiftPMMarkerPath(iosDir: string): string | null {
  let entries: string[];
  try {
    entries = fs.readdirSync(iosDir);
  } catch {
    return null;
  }
  return (
    entries
      .filter(entry => entry.endsWith('.xcodeproj'))
      .map(entry => path.join(iosDir, entry, '.spm-injected.json'))
      .find(markerPath => fs.existsSync(markerPath)) ?? null
  );
}

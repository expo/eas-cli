import { IOSConfig } from '@expo/config-plugins';
import resolveFrom from 'resolve-from';

import Log from '../../log';

// Prebuild names the Xcode target with the project's own config-plugins, and the sanitizer changed
// in SDK 58 ('Fotógrafos' -> 'Fotografos', was 'Fotgrafos'), so the bundled copy can disagree.
export function sanitizedNameForProject(projectDir: string, name: string): string {
  const projectConfigPluginsPath = resolveFrom.silent(projectDir, 'expo/config-plugins');
  let projectSanitizedName: ((name: string) => string) | undefined;
  if (projectConfigPluginsPath) {
    try {
      projectSanitizedName = require(projectConfigPluginsPath).IOSConfig?.XcodeUtils?.sanitizedName;
    } catch (error) {
      Log.debug(
        `Could not load expo/config-plugins from the project, using the bundled copy: ${error}`
      );
    }
  }
  return (projectSanitizedName ?? IOSConfig.XcodeUtils.sanitizedName)(name);
}

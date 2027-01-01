import semver from 'semver';

/** agent-device 0.22 moved both replay engines out of the daemon. */
export function getAgentDeviceReplayPlugins(version: string) {
  return semver.satisfies(version, '0.22.x', { includePrerelease: true })
    ? [
        { name: '@agent-device/replay', backend: 'ad' },
        { name: '@agent-device/maestro', backend: 'maestro' },
      ]
    : [];
}

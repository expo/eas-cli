// App config and its subprocesses use the diagnostic stream. Only the result goes over IPC.
const { ConfigError, getConfig, modifyConfigAsync } = require('@expo/config');

process.once('message', async request => {
  try {
    // Apply project settings after Node startup, as in the in-process config reader.
    for (const [key, value] of Object.entries(request.env ?? {})) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    const result = await evaluateAsync(request);
    try {
      process.send({ result }, finish);
    } catch {
      // Configs with functions used to work because JSON omits those properties.
      process.send({ result: JSON.parse(JSON.stringify(result)) }, finish);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const configErrorCode = error instanceof ConfigError ? error.code : undefined;
    process.send({ error: message, configErrorCode }, finish);
  }
});

async function evaluateAsync({
  operation,
  projectDir,
  options,
  modifications,
  ignoreExistingNativeFiles,
}) {
  switch (operation) {
    case 'read':
      return getConfig(projectDir, options).exp;
    case 'modify':
      return await modifyConfigAsync(projectDir, modifications, options);
    case 'entitlements': {
      const { getPrebuildConfigAsync } = require('@expo/prebuild-config');
      const { compileModsAsync } = require('@expo/config-plugins');
      const { exp } = await getPrebuildConfigAsync(projectDir, { platforms: ['ios'] });
      const config = await compileModsAsync(exp, {
        projectRoot: projectDir,
        platforms: ['ios'],
        introspect: true,
        ignoreExistingNativeFiles,
      });
      return config.ios?.entitlements ?? {};
    }
    default:
      throw new Error('Unknown config worker operation');
  }
}

// Once IPC has flushed, drain diagnostics and exit even if a plugin left open handles.
function finish(error) {
  process.stdout.write('', () => {
    process.stderr.write('', () => process.exit(error ? 1 : 0));
  });
}

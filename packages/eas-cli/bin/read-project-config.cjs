// App config and its subprocesses use the diagnostic stream. Only the result goes over IPC.
const { getConfig, modifyConfigAsync } = require('@expo/config');

process.once('message', async ({ projectDir, options, env, modifications }) => {
  try {
    // Apply project settings after Node startup, as in the in-process config reader.
    for (const [key, value] of Object.entries(env ?? {})) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    const result =
      modifications === undefined
        ? getConfig(projectDir, options).exp
        : await modifyConfigAsync(projectDir, modifications, options);
    try {
      process.send({ result }, finish);
    } catch {
      // Configs with functions used to work because JSON omits those properties.
      process.send({ result: JSON.parse(JSON.stringify(result)) }, finish);
    }
  } catch (error) {
    process.send({ error: error instanceof Error ? error.message : String(error) }, finish);
  }
});

// Once IPC has flushed, drain diagnostics and exit even if a plugin left open handles.
function finish(error) {
  process.stdout.write('', () => {
    process.stderr.write('', () => process.exit(error ? 1 : 0));
  });
}

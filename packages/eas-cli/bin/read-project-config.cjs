// App config and its subprocesses use the diagnostic stream. Only the result goes over IPC.
const { getConfig } = require('@expo/config');

process.once('message', ({ projectDir, options, env }) => {
  try {
    // Apply project settings after Node startup, as in the in-process config reader.
    for (const [key, value] of env) {
      if (value === null) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    process.send({ exp: getConfig(projectDir, options).exp }, finish);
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

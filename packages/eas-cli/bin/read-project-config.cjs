// App config and config plugins may write directly to stdout or start subprocesses.
// Keep their output on the diagnostic stream and send the config over Node IPC.
const { getConfig } = require('@expo/config');

const [projectDir, options] = process.argv.slice(2);
try {
  const { exp } = getConfig(projectDir, JSON.parse(options));
  process.send({ exp });
} catch (error) {
  process.send({ error: error instanceof Error ? error.message : String(error) });
}

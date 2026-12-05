const fs = require('node:fs');

process.on('SIGTERM', () => {});
fs.writeFileSync(process.argv[2], 'ready');
setInterval(() => {}, 1000);

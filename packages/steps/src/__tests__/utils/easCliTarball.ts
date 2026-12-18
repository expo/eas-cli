import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import net, { AddressInfo } from 'net';
import path from 'path';

export const EAS_CLI_BIN_PATH_IN_TARBALL = 'node_modules/eas-cli/bin/run';

export const FAKE_NPM = `#!/usr/bin/env bash
if [ "$1 $2" != "view eas-cli@latest" ] || [ -z "$FAKE_LATEST_VERSION" ]; then
  exit 1
fi
echo "\\"$FAKE_LATEST_VERSION\\""
`;

export function createNodeModulesTarball({
  workDir,
  files,
}: {
  workDir: string;
  files: Record<string, string>;
}): Buffer {
  const sourceDir = fs.mkdtempSync(path.join(workDir, 'tarball-'));
  for (const [relativePath, contents] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(sourceDir, relativePath)), { recursive: true });
    fs.writeFileSync(path.join(sourceDir, relativePath), contents);
  }
  const tarballPath = `${sourceDir}.tar.gz`;
  execFileSync('tar', ['-czf', tarballPath, '-C', sourceDir, 'node_modules']);
  return fs.readFileSync(tarballPath);
}

export interface FileServer {
  baseUrl: string;
  files: Map<string, Buffer>;
  requestedPaths: string[];
  closeAsync: () => Promise<void>;
}

export async function startFileServerAsync(): Promise<FileServer> {
  const files = new Map<string, Buffer>();
  const requestedPaths: string[] = [];
  const server = http.createServer((req, res) => {
    const requestPath = req.url ?? '';
    requestedPaths.push(requestPath);
    const body = files.get(requestPath);
    res.statusCode = body ? 200 : 404;
    res.end(body);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/`,
    files,
    requestedPaths,
    closeAsync: async () => {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

export async function startCloseDelimitedServerAsync(
  body: Buffer
): Promise<{ baseUrl: string; closeAsync: () => Promise<void> }> {
  const server = net.createServer(socket => {
    socket.once('data', () => {
      socket.write('HTTP/1.0 200 OK\r\nContent-Type: application/gzip\r\n\r\n');
      socket.end(body);
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/`,
    closeAsync: async () => {
      await new Promise(resolve => server.close(resolve));
    },
  };
}

import { Environment } from '../constants';

describe('config', () => {
  const originalEnvironment = process.env.ENVIRONMENT;

  afterEach(() => {
    process.env.ENVIRONMENT = originalEnvironment;
    jest.resetModules();
  });

  it('reads object-scoped artifact URLs from the private runner configuration', () => {
    const urls = { ['a'.repeat(64)]: 'https://storage.example.test/object' };
    const previous = process.env.WORKER_RUNTIME_CONFIG_BASE64;
    try {
      process.env.WORKER_RUNTIME_CONFIG_BASE64 = Buffer.from(
        JSON.stringify({ aimAndroidArtifactUrls: urls })
      ).toString('base64');
      jest.isolateModules(() =>
        expect(require('../config').default.aimAndroidArtifactUrls).toEqual(urls)
      );
    } finally {
      if (previous === undefined) {
        delete process.env.WORKER_RUNTIME_CONFIG_BASE64;
      } else {
        process.env.WORKER_RUNTIME_CONFIG_BASE64 = previous;
      }
    }
  });

  it.each([
    [Environment.DEVELOPMENT, 'http://localhost:4999/logs/'],
    [Environment.STAGING, 'https://staging-logs.expo.dev/logs/'],
    [Environment.PRODUCTION, 'https://logs.expo.dev/logs/'],
    [Environment.TEST, null],
  ])('uses the expected EAS Logs URL in %s', (environment, expectedBaseUrl) => {
    process.env.ENVIRONMENT = environment;

    jest.isolateModules(() => {
      const config = require('../config').default;
      expect(config.loggers.http.baseUrl).toBe(expectedBaseUrl);
    });
  });

  it.each([
    [Environment.DEVELOPMENT, 'ws://localhost:8787'],
    [Environment.STAGING, 'wss://staging-mcp.expo.dev'],
    [Environment.PRODUCTION, 'wss://mcp.expo.dev'],
    [Environment.TEST, 'ws://localhost:8787'],
  ])('uses the expected MCP server URL in %s', (environment, expectedMcpServerUrl) => {
    process.env.ENVIRONMENT = environment;

    jest.isolateModules(() => {
      const config = require('../config').default;
      expect(config.mcpServerUrl).toBe(expectedMcpServerUrl);
    });
  });
});

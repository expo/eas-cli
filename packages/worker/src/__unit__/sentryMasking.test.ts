import { EnvironmentSecretType } from '@expo/eas-build-job';
import http from 'node:http';
import { AddressInfo } from 'node:net';

const SECRET = 'hunter2-secret-value';
const MASK = '*'.repeat(SECRET.length);

// Runs the real Sentry SDK against a local server, because the SDK shortens and copies values
// between `capture` and the request.
describe('events sent to Sentry', () => {
  let server: http.Server;
  let bodies: string[];
  let sentry: typeof import('../sentry').default;
  let addBuildLogMask: (secret: string) => void;

  beforeEach(async () => {
    bodies = [];
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        bodies.push(Buffer.concat(chunks).toString());
        res.end('{}');
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));

    jest.resetModules();
    const config = require('../config').default;
    config.sentry.dsn = `http://key@127.0.0.1:${(server.address() as AddressInfo).port}/1`;
    sentry = require('../sentry').default;
    const { createBuildLoggerWithSecretsFilter } = require('../logger');
    ({ addBuildLogMask } = await createBuildLoggerWithSecretsFilter({
      environmentSecrets: [{ name: 'TOKEN', value: SECRET, type: EnvironmentSecretType.STRING }],
    }));
  });

  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  async function sentEventAsync(): Promise<any> {
    await sentry.flush();
    const events = bodies
      .flatMap(body => body.split('\n').map(line => JSON.parse(line)))
      .filter(item => item.event_id && item.platform);
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(SECRET);
    return events[0];
  }

  it('masks secrets in the message, the error, its cause and the extras', async () => {
    sentry.capture(
      `step with ${SECRET} failed`,
      new Error(`curl ${SECRET} exited with 1`, { cause: new Error(`cause ${SECRET}`) }),
      { extras: { stderr: `token: ${SECRET}`, errorMetadata: { nested: [SECRET] } } }
    );

    const event = await sentEventAsync();
    expect(event.exception.values.map((exception: any) => exception.value)).toEqual([
      `cause ${MASK}`,
      `curl ${MASK} exited with 1`,
    ]);
    expect(event.extra).toMatchObject({
      message: `step with ${MASK} failed`,
      stderr: `token: ${MASK}`,
      errorMetadata: { nested: [MASK] },
    });
  });

  it('masks secrets in an event without an error', async () => {
    sentry.capture(`no error, ${SECRET}`);

    expect((await sentEventAsync()).message).toBe(`no error, ${MASK}`);
  });

  it('masks secrets that a step adds during the job', async () => {
    addBuildLogMask('leased-token');
    sentry.capture('failed', new Error('request with leased-token failed'));

    expect((await sentEventAsync()).exception.values[0].value).toBe(
      'request with ************ failed'
    );
  });

  it('masks a secret at the length limit of an error message', async () => {
    sentry.capture('failed', new Error(`${'x'.repeat(240)}${SECRET}`));

    expect((await sentEventAsync()).exception.values[0].value).toBe(
      `${'x'.repeat(240)}${'*'.repeat(10)}...`
    );
  });

  it('masks a secret at the length limit of the command output', async () => {
    addBuildLogMask('first line\nsecond line');
    const end = 'x'.repeat(9_990);
    sentry.capture('failed', new Error('failed'), {
      extras: { stderr: `first line\nsecond line${end}` },
    });

    expect((await sentEventAsync()).extra.stderr).toBe(`${'*'.repeat(10)}${end}`);
  });

  it('masks a secret in an error message line that looks like a stack frame', async () => {
    addBuildLogMask('https://example.com/hooks/credential');
    sentry.capture('failed', new Error('failed\nrequest at https://example.com/hooks/credential'));

    expect(JSON.stringify(await sentEventAsync())).not.toContain('credential');
  });

  it('keeps the event readable when a secret is a part of a Sentry field name', async () => {
    addBuildLogMask('es');
    addBuildLogMask('us');
    await fetch(`http://localhost:${(server.address() as AddressInfo).port}/`);
    bodies = [];
    sentry.capture('failed', new Error('yes'));

    const event = await sentEventAsync();
    expect(event.exception.values[0]).toMatchObject({ type: 'Error', value: 'y**' });
    expect(event.breadcrumbs.at(-1).data.status_code).toBe(200);
  });

  it('keeps tags', async () => {
    addBuildLogMask('1234');
    sentry.capture('failed', new Error('failed'), { tags: { errorCode: 'E1234' } });

    expect((await sentEventAsync()).tags.errorCode).toBe('E1234');
  });

  it.each(['http', 'fetch'])('masks a request that %s made before the event', async client => {
    // The SDK records no request to the host of its DSN, so this one uses another name of the server.
    const { port } = server.address() as AddressInfo;
    const url = `http://localhost:${port}/${SECRET}?signature=not-a-job-secret`;
    if (client === 'fetch') {
      await (await fetch(url)).text();
    } else {
      await new Promise<void>((resolve, reject) => {
        http
          .get(url, res => {
            res.resume();
            res.on('end', resolve);
          })
          .on('error', reject);
      });
    }
    bodies = [];
    sentry.capture('failed');

    const event = await sentEventAsync();
    expect(event.breadcrumbs.at(-1).data.url).toBe(`http://localhost:${port}/${MASK}`);
    expect(JSON.stringify(event)).not.toContain('not-a-job-secret');
  });
});

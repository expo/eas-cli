import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { downloadSimulatorFileAsync } from '../download';
import { fetchSimulatorResponseAsync } from '../http';
import {
  downloadNetworkCaptureAsync,
  getNetworkRequestAsync,
  listNetworkRequestsAsync,
  streamNetworkRequestsAsync,
} from '../networkRequests';
import { fetchSimulatorPreviewJsonAsync } from '../preview';

const request = {
  _captureId: 'r1',
  startedDateTime: '2026-12-02T00:00:00Z',
  time: 1,
  request: { method: 'GET', url: 'https://example.test', bodySize: 0 },
  response: { status: 200, bodySize: 0 },
};

const event = {
  type: 'finished',
  request: {
    id: 'r1',
    startedAt: 1000,
    method: 'GET',
    url: 'https://example.test',
    status: 200,
    durationMs: 1,
    requestBytes: 0,
    responseBytes: 0,
  },
};

it.each(['chunked', 'content-length'])(
  'rejects interrupted %s simulator responses',
  async framing => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'simulator-response-'));
    const server = createServer((req, res) => {
      const sse = req.url === '/network-capture';
      const body = sse ? `data: ${JSON.stringify(event)}\n\n` : `${JSON.stringify(request)}\n`;
      res.setHeader('Content-Type', sse ? 'text/event-stream' : 'application/json');
      if (framing === 'content-length') {
        res.setHeader('Content-Length', Buffer.byteLength(body) + 1);
      }
      res.write(body, () => {
        res.destroy();
      });
    });
    try {
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      const baseUrl = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      const preview = { baseUrl, deviceRunSessionId: 'session', token: 'preview-token' };
      const onRequest = jest.fn();
      await expect(listNetworkRequestsAsync(preview, { limit: 1 })).rejects.toThrow(
        'Could not read the network capture'
      );
      await expect(getNetworkRequestAsync(preview, '1')).rejects.toThrow(
        'Could not read the network capture'
      );
      await expect(
        streamNetworkRequestsAsync(preview, onRequest, new AbortController().signal)
      ).rejects.toThrow('preview stream ended unexpectedly');
      expect(onRequest).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }));
      await expect(fetchSimulatorPreviewJsonAsync(preview, '/crashes')).rejects.toThrow(
        'Could not read the simulator preview API response'
      );
      const har = path.join(directory, 'capture.har');
      await expect(downloadNetworkCaptureAsync(preview, har)).rejects.toThrow('Could not save');
      await expect(stat(har)).rejects.toMatchObject({ code: 'ENOENT' });
      const artifact = path.join(directory, 'report.ips');
      await expect(
        downloadSimulatorFileAsync(artifact, signal =>
          fetchSimulatorResponseAsync(new URL('/artifact', baseUrl).href, {
            signal,
            timeout: 1_000,
            redirect: 'follow',
          })
        )
      ).rejects.toThrow('Could not save');
      await expect(stat(artifact)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve =>
        server.close(() => {
          resolve();
        })
      );
      await rm(directory, { recursive: true, force: true });
    }
  }
);

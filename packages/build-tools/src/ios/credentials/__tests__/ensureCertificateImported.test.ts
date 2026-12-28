import { errors } from '@expo/eas-build-job';
import { createLogger } from '@expo/logger';
import spawn, { SpawnResult } from '@expo/turtle-spawn';

import { runFastlane } from '../../fastlane';
import Keychain from '../keychain';

jest.mock('../../fastlane');
jest.mock('@expo/turtle-spawn');

const spawnMock = jest.mocked(spawn);
const logger = createLogger({ name: 'test' });
const teamId = 'TESTTEAMID';
const fingerprint = '0123456789ABCDEF0123456789ABCDEF01234567';

const result = (stdout: string): SpawnResult => ({
  stdout,
  stderr: '',
  output: [stdout, ''],
  pid: 1,
  status: 0,
  signal: null,
});

function mockFindIdentity({ valid, all }: { valid: string; all: string }): void {
  spawnMock.mockImplementation((async (_command: string, args: string[]) =>
    result(args.includes('-v') ? valid : all)) as unknown as typeof spawn);
}

let keychain: Keychain;

beforeEach(async () => {
  spawnMock.mockReset();
  jest.mocked(runFastlane).mockResolvedValueOnce(result(''));
  keychain = new Keychain();
  await keychain.create({ logger });
});

it('passes when the certificate is a valid identity', async () => {
  mockFindIdentity({
    valid: `  1) ${fingerprint} "iPhone Distribution: Example (${teamId})"\n     1 valid identities found\n`,
    all: '',
  });

  await expect(keychain.ensureCertificateImported({ teamId, fingerprint })).resolves.toBe(
    undefined
  );
});

it('reports a user error when Apple revoked the certificate', async () => {
  mockFindIdentity({
    valid: '     0 valid identities found\n',
    all: `Policy: Code Signing\n  Matching identities\n  1) ${fingerprint} "iPhone Distribution: Example (${teamId})" (CSSMERR_TP_CERT_REVOKED)\n     1 identities found\n`,
  });

  const promise = keychain.ensureCertificateImported({ teamId, fingerprint });
  await expect(promise).rejects.toBeInstanceOf(errors.UserError);
  await expect(promise).rejects.toMatchObject({
    errorCode: 'EAS_BUILD_DISTRIBUTION_CERTIFICATE_REVOKED',
  });
  await expect(promise).rejects.toThrow('Run "eas credentials"');
});

it('names the macOS reason when the certificate is invalid for another reason', async () => {
  mockFindIdentity({
    valid: '     0 valid identities found\n',
    all: `  1) ${fingerprint} "iPhone Distribution: Example (${teamId})" (CSSMERR_TP_CERT_EXPIRED)\n`,
  });

  await expect(keychain.ensureCertificateImported({ teamId, fingerprint })).rejects.toThrow(
    `Distribution certificate with fingerprint ${fingerprint} hasn't been imported successfully (macOS reported CSSMERR_TP_CERT_EXPIRED)`
  );
});

it('keeps the import error when the certificate is missing from the keychain', async () => {
  mockFindIdentity({
    valid: '     0 valid identities found\n',
    all: '     0 identities found\n',
  });

  await expect(keychain.ensureCertificateImported({ teamId, fingerprint })).rejects.toThrow(
    new Error(
      `Distribution certificate with fingerprint ${fingerprint} hasn't been imported successfully`
    )
  );
});

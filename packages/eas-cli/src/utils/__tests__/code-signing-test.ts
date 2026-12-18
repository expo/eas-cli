import { isMLDSA87Supported } from '@expo/code-signing-certificates';
import { ExpoConfig } from '@expo/config';
import crypto from 'crypto';
import FormData from 'form-data';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { Headers, Response } from '../../fetch';
import { PartialManifest } from '../../graphql/generated';
import {
  assertCertificatePEMIsReadableByDevices,
  checkManifestBodyAgainstUpdateInfoGroup,
  getCodeSigningInfoAsync,
  getKeyAndCertificateFromPathsAsync,
  getManifestBodyAsync,
  signBody,
} from '../code-signing';

const rsaCertificatePath = path.join(__dirname, './fixtures/test-certificate.pem');
const rsaPrivateKeyPath = path.join(__dirname, './fixtures/test-private-key.pem');
const mldsa87CertificatePath = path.join(__dirname, './fixtures/test-mldsa87-certificate.pem');
const mldsa87PrivateKeyPath = path.join(__dirname, './fixtures/test-mldsa87-private-key.pem');

// ML-DSA-87 needs Node.js 24.7.0 or later. On older versions, only the error is tested.
const describeWithMLDSA87 = isMLDSA87Supported() ? describe : describe.skip;
const describeWithoutMLDSA87 = isMLDSA87Supported() ? describe.skip : describe;

// `alg` is a string here because the app config types may not list every supported algorithm.
function createConfig(codeSigningCertificate: string, alg: string): ExpoConfig {
  return {
    name: 'wat',
    slug: 'test',
    updates: { codeSigningCertificate, codeSigningMetadata: { alg, keyid: 'main' } },
  } as ExpoConfig;
}

function generateMultipartBody(stringifiedManifest: string): FormData {
  const form = new FormData();
  // This generates a 26 + 24 character boundary similar to those used by Firefox and form-data.
  let boundary = '-----ExpoManifestBoundary-';
  for (let i = 0; i < 24; i++) {
    boundary += Math.floor(Math.random() * 16).toString(16);
  }
  form.setBoundary(boundary);
  form.append('manifest', stringifiedManifest, {
    contentType: 'application/json',
  });
  form.append('extensions', JSON.stringify({}), {
    contentType: 'application/json',
  });
  return form;
}

describe(getCodeSigningInfoAsync, () => {
  it.each(['expo-root', 'expo-go', '  ', 'bad\nkey'])(
    'rejects invalid project key ID %j before signing',
    async keyid => {
      const config = createConfig(rsaCertificatePath, 'rsa-v1_5-sha256');
      config.updates!.codeSigningMetadata!.keyid = keyid;
      await expect(getCodeSigningInfoAsync(config, rsaPrivateKeyPath)).rejects.toThrow('keyid');
    }
  );

  it('returns undefined when codeSigningCertificate and private key path are not specified', async () => {
    await expect(
      getCodeSigningInfoAsync(
        {
          name: 'wat',
          slug: 'test',
        },
        undefined
      )
    ).resolves.toBeUndefined();
  });

  it.each(['rsa-v1_5-sha256', 'ml-dsa-87'])(
    'throws when codeSigningMetadata with alg %s is specified without codeSigningCertificate',
    async alg => {
      await expect(
        getCodeSigningInfoAsync(
          {
            name: 'wat',
            slug: 'test',
            updates: { codeSigningMetadata: { alg, keyid: 'main' } },
          } as ExpoConfig,
          undefined
        )
      ).rejects.toThrow(
        'updates.codeSigningMetadata is set in the resolved app config, but updates.codeSigningCertificate is not, so code signing is off'
      );
    }
  );

  it('throws when private key path is specified without codeSigningCertificate', async () => {
    await expect(
      getCodeSigningInfoAsync(
        {
          name: 'wat',
          slug: 'test',
        },
        'test'
      )
    ).rejects.toThrow(
      '--private-key-path was specified, but updates.codeSigningCertificate is not set in the resolved app config'
    );
  });

  it('throws when codeSigningMetadata is not specified for EAS', async () => {
    await expect(
      getCodeSigningInfoAsync(
        {
          name: 'wat',
          slug: 'test',
          updates: {
            codeSigningCertificate: 'wat',
          },
        },
        'test'
      )
    ).rejects.toThrow(
      'Must specify codeSigningMetadata under the "updates" field of your app config file to use EAS code signing'
    );
  });

  it('throws when the algorithm is not supported', async () => {
    await expect(
      getCodeSigningInfoAsync(createConfig(rsaCertificatePath, 'rsa-pss-sha256'), rsaPrivateKeyPath)
    ).rejects.toThrow(
      'Unsupported code signing algorithm "rsa-pss-sha256" in updates.codeSigningMetadata.alg of your app config. Set it to the algorithm of your code signing certificate. Supported algorithms: rsa-v1_5-sha256, ml-dsa-87.'
    );
  });

  it('throws when the algorithm is ML-DSA-87 and the certificate contains an RSA key', async () => {
    await expect(
      getCodeSigningInfoAsync(createConfig(rsaCertificatePath, 'ml-dsa-87'), rsaPrivateKeyPath)
    ).rejects.toThrow(
      'updates.codeSigningMetadata.alg is "ml-dsa-87" in your app config, but the code signing certificate at updates.codeSigningCertificate contains an RSA key. An update signed this way would be rejected by the app. Set alg to "rsa-v1_5-sha256", or generate a certificate for "ml-dsa-87".'
    );
  });

  it('signs with RSA when the algorithm is rsa-v1_5-sha256', async () => {
    const codeSigningInfo = await getCodeSigningInfoAsync(
      createConfig(rsaCertificatePath, 'rsa-v1_5-sha256'),
      rsaPrivateKeyPath
    );
    expect(codeSigningInfo?.codeSigningMetadata).toEqual({ alg: 'rsa-v1_5-sha256', keyid: 'main' });

    const signature = Buffer.from(signBody('{"hello":"world"}', codeSigningInfo!), 'base64');
    expect(
      crypto.verify(
        'RSA-SHA256',
        Buffer.from('{"hello":"world"}', 'utf-8'),
        codeSigningInfo!.certificate.publicKey,
        signature
      )
    ).toBe(true);
  });

  describeWithMLDSA87('with an ML-DSA-87 certificate', () => {
    it('signs with ML-DSA-87 when the algorithm is ml-dsa-87', async () => {
      const codeSigningInfo = await getCodeSigningInfoAsync(
        createConfig(mldsa87CertificatePath, 'ml-dsa-87'),
        mldsa87PrivateKeyPath
      );
      expect(codeSigningInfo?.codeSigningMetadata).toEqual({ alg: 'ml-dsa-87', keyid: 'main' });

      const signature = Buffer.from(signBody('{"hello":"world"}', codeSigningInfo!), 'base64');
      expect(signature).toHaveLength(4627);
      expect(
        crypto.verify(
          null,
          Buffer.from('{"hello":"world"}', 'utf-8'),
          codeSigningInfo!.certificate.publicKey,
          signature
        )
      ).toBe(true);
    });

    it('throws when apps cannot read the form of the certificate file', async () => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-cli-code-signing-'));
      const singleLineCertificatePath = path.join(directory, 'certificate.pem');
      fs.writeFileSync(
        singleLineCertificatePath,
        fs.readFileSync(mldsa87CertificatePath, 'utf8').replace(/\n/g, '')
      );
      try {
        await expect(
          getKeyAndCertificateFromPathsAsync({
            codeSigningCertificatePath: singleLineCertificatePath,
            privateKeyPath: mldsa87PrivateKeyPath,
          })
        ).rejects.toThrow('is not in the form that apps can read');
      } finally {
        fs.rmSync(directory, { recursive: true });
      }
    });

    it('throws when the algorithm is rsa-v1_5-sha256', async () => {
      await expect(
        getCodeSigningInfoAsync(
          createConfig(mldsa87CertificatePath, 'rsa-v1_5-sha256'),
          mldsa87PrivateKeyPath
        )
      ).rejects.toThrow(
        'updates.codeSigningMetadata.alg is "rsa-v1_5-sha256" in your app config, but the code signing certificate at updates.codeSigningCertificate contains an ML-DSA-87 key. An update signed this way would be rejected by the app. Set alg to "ml-dsa-87", or generate a certificate for "rsa-v1_5-sha256".'
      );
    });
  });

  describeWithoutMLDSA87(
    'with an ML-DSA-87 certificate on a Node.js version without ML-DSA-87',
    () => {
      it('throws an error that names the required Node.js version', async () => {
        await expect(
          getCodeSigningInfoAsync(
            createConfig(mldsa87CertificatePath, 'ml-dsa-87'),
            mldsa87PrivateKeyPath
          )
        ).rejects.toThrow('ML-DSA-87 keys and certificates need Node.js 24.7.0 or later');
      });
    }
  );
});

describe(getKeyAndCertificateFromPathsAsync, () => {
  it('throws an informative error when file at either path does not exist', async () => {
    const codeSigningCertificatePath = path.join(
      __dirname,
      './fixtures/certificate-path-not-exist.pem'
    );
    const privateKeyPath = path.join(__dirname, './fixtures/test-private-key.pem');
    await expect(
      getKeyAndCertificateFromPathsAsync({
        codeSigningCertificatePath,
        privateKeyPath,
      })
    ).rejects.toThrow(
      `Code signing certificate cannot be read from path: ${codeSigningCertificatePath}`
    );

    const codeSigningCertificatePath2 = path.join(__dirname, './fixtures/test-certificate.pem');
    const privateKeyPath2 = path.join(__dirname, './fixtures/private-key-path-not-exist.pem');
    await expect(
      getKeyAndCertificateFromPathsAsync({
        codeSigningCertificatePath: codeSigningCertificatePath2,
        privateKeyPath: privateKeyPath2,
      })
    ).rejects.toThrow(`Code signing private key cannot be read from path: ${privateKeyPath2}`);
  });

  it('loads certificate and private key', async () => {
    const result = await getKeyAndCertificateFromPathsAsync({
      codeSigningCertificatePath: path.join(__dirname, './fixtures/test-certificate.pem'),
      privateKeyPath: path.join(__dirname, './fixtures/test-private-key.pem'),
    });
    expect(result.certificate).not.toBe(null);
    expect(result.privateKey).not.toBe(null);
  });

  it('validates certificate and private key', async () => {
    await expect(
      getKeyAndCertificateFromPathsAsync({
        codeSigningCertificatePath: path.join(__dirname, './fixtures/invalid-certificate.pem'),
        privateKeyPath: path.join(__dirname, './fixtures/invalid-private-key.pem'),
      })
    ).rejects.toThrow('Certificate validity expired');
  });
});

describe(assertCertificatePEMIsReadableByDevices, () => {
  const certificatePEM = fs.readFileSync(mldsa87CertificatePath, 'utf8');
  const base64 = certificatePEM
    .split('\n')
    .filter(line => line && !line.startsWith('-----'))
    .join('');
  const error = `The code signing certificate at certificate.pem is not in the form that apps can read`;

  it('accepts a certificate from codesigning:generate', () => {
    expect(() => {
      assertCertificatePEMIsReadableByDevices(certificatePEM, 'certificate.pem');
    }).not.toThrow();
  });

  it('accepts Windows line endings', () => {
    expect(() => {
      assertCertificatePEMIsReadableByDevices(
        certificatePEM.replace(/\n/g, '\r\n'),
        'certificate.pem'
      );
    }).not.toThrow();
  });

  it('throws when the certificate is on one line', () => {
    expect(() => {
      assertCertificatePEMIsReadableByDevices(
        `-----BEGIN CERTIFICATE-----${base64}-----END CERTIFICATE-----`,
        'certificate.pem'
      );
    }).toThrow(error);
  });

  it('throws when the PEM label is not CERTIFICATE', () => {
    expect(() => {
      assertCertificatePEMIsReadableByDevices(
        certificatePEM.replace(/CERTIFICATE-----/g, 'X509 CERTIFICATE-----'),
        'certificate.pem'
      );
    }).toThrow(error);
  });

  it('throws when the file contains two certificates', () => {
    expect(() => {
      assertCertificatePEMIsReadableByDevices(certificatePEM + certificatePEM, 'certificate.pem');
    }).toThrow(error);
  });

  it('throws when a line has trailing whitespace', () => {
    expect(() => {
      assertCertificatePEMIsReadableByDevices(
        certificatePEM.replace('-----BEGIN CERTIFICATE-----\n', '-----BEGIN CERTIFICATE----- \n'),
        'certificate.pem'
      );
    }).toThrow(error);
  });
});

describe(getManifestBodyAsync, () => {
  it('gets multipart manifest body', async () => {
    const stringifiedManifest = JSON.stringify({ hello: 'world' });
    const form = generateMultipartBody(stringifiedManifest);

    const body = await getManifestBodyAsync({
      arrayBuffer: async () => new Uint8Array(form.getBuffer()).buffer,
      headers: new Headers({
        'content-type': `multipart/mixed; boundary=${form.getBoundary()}`,
      }),
    } as any as Response);

    expect(body).toEqual(stringifiedManifest);
  });
});

describe(checkManifestBodyAgainstUpdateInfoGroup, () => {
  it('returns void when valid', () => {
    const manifestResponseBodyJSON = JSON.stringify({
      extra: {
        expoClient: {
          test: 'wat',
        },
      },
      launchAsset: {
        hash: '1',
        contentType: 'test/hex',
        key: '1',
      },
      assets: [
        {
          hash: '2',
          contentType: 'test/hex',
          key: '2',
        },
      ],
    });
    const partialManifest: PartialManifest = {
      extra: {
        expoClient: {
          test: 'wat',
        },
      },
      launchAsset: {
        fileSHA256: '1',
        contentType: 'test/hex',
        bundleKey: '1',
        storageKey: 'wat',
      },
      assets: [
        {
          fileSHA256: '2',
          contentType: 'test/hex',
          bundleKey: '2',
          storageKey: 'wat',
        },
      ],
    };
    expect(() => {
      checkManifestBodyAgainstUpdateInfoGroup(manifestResponseBodyJSON, partialManifest);
    }).not.toThrow();
  });

  it.each(['type', 'parameters'])('throws when the manifest has the directive field %s', key => {
    const manifestResponseBodyJSON = JSON.stringify({
      extra: { expoClient: { test: 'wat' } },
      launchAsset: { hash: '1', contentType: 'test/hex', key: '1' },
      assets: [],
      type: key === 'type' ? 'rollBackToEmbedded' : undefined,
      parameters: key === 'parameters' ? { commitTime: '2099-01-01T00:00:00.000Z' } : undefined,
    });
    const partialManifest: PartialManifest = {
      extra: { expoClient: { test: 'wat' } },
      launchAsset: {
        fileSHA256: '1',
        contentType: 'test/hex',
        bundleKey: '1',
        storageKey: 'wat',
      },
      assets: [],
    };
    expect(() => {
      checkManifestBodyAgainstUpdateInfoGroup(manifestResponseBodyJSON, partialManifest);
    }).toThrow(
      `Code signing manifest integrity error: The manifest being signed contains the field "${key}", which belongs to a directive and not to a manifest`
    );
  });

  it('throws when extra.expoClient is tampered with', () => {
    const manifestResponseBodyJSON = JSON.stringify({
      extra: {
        expoClient: {
          test: 'wat',
        },
      },
      launchAsset: {
        fileSHA256: '1',
        contentType: 'test/hex',
        bundleKey: '1',
        storageKey: 'wat',
      },
    });
    const partialManifest: PartialManifest = {
      extra: {
        expoClient: {
          test: 'wat',
          maliciousExtraKey: {
            nestedDeeply: {
              hello: 'world',
            },
          },
        },
      },
      launchAsset: {
        fileSHA256: '1',
        contentType: 'test/hex',
        bundleKey: '1',
        storageKey: 'wat',
      },
      assets: [],
    };
    expect(() => {
      checkManifestBodyAgainstUpdateInfoGroup(manifestResponseBodyJSON, partialManifest);
    }).toThrow(
      `Code signing manifest integrity error: The manifest being signed contains an extra.expoClient field that does not match the initially uploaded manifest's extra.expoClient field`
    );
  });

  it('throws when assets differ in length', () => {
    const manifestResponseBodyJSON = JSON.stringify({
      extra: {
        expoClient: {
          test: 'wat',
        },
      },
      launchAsset: {
        hash: '1',
        contentType: 'test/hex',
        key: '1',
      },
      assets: [
        {
          hash: '2',
          contentType: 'test/hex',
          key: '2',
        },
      ],
    });
    const partialManifest: PartialManifest = {
      extra: {
        expoClient: {
          test: 'wat',
        },
      },
      launchAsset: {
        fileSHA256: '1',
        contentType: 'test/hex',
        bundleKey: '1',
        storageKey: 'wat',
      },
      assets: [],
    };
    expect(() => {
      checkManifestBodyAgainstUpdateInfoGroup(manifestResponseBodyJSON, partialManifest);
    }).toThrow(
      'Code signing manifest integrity error: The manifest being signed has an assets array of differing length from the initially uploaded manifest'
    );
  });

  it('throws when an asset is not present', () => {
    const manifestResponseBodyJSON = JSON.stringify({
      extra: {
        expoClient: {
          test: 'wat',
        },
      },
      launchAsset: {
        hash: '1',
        contentType: 'test/hex',
        key: '1',
      },
      assets: [
        {
          hash: '2',
          contentType: 'test/hex',
          key: '2',
        },
      ],
    });
    const partialManifest: PartialManifest = {
      extra: {
        expoClient: {
          test: 'wat',
        },
      },
      launchAsset: {
        fileSHA256: '1',
        contentType: 'test/hex',
        bundleKey: '1',
        storageKey: 'wat',
      },
      assets: [
        {
          fileSHA256: '3',
          contentType: 'test/hex',
          bundleKey: '3',
          storageKey: 'wat',
        },
      ],
    };
    expect(() => {
      checkManifestBodyAgainstUpdateInfoGroup(manifestResponseBodyJSON, partialManifest);
    }).toThrow(
      'Code signing manifest integrity error: The manifest being signed has is missing an asset specified in the initially uploaded manifest: 3'
    );
  });

  it('throws when an asset has been tampered with', () => {
    const manifestResponseBodyJSON = JSON.stringify({
      extra: {
        expoClient: {
          test: 'wat',
        },
      },
      launchAsset: {
        hash: '1',
        contentType: 'test/hex',
        key: '1',
      },
      assets: [
        {
          hash: '2',
          contentType: 'test/hex',
          key: '2',
        },
      ],
    });
    const partialManifest: PartialManifest = {
      extra: {
        expoClient: {
          test: 'wat',
        },
      },
      launchAsset: {
        fileSHA256: '1',
        contentType: 'test/hex',
        bundleKey: '1',
        storageKey: 'wat',
      },
      assets: [
        {
          fileSHA256: '2',
          contentType: 'test/malicious',
          bundleKey: '2',
          storageKey: 'wat',
        },
      ],
    };
    expect(() => {
      checkManifestBodyAgainstUpdateInfoGroup(manifestResponseBodyJSON, partialManifest);
    }).toThrow(
      'Code signing manifest integrity error: Manifest asset tamper detected for asset: 2; field: contentType'
    );
  });
});

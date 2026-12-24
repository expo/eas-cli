import { Builder } from '../common';
import { Metadata, MetadataSchema } from '../metadata';

const validMetadata: Metadata = {
  appName: 'testapp',
  appVersion: '1.0.0',
  appBuildVersion: '123',
  runtimeVersion: '3.2.1',
  fingerprintHash: '752e99d2b8fde1bf07ebb8af1b4a3c26a6703943',
  cliVersion: '1.2.3',
  buildProfile: 'release',
  credentialsSource: 'remote',
  distribution: 'store',
  gitCommitHash: '752e99d2b8fde1bf07ebb8af1b4a3c26a6703943',
  gitCommitMessage: 'Lorem ipsum',
  trackingContext: {},
  workflow: 'generic' as any,
  username: 'notdominik',
  iosEnterpriseProvisioning: 'adhoc',
  message: 'fix foo, bar, and baz',
  runFromCI: true,
  runWithNoWaitFlag: true,
  customWorkflowName: 'blah blah',
  developmentClient: true,
  requiredPackageManager: 'yarn',
  simulator: true,
  selectedImage: 'default',
  customNodeVersion: '12.0.0',
};

describe('MetadataSchema', () => {
  test('valid metadata', () => {
    const { value, error } = MetadataSchema.validate(validMetadata, {
      stripUnknown: true,
      convert: true,
      abortEarly: false,
    });
    expect(error).toBeFalsy();
    expect(value).toEqual(validMetadata);
  });

  test('valid metadata with environment', () => {
    const environments = ['production', 'preview', 'development', 'staging', 'custom-env'];

    environments.forEach(env => {
      const metadataWithEnvironment = {
        ...validMetadata,
        environment: env,
      };

      const { value, error } = MetadataSchema.validate(metadataWithEnvironment, {
        stripUnknown: true,
        convert: true,
        abortEarly: false,
      });

      expect(error).toBeFalsy();
      expect(value.environment).toBe(env);
    });
  });

  test.each([40, 64])('accepts a git commit hash of %d characters', length => {
    const { error } = MetadataSchema.validate({ gitCommitHash: 'a1'.repeat(length / 2) });
    expect(error).toBeUndefined();
  });

  test.each([39, 41, 63, 65])('rejects a git commit hash of %d characters', length => {
    const { error } = MetadataSchema.validate({ gitCommitHash: 'a'.repeat(length) });
    expect(error?.message).toContain('fails to match the full Git commit hash pattern');
  });

  test('invalid metadata', () => {
    const metadata = {
      appName: 'testapp',
      appVersion: '1.0.0',
      appBuildVersion: '123',
      runtimeVersion: '3.2.1',
      cliVersion: '1.2.3',
      buildProfile: 'release',
      credentialsSource: 'blah',
      distribution: 'store',
      gitCommitHash: 'inv4lid-h@sh',
      gitCommitMessage: 'a'.repeat(4097),
      trackingContext: {},
      workflow: 'generic',
      username: 'notdominik',
      message: 'a'.repeat(1025),
      runFromCI: true,
      runWithNoWaitFlag: true,
      customWorkflowName: 'blah blah',
      developmentClient: true,
      requiredPackageManager: 'yarn',
      simulator: false,
      selectedImage: 'default',
      customNodeVersion: '12.0.0',
    };
    const { error } = MetadataSchema.validate(metadata, {
      stripUnknown: true,
      convert: true,
      abortEarly: false,
    });
    expect(error?.message).toEqual(
      '"credentialsSource" must be one of [local, remote]. "gitCommitHash" with value "inv4lid-h@sh" fails to match the full Git commit hash pattern. "gitCommitMessage" length must be less than or equal to 4096 characters long. "message" length must be less than or equal to 1024 characters long'
    );
  });

  test('valid metadata with builder', () => {
    const { value, error } = MetadataSchema.validate(
      { ...validMetadata, builder: Builder.GRADLE },
      {
        stripUnknown: true,
        convert: true,
        abortEarly: false,
      }
    );
    expect(error).toBeFalsy();
    expect(value.builder).toBe(Builder.GRADLE);
  });

  test('invalid builder', () => {
    const { error } = MetadataSchema.validate(
      { ...validMetadata, builder: 'custom' },
      {
        stripUnknown: true,
        convert: true,
        abortEarly: false,
      }
    );
    expect(error?.message).toEqual('"builder" must be one of [xcode, gradle]');
  });
});

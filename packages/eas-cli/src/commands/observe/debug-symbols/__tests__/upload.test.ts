import { getMockOclifConfig } from '../../../../__tests__/commands/utils';
import { ExpoGraphqlClient } from '../../../../commandUtils/context/contextUtils/createGraphqlClient';
import {
  AppDebugSymbolsUploadFragment,
  AppDebugSymbolsUploadStatus,
} from '../../../../graphql/generated';
import Log from '../../../../log';
import { uploadObserveDebugSymbolsAsync } from '../../../../observe/debugSymbolsUpload';
import { enableJsonOutput, printJsonOnlyOutput } from '../../../../utils/json';
import ObserveDebugSymbolsUpload from '../upload';

jest.mock('../../../../observe/debugSymbolsUpload');
jest.mock('../../../../log');
jest.mock('../../../../utils/json');

const mockUpload = jest.mocked(uploadObserveDebugSymbolsAsync);
const mockEnableJsonOutput = jest.mocked(enableJsonOutput);
const mockPrintJsonOnlyOutput = jest.mocked(printJsonOnlyOutput);

function makeUpload(
  status: AppDebugSymbolsUploadStatus,
  overrides: Partial<AppDebugSymbolsUploadFragment> = {}
): AppDebugSymbolsUploadFragment {
  return {
    id: 'upload-1',
    filename: 'MyApp.app.dSYM.zip',
    status,
    symbolCount: null,
    errorMessage: null,
    ...overrides,
  } as AppDebugSymbolsUploadFragment;
}

describe(ObserveDebugSymbolsUpload, () => {
  const graphqlClient = {} as any as ExpoGraphqlClient;
  const mockConfig = getMockOclifConfig();
  const projectId = 'test-project-id';

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function createCommand(argv: string[]): ObserveDebugSymbolsUpload {
    const command = new ObserveDebugSymbolsUpload(argv, mockConfig);
    jest
      .spyOn(command as any, 'getContextAsync')
      .mockImplementation(async (_commandClass: any, { projectIdOverride }: any) => ({
        projectId: projectIdOverride ?? projectId,
        loggedIn: { graphqlClient },
      }));
    return command;
  }

  it('requires --path', async () => {
    await expect(createCommand([]).runAsync()).rejects.toThrow(/path/);
  });

  it('waits by default and prints the symbol count', async () => {
    mockUpload.mockResolvedValue({
      upload: makeUpload(AppDebugSymbolsUploadStatus.Processed, { symbolCount: 12 }),
    });

    await createCommand(['--path', 'build/MyApp.app.dSYM']).runAsync();

    expect(mockUpload).toHaveBeenCalledWith(graphqlClient, {
      appId: projectId,
      path: 'build/MyApp.app.dSYM',
      wait: true,
    });
    expect(Log.log).toHaveBeenCalledWith('Processed MyApp.app.dSYM.zip: 12 symbols.');
  });

  it('passes wait false with --no-wait', async () => {
    mockUpload.mockResolvedValue({
      upload: makeUpload(AppDebugSymbolsUploadStatus.Pending),
    });

    await createCommand(['--path', 'mapping.txt', '--no-wait']).runAsync();

    expect(mockUpload).toHaveBeenCalledWith(
      graphqlClient,
      expect.objectContaining({ wait: false })
    );
    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('Registered'));
  });

  it('fails when the wait timed out', async () => {
    mockUpload.mockRejectedValue(
      new Error(
        'Processing did not finish within 10 minutes. The upload is registered (ID upload-1)'
      )
    );

    await expect(createCommand(['--path', 'mapping.txt']).runAsync()).rejects.toThrow(
      'Processing did not finish within 10 minutes'
    );
    expect(Log.warn).not.toHaveBeenCalled();
  });

  it('propagates a processing failure', async () => {
    mockUpload.mockRejectedValue(new Error('Processing the debug symbols failed: bad'));

    await expect(createCommand(['--path', 'mapping.txt']).runAsync()).rejects.toThrow(
      'Processing the debug symbols failed: bad'
    );
  });

  it('prints one JSON object with --json', async () => {
    mockUpload.mockResolvedValue({
      upload: makeUpload(AppDebugSymbolsUploadStatus.Processed, { symbolCount: 5 }),
    });

    await createCommand(['--path', 'mapping.txt', '--json', '--non-interactive']).runAsync();

    expect(mockEnableJsonOutput).toHaveBeenCalled();
    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith(
      {
        id: 'upload-1',
        filename: 'MyApp.app.dSYM.zip',
        status: 'PROCESSED',
        symbolCount: 5,
        errorMessage: null,
      },
      { preserveNulls: true }
    );
    expect(Log.log).not.toHaveBeenCalled();
  });
});

import { getMockOclifConfig } from '../../../__tests__/commands/utils';
import { ExpoGraphqlClient } from '../../../commandUtils/context/contextUtils/createGraphqlClient';
import {
  AppDebugSymbolsUploadFragment,
  AppDebugSymbolsUploadSource,
  AppDebugSymbolsUploadStatus,
} from '../../../graphql/generated';
import { ObserveQuery } from '../../../graphql/queries/ObserveQuery';
import Log from '../../../log';
import { printJsonOnlyOutput } from '../../../utils/json';
import ObserveDebugSymbols from '../debug-symbols';

jest.mock('../../../graphql/queries/ObserveQuery');
jest.mock('../../../log');
jest.mock('../../../utils/json');

const mockUploads = jest.mocked(ObserveQuery.debugSymbolsUploadsAsync);
const mockPrintJsonOnlyOutput = jest.mocked(printJsonOnlyOutput);

const uploads = [
  {
    id: 'upload-1',
    filename: 'MyApp.app.dSYM.zip',
    sizeBytes: 2048,
    source: AppDebugSymbolsUploadSource.Dashboard,
    status: AppDebugSymbolsUploadStatus.Processed,
    symbolCount: 42,
    errorMessage: null,
    uploadedBy: { id: 'actor-1', displayName: 'Example User' },
    createdAt: '2026-01-02T10:00:00.000Z',
    updatedAt: '2026-01-02T10:01:00.000Z',
  },
  {
    id: 'upload-2',
    filename: 'dSYMs.zip',
    sizeBytes: 4096,
    source: AppDebugSymbolsUploadSource.EasBuild,
    status: AppDebugSymbolsUploadStatus.Pending,
    symbolCount: null,
    errorMessage: null,
    uploadedBy: null,
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
  },
] as any as AppDebugSymbolsUploadFragment[];

describe(ObserveDebugSymbols, () => {
  const graphqlClient = {} as any as ExpoGraphqlClient;
  const mockConfig = getMockOclifConfig();
  const projectId = 'test-project-id';

  beforeEach(() => {
    jest.clearAllMocks();
    mockUploads.mockResolvedValue(uploads);
  });

  function createCommand(argv: string[]): ObserveDebugSymbols {
    const command = new ObserveDebugSymbols(argv, mockConfig);
    jest
      .spyOn(command as any, 'getContextAsync')
      .mockImplementation(async (_commandClass: any, { projectIdOverride }: any) => ({
        projectId: projectIdOverride ?? projectId,
        loggedIn: { graphqlClient },
      }));
    return command;
  }

  it('fetches 10 uploads by default', async () => {
    await createCommand([]).runAsync();

    expect(mockUploads).toHaveBeenCalledWith(graphqlClient, { appId: projectId, first: 10 });
  });

  it('passes --limit and rejects a limit over 50', async () => {
    await createCommand(['--limit', '50']).runAsync();
    expect(mockUploads).toHaveBeenCalledWith(graphqlClient, { appId: projectId, first: 50 });

    await expect(createCommand(['--limit', '51']).runAsync()).rejects.toThrow(
      '--limit must be between 1 and 50'
    );
  });

  it('prints a table with the columns and the EAS Build uploader text', async () => {
    await createCommand([]).runAsync();

    const output = jest
      .mocked(Log.log)
      .mock.calls.map(call => String(call[0]))
      .join('\n');
    for (const header of ['Created', 'File Name', 'Status', 'Symbols', 'Source', 'Uploaded By']) {
      expect(output).toContain(header);
    }
    expect(output).toMatch(/MyApp\.app\.dSYM\.zip\s+PROCESSED\s+42\s+DASHBOARD\s+Example User/);
    expect(output).toMatch(/dSYMs\.zip\s+PENDING\s+-\s+EAS_BUILD\s+EAS Build/);
  });

  it('prints the list with --json', async () => {
    await createCommand(['--json', '--non-interactive']).runAsync();

    expect(mockPrintJsonOnlyOutput).toHaveBeenCalledWith(
      [
        {
          id: 'upload-1',
          filename: 'MyApp.app.dSYM.zip',
          status: 'PROCESSED',
          symbolCount: 42,
          errorMessage: null,
          sizeBytes: 2048,
          source: 'DASHBOARD',
          uploadedBy: 'Example User',
          createdAt: '2026-01-02T10:00:00.000Z',
        },
        {
          id: 'upload-2',
          filename: 'dSYMs.zip',
          status: 'PENDING',
          symbolCount: null,
          errorMessage: null,
          sizeBytes: 4096,
          source: 'EAS_BUILD',
          uploadedBy: 'EAS Build',
          createdAt: '2026-01-01T10:00:00.000Z',
        },
      ],
      { preserveNulls: true }
    );
  });

  it('prints a message when there are no uploads', async () => {
    mockUploads.mockResolvedValue([]);

    await createCommand([]).runAsync();

    expect(Log.log).toHaveBeenCalledWith(expect.stringContaining('No debug symbols uploads'));
  });
});

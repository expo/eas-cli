import { createAgentDeviceTool } from '../utils/agentDevice';

jest.mock('../utils/processes');

const EVENT_LOG_MAX_BYTES = 'AGENT_DEVICE_EVENT_LOG_MAX_BYTES';

describe(createAgentDeviceTool, () => {
  const originalEnv = process.env;

  beforeEach(() => {
    // The tool sets its defaults on process.env, so each test gets its own copy.
    process.env = { ...originalEnv };
    delete process.env[EVENT_LOG_MAX_BYTES];
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('raises the agent-device event log rotation size to 50 MiB by default', () => {
    createAgentDeviceTool();

    expect(process.env[EVENT_LOG_MAX_BYTES]).toBe('52428800');
  });

  it('keeps an explicit event log rotation size', () => {
    process.env[EVENT_LOG_MAX_BYTES] = '1048576';

    createAgentDeviceTool();

    expect(process.env[EVENT_LOG_MAX_BYTES]).toBe('1048576');
  });
});

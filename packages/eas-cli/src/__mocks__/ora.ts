// Jest uses this file also for the `ora` package, because `src` is one of its roots.
export default jest.requireActual('ora');

export const ora = jest.fn().mockReturnValue({
  start: jest.fn().mockReturnValue({
    fail: jest.fn(),
    succeed: jest.fn(),
    warn: jest.fn(),
  }),
  stop: jest.fn(),
  stopAndPersist: jest.fn(),
  succeed: jest.fn(),
});

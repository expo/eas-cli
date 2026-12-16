import { BuildFragment, BuildStatus } from '../../graphql/generated';
import { exitWithNonZeroCodeIfSomeBuildsFailed } from '../runBuildAndSubmit';

function build(status: BuildStatus): BuildFragment {
  return { status } as BuildFragment;
}

describe(exitWithNonZeroCodeIfSomeBuildsFailed, () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([BuildStatus.Errored, BuildStatus.Canceled, BuildStatus.PendingCancel])(
    'exits unsuccessfully when a waited build ends with %s',
    status => {
      const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      expect(() =>
        exitWithNonZeroCodeIfSomeBuildsFailed([build(BuildStatus.Finished), build(status)])
      ).toThrow('process.exit called');
      expect(exit).toHaveBeenCalledWith(1);
    }
  );

  it('does not exit after all requested builds finish', () => {
    const exit = jest.spyOn(process, 'exit');

    exitWithNonZeroCodeIfSomeBuildsFailed([
      build(BuildStatus.Finished),
      build(BuildStatus.Finished),
    ]);

    expect(exit).not.toHaveBeenCalled();
  });
});

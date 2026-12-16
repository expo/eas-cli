import {
  AppObserveFeedbackReportFragment,
  AppObserveFeedbackReportStatus,
  AppObservePropertyType,
} from '../../graphql/generated';
import { AppObserveFeedbackSummary } from '../../graphql/queries/ObserveQuery';
import {
  buildObserveFeedbackReportDetail,
  buildObserveFeedbackReportJson,
  buildObserveFeedbackReportsJson,
  buildObserveFeedbackReportsTable,
  buildObserveFeedbackSummaryJson,
  buildObserveFeedbackSummaryTable,
} from '../formatFeedback';

function makeReport(
  overrides: Partial<AppObserveFeedbackReportFragment> = {}
): AppObserveFeedbackReportFragment {
  return {
    __typename: 'AppObserveFeedbackReport',
    id: '123e4567-e89b-42d3-a456-426614174000',
    feedbackId: 'checkout',
    message: 'The pay button is hidden behind the keyboard',
    rating: 2,
    ratingScale: { min: 1, max: 5 },
    status: AppObserveFeedbackReportStatus.New,
    reviewedBy: null,
    reviewedAt: null,
    reviewNotes: null,
    doneBy: null,
    doneAt: null,
    doneNotes: null,
    timestamp: '2025-01-15T10:30:00.000Z',
    ingestedAt: '2025-01-15T10:30:01.000Z',
    sessionId: 'session-1',
    properties: [{ key: 'screen', value: 'cart', type: AppObservePropertyType.String }],
    appIdentifier: 'com.example.app',
    appVersion: '1.2.0',
    appBuildNumber: '42',
    appUpdateId: null,
    appEasBuildId: null,
    expoSdkVersion: '55.0.0',
    reactNativeVersion: '0.83.0',
    clientVersion: null,
    deviceOs: 'iOS',
    deviceOsVersion: '18.0',
    deviceModel: 'iPhone16,1',
    deviceLanguageTag: 'en-US',
    environment: 'production',
    easClientId: 'client-1',
    countryCode: 'US',
    ...overrides,
  };
}

function makeSummary(
  overrides: Partial<AppObserveFeedbackSummary> = {}
): AppObserveFeedbackSummary {
  return {
    isTruncated: false,
    totalGroupCount: 2,
    totalReportCount: 13,
    groups: [
      {
        feedbackId: 'checkout',
        reportCount: 6,
        messageCount: 4,
        ratingCount: 5,
        averageScore: 0.6833,
        firstSeenAt: '2025-01-01T00:00:00.000Z',
        lastSeenAt: '2025-01-15T10:30:00.000Z',
        scales: [
          {
            min: 1,
            max: 10,
            ratingCount: 2,
            averageRating: 7.5,
            ratingCounts: [
              { rating: 7, count: 1 },
              { rating: 8, count: 1 },
            ],
            firstSeenAt: '2025-01-10T00:00:00.000Z',
            lastSeenAt: '2025-01-15T10:30:00.000Z',
          },
          {
            min: 1,
            max: 5,
            ratingCount: 3,
            averageRating: 3.6667,
            ratingCounts: [
              { rating: 3, count: 1 },
              { rating: 4, count: 2 },
            ],
            firstSeenAt: '2025-01-01T00:00:00.000Z',
            lastSeenAt: '2025-01-09T00:00:00.000Z',
          },
        ],
      },
      {
        feedbackId: 'suggestion',
        reportCount: 7,
        messageCount: 7,
        ratingCount: 0,
        averageScore: null,
        firstSeenAt: '2025-01-02T00:00:00.000Z',
        lastSeenAt: '2025-01-14T00:00:00.000Z',
        scales: [],
      },
    ],
    ...overrides,
  };
}

// eslint-disable-next-line no-control-regex
const ANSI_STYLES = /\u001b\[\d+m/g;

function withoutStyles(output: string): string {
  return output.replace(ANSI_STYLES, '');
}

const noNextPage = { hasNextPage: false, hasPreviousPage: false };

describe(buildObserveFeedbackSummaryTable, () => {
  it('shows one row per feedback ID with the newest scale and the score', () => {
    const output = buildObserveFeedbackSummaryTable(makeSummary(), { daysBack: 7 });

    expect(output).toContain('Feedback for the last 7 days (13 reports)');
    expect(output).toMatch(/checkout\s+6\s+4\s+5\s+7\.5 \/ 10 \(\+1 scale\)\s+68%/);
    expect(output).toMatch(/suggestion\s+7\s+7\s+0\s+-\s+-/);
    expect(output).toContain('eas observe:feedback --feedback-id <Feedback ID>');
    expect(output).not.toContain('truncated');
  });

  it('leaves out the rating columns and their explanation when no feedback ID has a rating', () => {
    const summary = makeSummary();
    const output = buildObserveFeedbackSummaryTable({ ...summary, groups: [summary.groups[1]] });

    expect(output).toMatch(/Feedback ID\s+Reports\s+Messages\s+Last Seen/);
    expect(output).not.toMatch(/Ratings|Average|Score/);
    expect(output).toContain('eas observe:feedback --feedback-id <Feedback ID>');
  });

  it('notes a truncated summary', () => {
    const output = buildObserveFeedbackSummaryTable(
      makeSummary({ isTruncated: true, totalGroupCount: 600 })
    );

    expect(output).toContain('Result is truncated; 2 of 600 feedback IDs are shown.');
  });

  it('says when there is no feedback', () => {
    expect(buildObserveFeedbackSummaryTable(makeSummary({ groups: [] }))).toContain(
      'No feedback found.'
    );
  });
});

describe(buildObserveFeedbackSummaryJson, () => {
  it('keeps every group and scale field without typenames', () => {
    const json = buildObserveFeedbackSummaryJson(makeSummary());

    expect(json.totalGroupCount).toBe(2);
    expect(json.totalReportCount).toBe(13);
    expect(json.isTruncated).toBe(false);
    expect(json.groups[0].scales.map(scale => [scale.min, scale.max])).toEqual([
      [1, 10],
      [1, 5],
    ]);
    expect(json.groups[1]).toEqual({
      feedbackId: 'suggestion',
      reportCount: 7,
      messageCount: 7,
      ratingCount: 0,
      averageScore: null,
      scales: [],
      firstSeenAt: '2025-01-02T00:00:00.000Z',
      lastSeenAt: '2025-01-14T00:00:00.000Z',
    });
  });
});

describe(buildObserveFeedbackReportsTable, () => {
  it('shows the rating, a one-line message, the status, and the report ID', () => {
    const output = buildObserveFeedbackReportsTable(
      [
        makeReport(),
        makeReport({
          id: 'report-2',
          feedbackId: 'suggestion',
          message: 'Line one\nline two',
          rating: null,
          ratingScale: null,
          status: AppObserveFeedbackReportStatus.Done,
          appVersion: '',
          appBuildNumber: '',
        }),
      ],
      noNextPage,
      { daysBack: 7 }
    );

    expect(output).toContain('Feedback reports for the last 7 days');
    expect(output).toContain('Feedback ID');
    expect(output).toMatch(
      /checkout\s+2 \/ 5\s+The pay button is hidden behind the keyboard\s+new\s+1\.2\.0 \(42\)\s+iOS 18\.0\s+123e4567/
    );
    expect(output).toMatch(/suggestion\s+-\s+Line one line two\s+done\s+-\s+iOS 18\.0\s+report-2/);
    expect(output).toContain('eas observe:feedback <ID>');
    expect(output).not.toContain('Next page');
  });

  it('leaves out the rating column when no report on the page has a rating', () => {
    const output = buildObserveFeedbackReportsTable(
      [makeReport({ rating: null, ratingScale: null })],
      noNextPage
    );

    expect(output).toMatch(/Feedback ID\s+Message\s+Status/);
    expect(output).not.toContain('Rating');
  });

  it('strips terminal control characters from what the app sent', () => {
    const output = buildObserveFeedbackReportsTable(
      [
        makeReport({
          feedbackId: 'check\u001b[2Jout',
          message: 'Hi\u001b]0;title\u0007 there',
          appVersion: '1.0\nfake row',
          deviceOs: 'iOS\u009b2J',
        }),
      ],
      noNextPage
    );

    expect(output).not.toMatch(/\u001b\[2J|\u001b\]|\u0007|\u009b/);
    expect(output).toContain('1.0 fake row (42)');
    expect(output.split('\n')).toHaveLength(5);
  });

  it('cuts a long message and leaves out the feedback ID column when filtered by it', () => {
    const output = buildObserveFeedbackReportsTable(
      [makeReport({ message: 'x'.repeat(200) })],
      noNextPage,
      { feedbackId: 'checkout' }
    );

    expect(output).toContain('Feedback reports, feedback ID checkout');
    expect(output).not.toContain('Feedback ID');
    expect(output).toContain(`${'x'.repeat(59)}…`);
    expect(output).not.toContain('x'.repeat(60));
  });

  it('shows the next page cursor', () => {
    const output = buildObserveFeedbackReportsTable([makeReport()], {
      hasNextPage: true,
      hasPreviousPage: false,
      endCursor: 'cursor-abc',
    });

    expect(output).toContain('Next page: --after cursor-abc');
  });

  it('says when there are no reports', () => {
    expect(buildObserveFeedbackReportsTable([], noNextPage)).toContain(
      'No feedback reports found.'
    );
  });
});

describe(buildObserveFeedbackReportsJson, () => {
  it('returns the reports and the page info', () => {
    const json = buildObserveFeedbackReportsJson([makeReport()], {
      hasNextPage: true,
      hasPreviousPage: false,
      endCursor: 'cursor-abc',
    });

    expect(json.reports).toHaveLength(1);
    expect(json.pageInfo).toEqual({ hasNextPage: true, endCursor: 'cursor-abc' });
  });
});

describe(buildObserveFeedbackReportJson, () => {
  it('keeps the rating scale, the status record, and the properties', () => {
    const json = buildObserveFeedbackReportJson(
      makeReport({
        status: AppObserveFeedbackReportStatus.Done,
        doneBy: { __typename: 'User', id: 'user-1', displayName: 'example-user' },
        doneAt: '2025-01-16T00:00:00.000Z',
        doneNotes: 'Fixed in 1.2.1',
      })
    );

    expect(json).toMatchObject({
      id: '123e4567-e89b-42d3-a456-426614174000',
      feedbackId: 'checkout',
      rating: 2,
      ratingScale: { min: 1, max: 5 },
      status: 'DONE',
      reviewedBy: null,
      doneBy: { id: 'user-1', displayName: 'example-user' },
      doneAt: '2025-01-16T00:00:00.000Z',
      doneNotes: 'Fixed in 1.2.1',
      properties: [{ key: 'screen', value: 'cart', type: 'STRING' }],
      sessionId: 'session-1',
    });
    expect(JSON.stringify(json)).not.toContain('__typename');
  });
});

describe(buildObserveFeedbackReportDetail, () => {
  it('shows the full message with its line breaks, the scale, and the properties', () => {
    const rawOutput = buildObserveFeedbackReportDetail(
      makeReport({ message: 'First line\nSecond line\u001b[2J' })
    );
    const output = withoutStyles(rawOutput);

    expect(output).toMatch(/Rating\s+2 \/ 5 \(scale 1-5\)/);
    expect(output).toMatch(/Status\s+new/);
    expect(output).toContain('Message\nFirst line\nSecond line[2J');
    expect(rawOutput).not.toContain('\u001b[2J');
    expect(output).toMatch(/screen\s+cart/);
    expect(output).not.toContain('Reviewed');
    expect(output).not.toContain('Done');
  });

  it('links to the session timeline when the report has a session', () => {
    expect(withoutStyles(buildObserveFeedbackReportDetail(makeReport()))).toContain(
      'Show the session timeline: eas observe:session session-1'
    );
    expect(
      withoutStyles(buildObserveFeedbackReportDetail(makeReport({ sessionId: null })))
    ).not.toContain('eas observe:session');
  });

  it('shows who reviewed and finished the report, and the notes', () => {
    const output = withoutStyles(
      buildObserveFeedbackReportDetail(
        makeReport({
          status: AppObserveFeedbackReportStatus.Done,
          reviewedBy: null,
          reviewedAt: '2025-01-15T12:00:00.000Z',
          reviewNotes: 'Looking into it',
          doneBy: { __typename: 'User', id: 'user-1', displayName: 'example-user' },
          doneAt: '2025-01-16T00:00:00.000Z',
          doneNotes: null,
        })
      )
    );

    expect(output).toMatch(/Reviewed\s+.+ by -/);
    expect(output).toContain('Review Notes\nLooking into it');
    expect(output).toMatch(/Done\s+.+ by example-user/);
    expect(output).toContain('Done Notes\n-');
  });

  it('strips terminal control characters from the device and release fields', () => {
    const rawOutput = buildObserveFeedbackReportDetail(
      makeReport({
        environment: 'prod\u001b[2J',
        deviceModel: 'Pixel\nfake',
        sessionId: 'session\u0007-1',
      })
    );

    expect(rawOutput).not.toMatch(/\u001b\[2J|\u0007/);
    expect(rawOutput).toMatch(/Environment\s+prod\[2J/);
    expect(rawOutput).toMatch(/Device\s+Pixel fake/);
    expect(rawOutput).toMatch(/Session ID\s+session-1/);
  });

  it('leaves out the rating and shows a dash for the message when the report has neither', () => {
    const output = withoutStyles(
      buildObserveFeedbackReportDetail(
        makeReport({ message: null, rating: null, ratingScale: null, properties: [] })
      )
    );

    expect(output).not.toContain('Rating');
    expect(output).toContain('Message\n-');
    expect(output).not.toContain('Properties');
  });
});

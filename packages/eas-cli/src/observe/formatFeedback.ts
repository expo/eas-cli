import chalk from 'chalk';

import { AppObserveFeedbackReportFragment, PageInfo } from '../graphql/generated';
import {
  AppObserveFeedbackGroup,
  AppObserveFeedbackSummary,
} from '../graphql/queries/ObserveQuery';
import renderTextTable from '../utils/renderTextTable';
import {
  sanitizeTerminalMultilineText,
  sanitizeTerminalText,
  truncate,
} from '../utils/terminalText';
import { buildTimeRangeDescription, formatLogTimestamp } from './formatUtils';

const MESSAGE_COLUMN_MAX_LENGTH = 60;

type FeedbackActor = AppObserveFeedbackReportFragment['reviewedBy'];

function formatAverage(value: number): string {
  return value.toFixed(1);
}

function formatRating(report: AppObserveFeedbackReportFragment): string {
  if (report.rating == null || !report.ratingScale) {
    return '-';
  }
  return `${report.rating} / ${report.ratingScale.max}`;
}

function formatScale(scale: { min: number; max: number }): string {
  return `${scale.min}-${scale.max}`;
}

/** The average on the newest scale, such as "4.1 / 5", noting any older scales. */
function formatGroupAverage(group: AppObserveFeedbackGroup): string {
  const [newest, ...older] = group.scales;
  if (!newest) {
    return '-';
  }
  const average = `${formatAverage(newest.averageRating)} / ${newest.max}`;
  if (older.length === 0) {
    return average;
  }
  return `${average} (+${older.length} ${older.length === 1 ? 'scale' : 'scales'})`;
}

function formatScore(averageScore: number | null | undefined): string {
  return averageScore == null ? '-' : `${Math.round(averageScore * 100)}%`;
}

/** A field the app sent, made safe to print on one line, or "-" when it is empty. */
function formatAppText(value: string | null | undefined): string {
  return value ? sanitizeTerminalText(value) || '-' : '-';
}

/** "1.2.0 (42)", leaving out what the report does not carry. */
function formatAppVersion(report: AppObserveFeedbackReportFragment): string {
  const version = formatAppText(report.appVersion);
  if (version === '-') {
    return '-';
  }
  const buildNumber = formatAppText(report.appBuildNumber);
  return buildNumber === '-' ? version : `${version} (${buildNumber})`;
}

function formatPlatform(report: AppObserveFeedbackReportFragment): string {
  return `${formatAppText(report.deviceOs)} ${formatAppText(report.deviceOsVersion)}`;
}

function formatStatus(report: AppObserveFeedbackReportFragment): string {
  return report.status.toLowerCase();
}

function formatActor(actor: FeedbackActor): string {
  return actor ? sanitizeTerminalText(actor.displayName) : '-';
}

function formatMessagePreview(message: string | null | undefined): string {
  if (!message) {
    return '-';
  }
  return truncate(sanitizeTerminalText(message), MESSAGE_COLUMN_MAX_LENGTH);
}

export interface ObserveFeedbackScaleJson {
  min: number;
  max: number;
  ratingCount: number;
  averageRating: number;
  ratingCounts: Array<{ rating: number; count: number }>;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface ObserveFeedbackGroupJson {
  feedbackId: string;
  reportCount: number;
  messageCount: number;
  ratingCount: number;
  averageScore: number | null;
  scales: ObserveFeedbackScaleJson[];
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface ObserveFeedbackSummaryJson {
  groups: ObserveFeedbackGroupJson[];
  isTruncated: boolean;
  totalGroupCount: number;
  totalReportCount: number;
}

export function buildObserveFeedbackSummaryJson(
  summary: AppObserveFeedbackSummary
): ObserveFeedbackSummaryJson {
  return {
    groups: summary.groups.map(group => ({
      feedbackId: group.feedbackId,
      reportCount: group.reportCount,
      messageCount: group.messageCount,
      ratingCount: group.ratingCount,
      averageScore: group.averageScore ?? null,
      scales: group.scales.map(scale => ({
        min: scale.min,
        max: scale.max,
        ratingCount: scale.ratingCount,
        averageRating: scale.averageRating,
        ratingCounts: scale.ratingCounts.map(({ rating, count }) => ({ rating, count })),
        firstSeenAt: scale.firstSeenAt,
        lastSeenAt: scale.lastSeenAt,
      })),
      firstSeenAt: group.firstSeenAt,
      lastSeenAt: group.lastSeenAt,
    })),
    isTruncated: summary.isTruncated,
    totalGroupCount: summary.totalGroupCount,
    totalReportCount: summary.totalReportCount,
  };
}

export interface BuildFeedbackTableOptions {
  daysBack?: number;
  startTime?: string;
  endTime?: string;
}

export function buildObserveFeedbackSummaryTable(
  summary: AppObserveFeedbackSummary,
  options?: BuildFeedbackTableOptions
): string {
  if (summary.groups.length === 0) {
    return chalk.yellow('No feedback found.');
  }

  // Feedback collected without a rating, such as a suggestion box, needs no rating columns.
  const showRatings = summary.groups.some(group => group.ratingCount > 0);
  const headers = [
    'Feedback ID',
    'Reports',
    'Messages',
    ...(showRatings ? ['Ratings', 'Average', 'Score'] : []),
    'Last Seen',
  ];
  const rows: string[][] = summary.groups.map(group => [
    sanitizeTerminalText(group.feedbackId),
    group.reportCount.toLocaleString(),
    group.messageCount.toLocaleString(),
    ...(showRatings
      ? [
          group.ratingCount.toLocaleString(),
          formatGroupAverage(group),
          formatScore(group.averageScore),
        ]
      : []),
    formatLogTimestamp(group.lastSeenAt),
  ]);

  const lines: string[] = [];

  if (options) {
    const timeDesc = buildTimeRangeDescription(options);
    const reports = `${summary.totalReportCount.toLocaleString()} ${
      summary.totalReportCount === 1 ? 'report' : 'reports'
    }`;
    lines.push(chalk.bold(`Feedback ${timeDesc} (${reports})`.replace(/\s+/g, ' ')), '');
  }

  lines.push(renderTextTable(headers, rows));

  if (summary.isTruncated) {
    lines.push(
      '',
      chalk.yellow(
        `Result is truncated; ${summary.groups.length} of ${summary.totalGroupCount} feedback IDs are shown.`
      )
    );
  }

  lines.push('');
  if (showRatings) {
    lines.push(
      'Average is on the newest rating scale. Score is the average position on each scale, from 0% to 100%.'
    );
  }
  lines.push(
    'List the reports of one feedback ID: eas observe:feedback --feedback-id <Feedback ID>'
  );

  return lines.join('\n');
}

export interface ObserveFeedbackActorJson {
  id: string;
  displayName: string;
}

export interface ObserveFeedbackReportJson {
  id: string;
  feedbackId: string;
  message: string | null;
  rating: number | null;
  ratingScale: { min: number; max: number } | null;
  status: string;
  reviewedBy: ObserveFeedbackActorJson | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  doneBy: ObserveFeedbackActorJson | null;
  doneAt: string | null;
  doneNotes: string | null;
  timestamp: string;
  ingestedAt: string | null;
  sessionId: string | null;
  properties: Array<{ key: string; value: string; type: string }>;
  appIdentifier: string;
  appVersion: string;
  appBuildNumber: string;
  appUpdateId: string | null;
  appEasBuildId: string | null;
  expoSdkVersion: string | null;
  reactNativeVersion: string | null;
  clientVersion: string | null;
  deviceModel: string;
  deviceOs: string;
  deviceOsVersion: string;
  deviceLanguageTag: string | null;
  environment: string | null;
  easClientId: string;
  countryCode: string | null;
}

function buildActorJson(actor: FeedbackActor): ObserveFeedbackActorJson | null {
  return actor ? { id: actor.id, displayName: actor.displayName } : null;
}

export function buildObserveFeedbackReportJson(
  report: AppObserveFeedbackReportFragment
): ObserveFeedbackReportJson {
  return {
    id: report.id,
    feedbackId: report.feedbackId,
    message: report.message ?? null,
    rating: report.rating ?? null,
    ratingScale: report.ratingScale
      ? { min: report.ratingScale.min, max: report.ratingScale.max }
      : null,
    status: report.status,
    reviewedBy: buildActorJson(report.reviewedBy),
    reviewedAt: report.reviewedAt ?? null,
    reviewNotes: report.reviewNotes ?? null,
    doneBy: buildActorJson(report.doneBy),
    doneAt: report.doneAt ?? null,
    doneNotes: report.doneNotes ?? null,
    timestamp: report.timestamp,
    ingestedAt: report.ingestedAt ?? null,
    sessionId: report.sessionId ?? null,
    properties: report.properties.map(p => ({ key: p.key, value: p.value, type: p.type })),
    appIdentifier: report.appIdentifier,
    appVersion: report.appVersion,
    appBuildNumber: report.appBuildNumber,
    appUpdateId: report.appUpdateId ?? null,
    appEasBuildId: report.appEasBuildId ?? null,
    expoSdkVersion: report.expoSdkVersion ?? null,
    reactNativeVersion: report.reactNativeVersion ?? null,
    clientVersion: report.clientVersion ?? null,
    deviceModel: report.deviceModel,
    deviceOs: report.deviceOs,
    deviceOsVersion: report.deviceOsVersion,
    deviceLanguageTag: report.deviceLanguageTag ?? null,
    environment: report.environment ?? null,
    easClientId: report.easClientId,
    countryCode: report.countryCode ?? null,
  };
}

export interface BuildFeedbackReportsTableOptions extends BuildFeedbackTableOptions {
  feedbackId?: string;
}

export function buildObserveFeedbackReportsTable(
  reports: AppObserveFeedbackReportFragment[],
  pageInfo: PageInfo,
  options?: BuildFeedbackReportsTableOptions
): string {
  if (reports.length === 0) {
    return chalk.yellow('No feedback reports found.');
  }

  const showFeedbackId = !options?.feedbackId;
  const showRating = reports.some(report => report.rating != null && report.ratingScale);
  const headers = [
    'Timestamp',
    ...(showFeedbackId ? ['Feedback ID'] : []),
    ...(showRating ? ['Rating'] : []),
    'Message',
    'Status',
    'App Version',
    'Platform',
    'ID',
  ];
  const rows: string[][] = reports.map(report => [
    formatLogTimestamp(report.timestamp),
    ...(showFeedbackId ? [sanitizeTerminalText(report.feedbackId)] : []),
    ...(showRating ? [formatRating(report)] : []),
    formatMessagePreview(report.message),
    formatStatus(report),
    formatAppVersion(report),
    formatPlatform(report),
    report.id,
  ]);

  const lines: string[] = [];

  if (options) {
    const title = `Feedback reports ${buildTimeRangeDescription(options)}`.trim();
    const feedbackId = options.feedbackId
      ? `, feedback ID ${sanitizeTerminalText(options.feedbackId)}`
      : '';
    lines.push(chalk.bold(`${title}${feedbackId}`), '');
  }

  lines.push(renderTextTable(headers, rows));

  lines.push('', 'Show one report with its full message: eas observe:feedback <ID>');

  if (pageInfo.hasNextPage && pageInfo.endCursor) {
    lines.push('', `Next page: --after ${pageInfo.endCursor}`);
  }

  return lines.join('\n');
}

export function buildObserveFeedbackReportsJson(
  reports: AppObserveFeedbackReportFragment[],
  pageInfo: PageInfo
): {
  reports: ObserveFeedbackReportJson[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
} {
  return {
    reports: reports.map(buildObserveFeedbackReportJson),
    pageInfo: {
      hasNextPage: pageInfo.hasNextPage,
      endCursor: pageInfo.endCursor ?? null,
    },
  };
}

export function buildObserveFeedbackReportDetail(report: AppObserveFeedbackReportFragment): string {
  const rows: string[][] = [
    ['ID', report.id],
    ['Feedback ID', sanitizeTerminalText(report.feedbackId)],
  ];
  if (report.rating != null && report.ratingScale) {
    rows.push(['Rating', `${formatRating(report)} (scale ${formatScale(report.ratingScale)})`]);
  }
  rows.push(['Status', formatStatus(report)]);
  if (report.reviewedAt) {
    rows.push([
      'Reviewed',
      `${formatLogTimestamp(report.reviewedAt)} by ${formatActor(report.reviewedBy)}`,
    ]);
  }
  if (report.doneAt) {
    rows.push(['Done', `${formatLogTimestamp(report.doneAt)} by ${formatActor(report.doneBy)}`]);
  }
  rows.push(
    ['Timestamp', formatLogTimestamp(report.timestamp)],
    ['Session ID', formatAppText(report.sessionId)],
    ['App Version', formatAppVersion(report)],
    ['Update ID', formatAppText(report.appUpdateId)],
    ['EAS Build ID', formatAppText(report.appEasBuildId)],
    ['Platform', formatPlatform(report)],
    ['Device', formatAppText(report.deviceModel)],
    ['Language', formatAppText(report.deviceLanguageTag)],
    ['Country', formatAppText(report.countryCode)],
    ['Environment', formatAppText(report.environment)],
    ['EAS Client ID', formatAppText(report.easClientId)]
  );

  const lines = [chalk.bold('Feedback report'), '', renderTextTable(['Field', 'Value'], rows)];

  // Free text can run to thousands of characters over several lines, so it goes below the table.
  const blocks: Array<{ title: string; text: string | null | undefined }> = [
    { title: 'Message', text: report.message },
  ];
  if (report.reviewedAt) {
    blocks.push({ title: 'Review Notes', text: report.reviewNotes });
  }
  if (report.doneAt) {
    blocks.push({ title: 'Done Notes', text: report.doneNotes });
  }
  for (const { title, text } of blocks) {
    lines.push('', chalk.bold(title), text ? sanitizeTerminalMultilineText(text) || '-' : '-');
  }

  if (report.properties.length > 0) {
    lines.push(
      '',
      chalk.bold('Properties'),
      renderTextTable(
        ['Key', 'Value'],
        report.properties.map(p => [sanitizeTerminalText(p.key), sanitizeTerminalText(p.value)])
      )
    );
  }

  if (report.sessionId) {
    lines.push(
      '',
      `Show the session timeline: eas observe:session ${sanitizeTerminalText(report.sessionId)}`
    );
  }

  return lines.join('\n');
}

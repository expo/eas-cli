import { ExpoGraphqlClient } from '../commandUtils/context/contextUtils/createGraphqlClient';
import {
  AppObserveFeedbackListFilter,
  AppObserveFeedbackListOrderBy,
  AppObserveFeedbackListOrderByField,
  AppObserveFeedbackRatingScaleInput,
  AppObserveFeedbackReportFragment,
  AppObserveFeedbackReportStatus,
  AppObserveFeedbackSummaryInput,
  AppObserveOrderDirection,
  AppObservePlatform,
  PageInfo,
} from '../graphql/generated';
import { AppObserveFeedbackSummary, ObserveQuery } from '../graphql/queries/ObserveQuery';
import { ObserveAttributeFilter } from './attributeFilters';

export interface FetchFeedbackSummaryOptions {
  startTime: string;
  endTime: string;
  platforms?: AppObservePlatform[];
  appVersion?: string;
  buildNumber?: string;
  updateId?: string;
  environment?: string;
}

export interface FetchFeedbackReportsOptions extends FetchFeedbackSummaryOptions {
  limit: number;
  after?: string;
  feedbackId?: string;
  hasMessage?: boolean;
  hasRating?: boolean;
  rating?: number;
  ratingScale?: AppObserveFeedbackRatingScaleInput;
  status?: AppObserveFeedbackReportStatus;
  sessionId?: string;
  attributeFilters?: ObserveAttributeFilter[];
}

export const NEWEST_FEEDBACK_REPORTS_FIRST: AppObserveFeedbackListOrderBy = {
  field: AppObserveFeedbackListOrderByField.Timestamp,
  direction: AppObserveOrderDirection.Desc,
};

export interface FetchFeedbackReportsResult {
  reports: AppObserveFeedbackReportFragment[];
  pageInfo: PageInfo;
}

function buildSharedFilter(options: FetchFeedbackSummaryOptions): AppObserveFeedbackSummaryInput {
  return {
    startTime: options.startTime,
    endTime: options.endTime,
    ...(options.platforms?.length && { platforms: options.platforms }),
    ...(options.appVersion && { appVersion: options.appVersion }),
    ...(options.buildNumber && { appBuildNumber: options.buildNumber }),
    ...(options.updateId && { appUpdateId: options.updateId }),
    ...(options.environment && { environment: options.environment }),
  };
}

export async function fetchObserveFeedbackSummaryAsync(
  graphqlClient: ExpoGraphqlClient,
  appId: string,
  options: FetchFeedbackSummaryOptions
): Promise<AppObserveFeedbackSummary> {
  return await ObserveQuery.feedbackSummaryAsync(graphqlClient, {
    appId,
    input: buildSharedFilter(options),
  });
}

export async function fetchObserveFeedbackReportsAsync(
  graphqlClient: ExpoGraphqlClient,
  appId: string,
  options: FetchFeedbackReportsOptions
): Promise<FetchFeedbackReportsResult> {
  const filter: AppObserveFeedbackListFilter = {
    ...buildSharedFilter(options),
    ...(options.feedbackId && { feedbackId: options.feedbackId }),
    ...(options.hasMessage !== undefined && { hasMessage: options.hasMessage }),
    ...(options.hasRating !== undefined && { hasRating: options.hasRating }),
    ...(options.rating !== undefined && { rating: options.rating }),
    ...(options.ratingScale && { ratingScale: options.ratingScale }),
    ...(options.status && { status: options.status }),
    ...(options.sessionId && { sessionId: options.sessionId }),
    ...(options.attributeFilters?.length && { propertyFilters: options.attributeFilters }),
  };

  return await ObserveQuery.feedbackListAsync(graphqlClient, {
    appId,
    filter,
    first: options.limit,
    orderBy: NEWEST_FEEDBACK_REPORTS_FIRST,
    ...(options.after && { after: options.after }),
  });
}

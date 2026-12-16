import {
  AppObserveFeedbackRatingScaleInput,
  AppObserveFeedbackReportStatus,
} from '../graphql/generated';

// The API accepts scales of whole numbers with 0 <= min < max <= 10.
export const FEEDBACK_RATING_MIN = 0;
export const FEEDBACK_RATING_MAX = 10;

// The API rejects longer status notes.
export const MAX_FEEDBACK_STATUS_NOTES_LENGTH = 2048;

// In the order a report moves through them.
const FEEDBACK_STATUS_BY_FLAG_VALUE: Record<string, AppObserveFeedbackReportStatus> = {
  new: AppObserveFeedbackReportStatus.New,
  reviewed: AppObserveFeedbackReportStatus.Reviewed,
  done: AppObserveFeedbackReportStatus.Done,
};

export const allowedFeedbackStatusFlagValues = Object.keys(FEEDBACK_STATUS_BY_FLAG_VALUE);

export function feedbackStatusFromFlag(value: string): AppObserveFeedbackReportStatus {
  const status = FEEDBACK_STATUS_BY_FLAG_VALUE[value];
  if (!status) {
    throw new Error(`Unknown feedback status: "${value}"`);
  }
  return status;
}

export function parseFeedbackRatingScale(input: string): AppObserveFeedbackRatingScaleInput {
  const match = /^(\d+)-(\d+)$/.exec(input.trim());
  const min = match ? Number(match[1]) : NaN;
  const max = match ? Number(match[2]) : NaN;
  if (!match || min < FEEDBACK_RATING_MIN || max > FEEDBACK_RATING_MAX || min >= max) {
    throw new Error(
      `Invalid --rating-scale "${input}". Expected min-max with whole numbers from ${FEEDBACK_RATING_MIN} to ${FEEDBACK_RATING_MAX} and min below max, such as 1-5.`
    );
  }
  return { min, max };
}

export function assertFeedbackRatingInScale(
  rating: number,
  scale: AppObserveFeedbackRatingScaleInput
): void {
  if (rating < scale.min || rating > scale.max) {
    throw new Error(`--rating ${rating} is outside --rating-scale ${scale.min}-${scale.max}.`);
  }
}

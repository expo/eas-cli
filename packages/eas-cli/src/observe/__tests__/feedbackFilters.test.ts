import { AppObserveFeedbackReportStatus } from '../../graphql/generated';
import {
  allowedFeedbackStatusFlagValues,
  assertFeedbackRatingInScale,
  feedbackStatusFromFlag,
  parseFeedbackRatingScale,
} from '../feedbackFilters';

describe(parseFeedbackRatingScale, () => {
  it.each([
    ['1-5', { min: 1, max: 5 }],
    ['0-1', { min: 0, max: 1 }],
    ['0-10', { min: 0, max: 10 }],
    [' 1-10 ', { min: 1, max: 10 }],
  ])('parses %p', (input, expected) => {
    expect(parseFeedbackRatingScale(input)).toEqual(expected);
  });

  it.each(['5', '1-', '-5', '1.5-5', '1-5.0', '5-1', '3-3', '0-11', 'a-b', '1 - 5', ''])(
    'rejects %p',
    input => {
      expect(() => parseFeedbackRatingScale(input)).toThrow(/Invalid --rating-scale/);
    }
  );
});

describe(assertFeedbackRatingInScale, () => {
  it('accepts a rating on the scale, including its ends', () => {
    expect(() => {
      assertFeedbackRatingInScale(1, { min: 1, max: 5 });
    }).not.toThrow();
    expect(() => {
      assertFeedbackRatingInScale(5, { min: 1, max: 5 });
    }).not.toThrow();
  });

  it('rejects a rating outside the scale', () => {
    expect(() => {
      assertFeedbackRatingInScale(0, { min: 1, max: 5 });
    }).toThrow('--rating 0 is outside --rating-scale 1-5.');
    expect(() => {
      assertFeedbackRatingInScale(6, { min: 1, max: 5 });
    }).toThrow(/outside/);
  });
});

describe(feedbackStatusFromFlag, () => {
  it('maps every flag value to its status', () => {
    expect(allowedFeedbackStatusFlagValues).toEqual(['new', 'reviewed', 'done']);
    expect(feedbackStatusFromFlag('new')).toBe(AppObserveFeedbackReportStatus.New);
    expect(feedbackStatusFromFlag('reviewed')).toBe(AppObserveFeedbackReportStatus.Reviewed);
    expect(feedbackStatusFromFlag('done')).toBe(AppObserveFeedbackReportStatus.Done);
  });

  it('rejects an unknown value', () => {
    expect(() => feedbackStatusFromFlag('closed')).toThrow(/Unknown feedback status/);
  });
});

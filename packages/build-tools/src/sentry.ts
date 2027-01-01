import * as sentryNode from '@sentry/node';
import mapValues from 'lodash/mapValues';

type CaptureOptions = {
  tags?: Record<string, string>;
  extras?: Record<string, unknown>;
  level?: sentryNode.SeverityLevel;
  includeBreadcrumbs?: boolean;
};

type MaskSecrets = <T>(value: T) => T;

const MAX_MESSAGE_LENGTH = 250;
const MAX_EXTRA_LENGTH = 10_000;

type SentryAPI = {
  setup(opts: {
    dsn: string | null;
    environment: string;
    tags?: Record<string, string>;
    maskSecrets: MaskSecrets;
  }): void;
  /** Adds tags to every later event from this process. */
  setTags(tags: Record<string, string>): void;
  capture(msg: string, options?: CaptureOptions): void;
  capture(msg: string, err: Error | undefined, options?: CaptureOptions): void;
  capture(err: Error, options?: CaptureOptions): void;
  flush(timeoutMs?: number): Promise<boolean>;
};

export const Sentry: SentryAPI = {
  setup({ dsn, environment, tags, maskSecrets }) {
    if (dsn) {
      sentryNode.init({
        dsn,
        environment,
        ...(tags ? { initialScope: { tags } } : {}),
        // By default, the SDK cuts messages to 250 characters before `beforeSend`, which can cut a secret.
        maxValueLength: 0,
        stackParser: (stack, skipFirst) =>
          sentryNode.defaultStackParser(maskSecrets(stack), skipFirst),
        beforeSend: event => maskEvent(event, maskSecrets),
      });
    }
  },

  setTags(tags) {
    sentryNode.setTags(tags);
  },

  capture(arg1: string | Error, arg2?: Error | CaptureOptions, arg3?: CaptureOptions): void {
    let msg: string | undefined;
    let err: Error | undefined;
    let options: CaptureOptions = {};

    if (arg1 instanceof Error) {
      err = arg1;
      options = (arg2 as CaptureOptions | undefined) ?? {};
    } else {
      msg = arg1;
      if (arg3 !== undefined) {
        // 3-arg form: arg2 unambiguously means err (null/undefined → no err)
        options = arg3;
        if (arg2 !== undefined && arg2 !== null) {
          err = arg2 instanceof Error ? arg2 : new Error(String(arg2));
        }
      } else if (arg2 instanceof Error) {
        err = arg2;
      } else if (arg2 !== undefined && arg2 !== null) {
        // 2-arg form: non-Error object → options; primitive → coerced err
        if (typeof arg2 === 'object') {
          options = arg2;
        } else {
          err = new Error(String(arg2));
        }
      }
    }

    sentryNode.withScope(scope => {
      if (options.includeBreadcrumbs === false) {
        scope.clearBreadcrumbs();
      }
      if (options.tags) {
        scope.setTags(options.tags);
      }
      if (options.extras) {
        scope.setExtras(options.extras);
      }
      if (options.level) {
        scope.setLevel(options.level);
      }

      if (err) {
        if (msg && err.message !== msg) {
          scope.setExtra('message', msg);
        }
        sentryNode.captureException(err);
      } else if (msg) {
        sentryNode.captureMessage(msg);
      }
    });
  },

  flush(timeoutMs: number = 2000): Promise<boolean> {
    return sentryNode.flush(timeoutMs);
  },
};

function maskEvent(event: sentryNode.Event, maskSecrets: MaskSecrets): sentryNode.Event {
  event.message = truncateMessage(maskSecrets(event.message));

  for (const exception of event.exception?.values ?? []) {
    exception.type = maskSecrets(exception.type);
    exception.value = truncateMessage(maskSecrets(exception.value));
  }

  event.extra = mapValues(event.extra, value => {
    const masked = maskSecrets(value);
    return typeof masked === 'string' ? masked.slice(-MAX_EXTRA_LENGTH) : masked;
  });

  for (const breadcrumb of event.breadcrumbs ?? []) {
    breadcrumb.message = maskSecrets(breadcrumb.message);
    breadcrumb.data = mapValues(omitUrlCredentials(breadcrumb.data), value => maskSecrets(value));
  }
  return event;
}

function omitUrlCredentials(data: sentryNode.Breadcrumb['data']): sentryNode.Breadcrumb['data'] {
  if (typeof data?.url !== 'string') {
    return data;
  }
  const { 'http.query': _query, 'http.fragment': _fragment, ...rest } = data;
  return { ...rest, url: data.url.split(/[?#]/)[0] };
}

function truncateMessage(message: string | undefined): string | undefined {
  return message && message.length > MAX_MESSAGE_LENGTH
    ? `${message.slice(0, MAX_MESSAGE_LENGTH)}...`
    : message;
}

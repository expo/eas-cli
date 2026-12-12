import { JSONValue } from '@expo/json-file';

export class ApiV2Error extends Error {
  override readonly name = 'ApiV2Error';
  readonly expoApiV2ErrorCode: string;
  readonly expoApiV2ErrorDetails?: JSONValue;
  readonly expoApiV2ErrorServerStack?: string;
  readonly expoApiV2ErrorMetadata?: object;
  readonly expoApiV2ErrorRequestId?: string;
  readonly httpStatus?: number;

  constructor(
    response: {
      message: string;
      code: string;
      stack?: string;
      details?: JSONValue;
      metadata?: object;
      requestId?: string;
    },
    httpStatus?: number
  ) {
    super(response.message);
    this.expoApiV2ErrorCode = response.code;
    this.expoApiV2ErrorDetails = response.details;
    this.expoApiV2ErrorServerStack = response.stack;
    this.expoApiV2ErrorMetadata = response.metadata;
    this.expoApiV2ErrorRequestId = response.requestId;
    this.httpStatus = httpStatus;
  }
}

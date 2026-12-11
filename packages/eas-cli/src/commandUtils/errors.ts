import { Errors } from '@oclif/core';

import type { JsonErrorOutput } from '../utils/json';

export class EasCommandError extends Errors.CLIError {
  /** True when the command already printed the message, so `EasCommand.catch` must not print it again. */
  public readonly messageAlreadyPrinted: boolean;

  readonly details?: Omit<JsonErrorOutput, 'message' | 'errorCode'>;

  constructor(
    message: string,
    {
      messageAlreadyPrinted = false,
      code,
      exitCode,
    }: { messageAlreadyPrinted?: boolean; code?: string; exitCode?: number } = {}
  ) {
    super(message, { code, exit: exitCode ?? 1 });
    this.messageAlreadyPrinted = messageAlreadyPrinted;
  }
}

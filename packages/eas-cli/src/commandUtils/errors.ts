import { Errors } from '@oclif/core';

export class EasCommandError extends Errors.CLIError {
  /** True when the command already printed the message, so `EasCommand.catch` must not print it again. */
  public readonly messageAlreadyPrinted: boolean;
  public readonly details?: object;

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

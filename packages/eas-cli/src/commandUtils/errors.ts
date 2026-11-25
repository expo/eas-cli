import { Errors } from '@oclif/core';

export class EasCommandError<Details extends object = object> extends Errors.CLIError {
  /** True when the command already printed the message, so `EasCommand.catch` must not print it again. */
  public readonly messageAlreadyPrinted: boolean;
  public readonly details?: Details;

  constructor(
    message: string,
    {
      messageAlreadyPrinted = false,
      code,
      details,
      exitCode,
    }: { messageAlreadyPrinted?: boolean; code?: string; details?: Details; exitCode?: number } = {}
  ) {
    super(message, { code, exit: exitCode ?? 1 });
    this.details = details;
    this.messageAlreadyPrinted = messageAlreadyPrinted;
  }
}

import ContextField, { ContextOptions } from './ContextField';

/**
 * Loads the module of a context field when a command first needs its value.
 *
 * `EasCommand` declares the context fields for all commands. This keeps commands that don't use a
 * project, such as `eas whoami`, from loading the project config code and its dependencies.
 */
export default class LazyContextField<T> extends ContextField<T> {
  constructor(
    private readonly loadContextFieldClassAsync: () => Promise<new () => ContextField<T>>
  ) {
    super();
  }

  async getValueAsync(options: ContextOptions): Promise<T> {
    const ContextFieldClass = await this.loadContextFieldClassAsync();
    return await new ContextFieldClass().getValueAsync(options);
  }
}

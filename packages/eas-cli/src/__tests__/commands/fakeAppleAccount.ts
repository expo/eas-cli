/** Stands for Apple. It rejects each login. */
export class FakeAppleAccount {
  /** The number of times that the CLI tried to log in. */
  public logins = 0;

  public async authenticateAsync(): Promise<never> {
    this.logins++;
    throw new Error('Apple rejected the login');
  }
}

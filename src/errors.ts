/**
 * An error the model can recover from (bad id, unknown currency, unreadable file).
 * Its message is shown to the model as-is, so it should say what to do next.
 * Any other thrown error is treated as unexpected and reported generically.
 */
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserError";
  }
}

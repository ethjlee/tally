// These two can quote decrypted ledger text in their messages.
const QUOTES_INPUT = new Set(["SyntaxError", "ZodError"]);

export function logServerError(context: string, error: unknown): void {
  const { name = "Error", code, message } = Object(error) as {
    name?: string;
    code?: string;
    message?: string;
  };
  console.error(context, JSON.stringify({
    name,
    code,
    message: QUOTES_INPUT.has(name) ? undefined : message
  }));
}

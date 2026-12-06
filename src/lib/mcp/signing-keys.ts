import { reportError } from "@/lib/report-error";

/**
 * Riding out a moment when the MCP endpoint can't read Trivet's signing keys.
 *
 * Before answering an assistant, `/api/mcp` checks its access token against
 * the public keys Trivet signs tokens with. `requireMcpAuth` (from
 * `@better-auth/mcp`) only takes those keys from a web address, so each newly
 * started server fetches Trivet's own `/api/auth/jwks`, which reads them from
 * the database. Every server keeps the keys once it has them, so this happens
 * rarely. But a failed read there (a database that is waking up, say) came
 * back as "Jwks failed: Internal Server Error". That error escaped the route,
 * so the assistant got a bare 500 and Sentry got a crash.
 *
 * A failed fetch is not kept, so asking again fetches afresh. This tries once
 * more after a short pause. If that fails too, it answers 503 with a
 * `retry-after`, which assistants treat as "try again shortly", and reports
 * the failure once as a caught error, not a crash.
 *
 * Retrying with the same request is safe: the keys are needed to check the
 * token, which happens before the body is read.
 */

/** How long to wait before asking for the keys again. */
export const RETRY_AFTER_MS = 250;
/** What the 503 tells an assistant to wait, in seconds. */
export const RETRY_AFTER_SECONDS = 5;

/**
 * Whether an error is the verifier failing to get the keys, as against
 * anything about the token or the request.
 */
export function isSigningKeyFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  // jose's timeout waiting for the keys.
  if ((error as { code?: unknown }).code === "ERR_JWKS_TIMEOUT") return true;
  return (
    // The keys address answered with an error (the one Sentry showed).
    error.message.startsWith("Jwks failed") ||
    // It couldn't be reached at all.
    error.message === "JWKS fetch failed" ||
    // It answered with nothing.
    error.message === "No jwks found"
  );
}

export function withSigningKeyRetry(
  handler: (request: Request) => Promise<Response>,
  wait: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      return await handler(request);
    } catch (error) {
      if (!isSigningKeyFailure(error)) throw error;
    }
    await wait(RETRY_AFTER_MS);
    try {
      return await handler(request);
    } catch (error) {
      if (!isSigningKeyFailure(error)) throw error;
      reportError("[mcp] could not read the signing keys", error);
      return Response.json(
        {
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message:
              "Lowkey Meal couldn't check this request just now. Try again.",
          },
          id: null,
        },
        {
          status: 503,
          headers: { "retry-after": String(RETRY_AFTER_SECONDS) },
        },
      );
    }
  };
}

import { createMcpProtectedRequestHandler } from "@better-auth/mcp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reportError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/report-error", () => ({ reportError }));

import {
  RETRY_AFTER_MS,
  RETRY_AFTER_SECONDS,
  isSigningKeyFailure,
  withSigningKeyRetry,
} from "@/lib/mcp/signing-keys";

/**
 * The MCP endpoint riding out a failed read of Trivet's signing keys, which
 * Sentry showed as "Jwks failed: Internal Server Error" (December).
 */

const request = () =>
  new Request("https://trivetbox.com/api/mcp", { method: "POST" });
const noWait = vi.fn(async () => {});
/** An error as jose makes them: told apart by `code`. */
const joseError = (code: string) => Object.assign(new Error("jose"), { code });

beforeEach(() => {
  reportError.mockClear();
  noWait.mockClear();
});

describe("isSigningKeyFailure", () => {
  it.each([
    [
      "the keys address erroring",
      new Error("Jwks failed: Internal Server Error"),
    ],
    ["the keys address unreachable", new Error("JWKS fetch failed")],
    ["the keys address answering nothing", new Error("No jwks found")],
    ["waiting too long for the keys", joseError("ERR_JWKS_TIMEOUT")],
  ])("recognises %s", (_, error) => {
    expect(isSigningKeyFailure(error)).toBe(true);
  });

  it.each([
    ["a bad token", joseError("ERR_JWS_SIGNATURE_VERIFICATION_FAILED")],
    ["a database error in a tool", new Error("Connection terminated")],
    ["something that isn't an Error", "Jwks failed"],
  ])("leaves %s alone", (_, error) => {
    expect(isSigningKeyFailure(error)).toBe(false);
  });
});

describe("withSigningKeyRetry", () => {
  it("answers as usual when the keys are there", async () => {
    const handler = vi.fn(async () => new Response("ok"));
    const response = await withSigningKeyRetry(handler, noWait)(request());

    expect(await response.text()).toBe("ok");
    expect(handler).toHaveBeenCalledTimes(1);
    expect(noWait).not.toHaveBeenCalled();
  });

  it("tries once more after a pause, with the same request", async () => {
    const handler = vi
      .fn<(request: Request) => Promise<Response>>()
      .mockRejectedValueOnce(new Error("Jwks failed: Internal Server Error"))
      .mockResolvedValueOnce(new Response("ok"));
    const sent = request();
    const response = await withSigningKeyRetry(handler, noWait)(sent);

    expect(await response.text()).toBe("ok");
    expect(noWait).toHaveBeenCalledWith(RETRY_AFTER_MS);
    expect(handler.mock.calls.map(([r]) => r)).toEqual([sent, sent]);
    // Recovered, so nothing to report.
    expect(reportError).not.toHaveBeenCalled();
  });

  it("answers 503 and reports once when the second try fails too", async () => {
    const failure = new Error("Jwks failed: Internal Server Error");
    const handler = vi.fn(async () => {
      throw failure;
    });
    const response = await withSigningKeyRetry(handler, noWait)(request());

    expect(handler).toHaveBeenCalledTimes(2);
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe(
      String(RETRY_AFTER_SECONDS),
    );
    expect(await response.json()).toMatchObject({
      jsonrpc: "2.0",
      error: { code: -32000 },
      id: null,
    });
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(
      "[mcp] could not read the signing keys",
      failure,
    );
  });

  it("does not retry or swallow any other error", async () => {
    const failure = new Error("Connection terminated");
    const handler = vi.fn(async () => {
      throw failure;
    });

    await expect(withSigningKeyRetry(handler, noWait)(request())).rejects.toBe(
      failure,
    );
    expect(handler).toHaveBeenCalledTimes(1);
    expect(reportError).not.toHaveBeenCalled();
  });

  it("lets another error on the second try through", async () => {
    const failure = new Error("Connection terminated");
    const handler = vi
      .fn<(request: Request) => Promise<Response>>()
      .mockRejectedValueOnce(new Error("JWKS fetch failed"))
      .mockRejectedValueOnce(failure);

    await expect(withSigningKeyRetry(handler, noWait)(request())).rejects.toBe(
      failure,
    );
    expect(reportError).not.toHaveBeenCalled();
  });
});

/**
 * Against the real verifier, so a library update that words its failure
 * differently is caught here rather than in Sentry.
 */
describe("with @better-auth/mcp's own verifier", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("recognises its failure and fetches the keys afresh", async () => {
    const fetches = vi.fn(
      async () =>
        new Response("", { status: 500, statusText: "Internal Server Error" }),
    );
    vi.stubGlobal("fetch", fetches);
    const part = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const token = `${part({ alg: "EdDSA", kid: "k" })}.${part({ sub: "u" })}.x`;
    const verifying = createMcpProtectedRequestHandler(
      {
        issuer: "https://keys.example/api/auth",
        audience: "https://keys.example/api/mcp",
        // Its own address, so no other test's cached keys are used.
        jwksUrl: "https://keys.example/api/auth/jwks",
      },
      async () => new Response("ok"),
    );
    const sent = () =>
      new Request("https://keys.example/api/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      });

    const failure = await verifying(sent()).catch((error: unknown) => error);
    expect(failure).toEqual(new Error("Jwks failed: Internal Server Error"));
    expect(isSigningKeyFailure(failure)).toBe(true);

    fetches.mockClear();
    const response = await withSigningKeyRetry(verifying, noWait)(sent());
    expect(response.status).toBe(503);
    expect(fetches).toHaveBeenCalledTimes(2);
  });
});

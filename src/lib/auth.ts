import { SmsConsentSource } from "@/generated/prisma/enums";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { jwt } from "better-auth/plugins";

import { prisma } from "./db";
import { emailAvailable, getEmailSender } from "./email";
import {
  RESET_TOKEN_TTL_SECONDS,
  resetPasswordEmail,
} from "./email/reset-password";
import { checkInvite, inviteRejectionMessage, redeemInvite } from "./invites";
import { APP_NAME } from "./legal";
import { pruneUnapprovedAssistants } from "./mcp/access";
import { BASE_SCOPES, MCP_SCOPES, mcpResource } from "./mcp/resource";
import { isObjectionable, OBJECTIONABLE_REFUSAL } from "./objectionable";
import { parsePhone } from "./phone";
import { SITE_ORIGINS } from "./site";
import { reportError } from "@/lib/report-error";

const SIGN_UP_PATH = "/sign-up/email";

function readInviteCode(body: unknown): string {
  if (typeof body !== "object" || body === null) return "";
  const code = (body as { inviteCode?: unknown }).inviteCode;
  return typeof code === "string" ? code.trim() : "";
}

function readPhone(body: unknown): string {
  if (typeof body !== "object" || body === null) return "";
  const phone = (body as { phone?: unknown }).phone;
  return typeof phone === "string" ? phone.trim() : "";
}

function readSmsConsent(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  // Strictly true, never truthy: an absent field, an empty string or the
  // string "false" all mean nobody ticked anything, and the one interpretation
  // that must never be reached by accident is "they agreed".
  return (body as { smsConsent?: unknown }).smsConsent === true;
}

function readName(body: unknown): string {
  if (typeof body !== "object" || body === null) return "";
  const name = (body as { name?: unknown }).name;
  return typeof name === "string" ? name : "";
}

/**
 * Where a person's name is set. Sign-up, and better-auth's own update
 * endpoint, which the app doesn't use but anyone signed in can call.
 */
const NAME_PATHS = new Set([SIGN_UP_PATH, "/update-user"]);

function readTermsAccepted(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  // Strictly true, as with SMS consent: nothing else counts as agreeing.
  return (body as { termsAccepted?: unknown }).termsAccepted === true;
}

function readEmail(body: unknown): string {
  if (typeof body !== "object" || body === null) return "";
  const email = (body as { email?: unknown }).email;
  return typeof email === "string" ? email : "";
}

export const auth = betterAuth({
  trustedOrigins: [...SITE_ORIGINS],
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    resetPasswordTokenExpiresIn: RESET_TOKEN_TTL_SECONDS,

    /*
     * Every other session ends when the password does.
     *
     * Sessions here last thirty days, so without this a reset leaves whoever
     * prompted it still signed in for a month - which is the one case the
     * feature exists for. The cost is that the person resetting is signed out
     * on their other devices, which is the correct surprise.
     */
    revokeSessionsOnPasswordReset: true,

    /**
     * How a reset link reaches the person who asked for one.
     *
     * Better Auth owns everything hard about this - issuing the token, storing
     * it, expiring it, and refusing to say whether an address has an account
     * at all. It hands over a finished URL and asks only that it be delivered.
     *
     * Two things are worth knowing here.
     *
     * The URL is built from `BETTER_AUTH_URL`. That variable is not in env.ts's
     * REQUIRED list, so a wrong value does not fail at startup - it produces
     * reset links pointing at an origin nobody is serving, and the only symptom
     * is people saying the link is broken. DEPLOYING.md says the same thing
     * about sign-in; this is the second thing it silently breaks.
     *
     * A send that fails is logged and swallowed rather than thrown. Throwing
     * here turns the endpoint's deliberately uninformative answer into a 500
     * for real addresses and a 200 for made-up ones, which hands back exactly
     * the account-enumeration oracle better-auth went to the trouble of
     * closing. The person is told to check their mail either way; the log is
     * where the truth lives.
     */
    sendResetPassword: async ({ user, url }) => {
      if (!emailAvailable()) {
        reportError(
          "[reset] no email provider configured, so a reset link was " +
            "requested and could not be delivered. Set RESEND_API_KEY and " +
            "EMAIL_FROM.",
        );
        return;
      }

      const { subject, text } = resetPasswordEmail({ url, brand: APP_NAME });
      const result = await getEmailSender().send({
        to: user.email,
        subject,
        text,
      });

      if (!result.ok) {
        reportError("[reset] could not send the link:", result.error);
      }
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
  },
  /*
   * Lowkey Meal as the sign-in for people's AI assistants (MCP-PLAN.md).
   *
   * `mcp()` makes Lowkey Meal an OAuth 2.1 provider whose tokens are bound to the
   * MCP server's address; `jwt()` signs them. An assistant sends the person to
   * Lowkey Meal's own sign-in, then to the consent page, where they approve what
   * it may do (look; plan too, once the write tools exist). Signing in grants
   * nothing by itself.
   *
   * Assistants register either by Client ID Metadata Documents (`cimd()`,
   * which MCP now prefers) or by open dynamic registration, which many still
   * use. Registration alone gives an assistant nothing: every grant still
   * needs a person to sign in and approve it.
   */
  /*
   * Limits on how often anyone can try a password or register an assistant,
   * per caller. Kept in the database: Vercel runs many short-lived
   * instances, and the default in-memory counts started from nothing in
   * each, which is no limit at all to someone guessing passwords. On in
   * production only (Better Auth's default), so tests and local development
   * can sign in freely.
   */
  rateLimit: {
    storage: "database",
    customRules: {
      // Ten tries in five minutes is plenty for a person and slow for a
      // guesser; Better Auth's own default (3 in 10 seconds) still applies
      // to the other sign-in routes.
      "/sign-in/email": { window: 300, max: 10 },
      // Registering an assistant needs no account, so it is the one write
      // anyone on the internet can make. A real assistant registers once.
      "/oauth2/register": { window: 3600, max: 10 },
    },
  },
  plugins: [
    jwt(),
    mcp({
      loginPage: "/sign-in",
      consentPage: "/consent",
      resource: mcpResource(),
      scopes: [...BASE_SCOPES, MCP_SCOPES.read, MCP_SCOPES.write],
      // Listed with its scopes rather than left open: the plugin records an
      // open resource with a null scope list, which Postgres arrays (and so
      // the Prisma schema) cannot hold.
      resources: [
        {
          identifier: mcpResource(),
          allowedScopes: [...BASE_SCOPES, MCP_SCOPES.read, MCP_SCOPES.write],
        },
      ],
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      // Tools that sign in through a callback on the person's own machine
      // (Claude Code, Cursor, the MCP Inspector) rarely say they are native
      // apps, and as "web" clients their http://localhost callback would be
      // refused. Inferred from the callback instead; PKCE is still required.
      clientRegistrationDefaultApplicationType: "infer",
    }),
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
  ],
  hooks: {
    // The recipe library is shared but not public: an account only exists
    // because someone already inside issued an invite. Signup is gated here
    // rather than by `disableSignUp`, which would block it outright and leave
    // no way in at all.
    before: createAuthMiddleware(async (ctx) => {
      // A name is shown beside the person's reviews to other households
      // (`objectionable.ts`).
      if (NAME_PATHS.has(ctx.path) && isObjectionable(readName(ctx.body))) {
        throw new APIError("BAD_REQUEST", {
          message: OBJECTIONABLE_REFUSAL.name,
        });
      }
      if (ctx.path !== SIGN_UP_PATH) return;

      // Guideline 1.2: agreeing to the terms is part of making an account.
      if (!readTermsAccepted(ctx.body)) {
        throw new APIError("BAD_REQUEST", {
          message:
            "Agree to the Terms of Service and Privacy Policy to create an account.",
        });
      }

      const code = readInviteCode(ctx.body);
      if (!code) {
        throw new APIError("FORBIDDEN", {
          message: "An invite code is required to create an account.",
        });
      }

      const result = await checkInvite(code, readEmail(ctx.body));
      if (!result.ok) {
        throw new APIError("FORBIDDEN", {
          message: inviteRejectionMessage[result.reason],
        });
      }
    }),

    // Consume the invite once the account exists.
    //
    // Validation above is not enough on its own: two people racing the same
    // code would both pass it. `redeemInvite` settles that race atomically in
    // the database, and whoever loses has their just-created account removed -
    // an account that reached this point without consuming an invite is
    // exactly what the gate exists to prevent.
    after: createAuthMiddleware(async (ctx) => {
      // Each new assistant registration clears out old ones nobody ever
      // approved, so open registration cannot pile up rows (see
      // `pruneUnapprovedAssistants`). Never allowed to fail the request.
      if (ctx.path === "/oauth2/register") {
        await pruneUnapprovedAssistants().catch((error) =>
          reportError("[mcp] could not prune registrations", error),
        );
        return;
      }
      if (ctx.path !== SIGN_UP_PATH) return;

      const userId = ctx.context.newSession?.user.id;
      if (!userId) return;

      const code = readInviteCode(ctx.body);

      // Redemption can fail two ways, and they need telling apart. Answering
      // false means somebody else got there first. Throwing means the database
      // refused - and the account still has to go, or the address it was
      // created with is held hostage: the same person retrying with the same
      // email is told it already exists, having never got an account at all.
      let redeemed = false;
      let failure: unknown = null;
      try {
        redeemed = code ? await redeemInvite(code, userId) : false;
      } catch (error) {
        failure = error;
      }

      if (redeemed) {
        // The before-hook refused the sign-up without the tick, so this is a
        // record of it rather than a check.
        await prisma.user
          .update({
            where: { id: userId },
            data: { termsAcceptedAt: new Date() },
          })
          .catch((error) => {
            reportError("[signup] could not record terms", error);
          });

        // Optional, and stored after the account is safely its own. A number
        // that will not parse is dropped rather than refused: it buys one
        // convenience, and losing a whole signup over a typo in a field nobody
        // had to fill in would be a poor trade. It can be set on the household
        // page afterwards, where a mistake can actually be seen and corrected.
        const phone = parsePhone(readPhone(ctx.body));
        if (phone.ok) {
          // The tick is only honoured alongside a number that parsed. Consent
          // recorded against a number the app failed to store would be a
          // permission to text nobody, and it would read in an audit as an
          // opt-in with nothing behind it.
          const consented = readSmsConsent(ctx.body);
          await prisma.user
            .update({
              where: { id: userId },
              data: {
                phone: phone.e164,
                ...(consented
                  ? {
                      smsConsentAt: new Date(),
                      smsConsentSource: SmsConsentSource.CHECKBOX,
                    }
                  : {}),
              },
            })
            .catch((error) => {
              reportError("[signup] could not store phone", error);
            });
        }
        return;
      }

      await prisma.user.delete({ where: { id: userId } }).catch(() => {
        // Already gone, or never committed. Either way the account is not
        // usable and the error below is still the right answer.
      });

      if (failure) {
        // The only record of what actually happened: better-auth turns this
        // into a status code, and the person signing up cannot be shown a
        // database error.
        reportError("[invite] redemption failed", failure);
        throw new APIError("INTERNAL_SERVER_ERROR", {
          message: "Something went wrong setting that account up. Try again.",
        });
      }

      throw new APIError("FORBIDDEN", {
        message: "That invite has already been used.",
      });
    }),
  },
});

export type Session = typeof auth.$Infer.Session;

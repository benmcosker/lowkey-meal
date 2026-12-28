"use server";

import { revalidatePath } from "next/cache";

import {
  createInvite,
  emailInvite,
  inviteLink,
  revokeInvite,
  type InviteEmailStatus,
} from "@/lib/invites";
import { prisma } from "@/lib/db";
import { isObjectionable, OBJECTIONABLE_REFUSAL } from "@/lib/objectionable";
import {
  renameHousehold,
  renameSelf,
  saveOwnPhone,
  setDefaultServings,
} from "@/lib/household";
import { requireHousehold } from "@/lib/session";
import { reportError } from "@/lib/report-error";

export type InviteKind = "family" | "outside";

/**
 * As much of a failure as is safe to put on the screen.
 *
 * A database error's text can name columns, constraints and values, so it does
 * not belong in a browser. Its *code* names nothing - P2003 is a foreign key,
 * P2002 a duplicate - and it is the difference between somebody reporting
 * "it broke" and reporting something anyone can act on. This household runs on
 * two accounts and the person hitting the error is the person who has to fix
 * it; making them go and find a serverless log first is a poor trade.
 */
function hint(error: unknown): string {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : null;

  return code ? `Please try again, and mention ${code}.` : "Please try again.";
}

export type CreatedInvite = {
  code: string;
  /** `/sign-up?code=...` on this deployment's own origin - see `inviteLink`. */
  link: string;
  /** The address it was made for, when there is one. */
  email: string | null;
  /**
   * What happened when it was mailed there. Null when no address was given,
   * so there was nothing to send.
   */
  emailed: InviteEmailStatus | null;
  expiresAt: string;
  kind: InviteKind;
  /** The name the new household will take, when the sender chose one. */
  householdName: string | null;
};

export type InviteResult =
  { ok: true; invite: CreatedInvite } | { ok: false; error: string };

/**
 * Mint a code for someone.
 *
 * The two kinds differ in one thing, and it is the thing worth being careful
 * about: a family invite hands over everything this household can see, and an
 * outside one hands over nothing at all. The kind is decided here from the
 * sender's own household rather than taken from the client, so a tampered form
 * post cannot add someone to a family they were never invited to.
 */
export async function createInviteAction(
  kind: InviteKind,
  email?: string,
  householdName?: string,
): Promise<InviteResult> {
  const user = await requireHousehold();

  const trimmed = email?.trim() ?? "";
  if (trimmed && !trimmed.includes("@")) {
    return { ok: false, error: "That does not look like an email address." };
  }
  // The name the new household starts with, shown to other households.
  if (kind === "outside" && isObjectionable(householdName)) {
    return { ok: false, error: OBJECTIONABLE_REFUSAL.name };
  }

  let invite;
  try {
    invite = await createInvite({
      createdById: user.id,
      householdId: kind === "family" ? user.householdId : null,
      householdName: kind === "outside" ? householdName : null,
      email: trimmed || null,
    });
  } catch (error) {
    // An unhandled throw here reaches the browser as a bare Next.js error
    // digest - a number, with the message stripped out because it is a server
    // error. That is the right thing to show a stranger and useless to
    // everyone, including whoever has to work out what went wrong.
    reportError("[invite] could not create", error);
    return {
      ok: false,
      error: `That code could not be created. ${hint(error)}`,
    };
  }

  // Mailed only after the code exists, and never allowed to undo it: a
  // provider that refuses is reported back beside a working code the person
  // can still text or copy.
  const emailed = trimmed
    ? await emailInvite({
        code: invite.code,
        email: trimmed,
        inviterName: user.name,
        kind,
        householdName: kind === "outside" ? householdName : null,
      })
    : null;

  revalidatePath("/household");
  return {
    ok: true,
    invite: {
      code: invite.code,
      link: inviteLink(invite.code),
      email: trimmed || null,
      emailed,
      expiresAt: invite.expiresAt.toISOString(),
      kind,
      householdName: kind === "outside" ? householdName?.trim() || null : null,
    },
  };
}

export type EmailAgainResult =
  { ok: true; status: InviteEmailStatus } | { ok: false; error: string };

/**
 * Mail a pending invite again, for when the first one went to spam.
 *
 * Only your own invites, only ones still usable, and only to the address the
 * invite was made for - never a new one. Changing the address would change
 * who the code is pinned to, and that is a new invite, not a resend.
 */
export async function emailInviteAgainAction(
  inviteId: string,
): Promise<EmailAgainResult> {
  const user = await requireHousehold();

  const invite = await prisma.invite.findFirst({
    where: {
      id: inviteId,
      createdById: user.id,
      redeemedAt: null,
      expiresAt: { gt: new Date() },
      email: { not: null },
    },
    select: {
      code: true,
      email: true,
      householdId: true,
      householdName: true,
    },
  });
  if (!invite?.email) {
    return { ok: false, error: "That invite can no longer be emailed." };
  }

  const status = await emailInvite({
    code: invite.code,
    email: invite.email,
    inviterName: user.name,
    kind: invite.householdId ? "family" : "outside",
    householdName: invite.householdName,
  });
  return { ok: true, status };
}

export type RenameResult =
  { ok: true; name: string } | { ok: false; error: string };

export async function renameHouseholdAction(
  name: string,
): Promise<RenameResult> {
  const user = await requireHousehold();
  if (isObjectionable(name)) {
    return { ok: false, error: OBJECTIONABLE_REFUSAL.name };
  }

  let saved: string | null;
  try {
    saved = await renameHousehold(user.householdId, name);
  } catch (error) {
    reportError("[household] could not rename", error);
    return { ok: false, error: "That name could not be saved. Try again." };
  }
  if (!saved) return { ok: false, error: "Give the household a name." };

  revalidatePath("/household");
  return { ok: true, name: saved };
}

/** Change your own name. Never anybody else's: it takes no id to act on. */
export async function renameMeAction(name: string): Promise<RenameResult> {
  const user = await requireHousehold();
  if (isObjectionable(name)) {
    return { ok: false, error: OBJECTIONABLE_REFUSAL.name };
  }

  let saved: string | null;
  try {
    saved = await renameSelf(user.id, name);
  } catch (error) {
    reportError("[household] could not rename self", error);
    return { ok: false, error: "That name could not be saved. Try again." };
  }
  if (!saved) return { ok: false, error: "Give yourself a name." };

  revalidatePath("/household");
  revalidatePath("/plan");
  return { ok: true, name: saved };
}

/**
 * How many this household cooks for.
 *
 * It changes what the next dinner is planned for and nothing that already
 * exists. A week already on the planner keeps the numbers it was given -
 * changing them from here would rewrite a plan somebody made on purpose.
 */
export async function setDefaultServingsAction(
  servings: number | null,
): Promise<void> {
  const user = await requireHousehold();

  try {
    await setDefaultServings(user.householdId, servings);
  } catch (error) {
    reportError("[household] could not save the serving default", error);
    return;
  }

  revalidatePath("/household");
  revalidatePath("/plan");
}

/** Withdraw a code before anyone uses it. */
export async function revokeInviteAction(id: string): Promise<void> {
  const user = await requireHousehold();
  try {
    await revokeInvite(id, user.id);
  } catch (error) {
    // Nothing useful to say on the page - the code is either gone or it is
    // not, and the list refreshes either way - but the reason belongs in the
    // log rather than nowhere.
    reportError("[invite] could not revoke", error);
  }
  revalidatePath("/household");
}

export type PhoneResult =
  | { ok: true; phone: string | null; consented: boolean }
  | { ok: false; error: string };

/**
 * Set or clear your own number, and whether you agree to be texted.
 *
 * Never anybody else's - see saveOwnPhone. The agreement travels with the
 * number in one call because they are set by one form: a number saved without
 * the box ticked is an address the app holds and will not use.
 */
export async function saveMyPhoneAction(
  phone: string,
  consent: boolean,
): Promise<PhoneResult> {
  const user = await requireHousehold();

  try {
    const result = await saveOwnPhone(user.id, phone, consent);
    revalidatePath("/household");
    revalidatePath("/plan");
    return result;
  } catch (error) {
    reportError("[household] could not save phone", error);
    return { ok: false, error: "That number could not be saved. Try again." };
  }
}

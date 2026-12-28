"use client";

import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import MenuItem from "@mui/material/MenuItem";
import Typography from "@mui/material/Typography";
import { useState, useTransition, type FormEvent } from "react";

import {
  createInviteAction,
  emailInviteAgainAction,
  renameHouseholdAction,
  renameMeAction,
  setDefaultServingsAction,
  revokeInviteAction,
  saveMyPhoneAction,
  type CreatedInvite,
  type InviteKind,
} from "@/app/household/actions";
import { inviteMessage, smsHref } from "@/lib/invite-text";
import { formatPhone } from "@/lib/phone";
import { MAX_SERVINGS } from "@/lib/scale";

import { SmsConsentCheckbox, SmsDisclosure } from "./SmsDisclosure";

export type MemberView = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  smsConsented: boolean;
};
export type InviteView = {
  id: string;
  code: string;
  link: string;
  email: string | null;
  expiresAt: string;
  joinsFamily: boolean;
};

/**
 * What each kind of invitation actually does, in the words someone deciding
 * between them needs.
 *
 * Spelled out on the page rather than left to the label, because the two are
 * not variations on a theme: one hands over the whole library and this week's
 * plan, and the other hands over nothing at all. Getting it wrong in the
 * generous direction cannot be undone by deleting a code.
 */
const KIND_COPY: Record<InviteKind, { label: string; detail: string }> = {
  family: {
    label: "To the family",
    detail:
      "They join this household - the same weekly plan, the same pantry and the same shopping list, and they can change all of it.",
  },
  outside: {
    label: "Outside the family",
    detail:
      "They start a household of their own, with its own plan and shopping list. They see shared recipes, never your private ones.",
  },
};

export function HouseholdManager({
  householdName,
  defaultServings,
  members,
  invites,
  inviteDays,
  maxNameLength,
  myName,
  maxPersonNameLength,
  myPhone,
  myConsent,
  smsConfigured,
}: {
  householdName: string;
  /** How many this household cooks for, or null when nobody has said. */
  defaultServings: number | null;
  members: MemberView[];
  invites: InviteView[];
  inviteDays: number;
  maxNameLength: number;
  myName: string;
  maxPersonNameLength: number;
  myPhone: string | null;
  myConsent: boolean;
  smsConfigured: boolean;
}) {
  return (
    <Stack spacing={3}>
      <HouseholdName
        current={householdName}
        maxLength={maxNameLength}
        defaultServings={defaultServings}
      />
      <MyName current={myName} maxLength={maxPersonNameLength} />
      <MyPhone
        current={myPhone}
        consented={myConsent}
        smsConfigured={smsConfigured}
      />
      <Members members={members} householdName={householdName} />
      <InviteForm inviteDays={inviteDays} maxNameLength={maxNameLength} />
      {invites.length > 0 ? <PendingInvites invites={invites} /> : null}
    </Stack>
  );
}

function HouseholdName({
  current,
  maxLength,
  defaultServings,
}: {
  current: string;
  maxLength: number;
  /** How many this household cooks for, or null when nobody has said. */
  defaultServings: number | null;
}) {
  const [draft, setDraft] = useState(current);
  const [servings, setServings] = useState(
    defaultServings == null ? "" : String(defaultServings),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const savedServings = defaultServings == null ? "" : String(defaultServings);
  /*
   * Either field having moved is enough to enable Save.
   *
   * The serving count used to save itself the moment it changed, with the
   * name's Save button sitting disabled beside it. That reads as a button
   * that has not noticed - somebody picks six, sees a greyed-out Save, and
   * cannot tell whether anything happened. One button for the card, and it
   * lights up for whichever field moved.
   */
  const changed = draft.trim() !== current || servings !== savedServings;

  function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      if (servings !== savedServings) {
        await setDefaultServingsAction(
          servings === "" ? null : Number(servings),
        );
      }
      if (draft.trim() !== current) {
        const result = await renameHouseholdAction(draft);
        if (!result.ok) {
          setError(result.error);
          return;
        }
      }
    });
  }

  return (
    <Card>
      <CardContent component="form" onSubmit={save}>
        <Typography variant="h2" sx={{ mb: 2 }}>
          Household
        </Typography>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
          <TextField
            label="Name"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            slotProps={{ htmlInput: { maxLength } }}
            fullWidth
            size="small"
          />
          <Button
            type="submit"
            variant="outlined"
            disabled={!changed || pending}
            sx={{ flexShrink: 0 }}
          >
            Save
          </Button>
        </Stack>
        <Box sx={{ mt: 2 }}>
          <ServingDefault
            value={servings}
            onChange={setServings}
            disabled={pending}
          />
        </Box>

        {error ? (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * How many this household cooks for.
 *
 * A field in the household card's form, saved by that card's Save button
 * along with the name. It used to save itself on change, which left the Save
 * button beside it greyed out and looking broken.
 *
 * What it changes is the next dinner planned, not the week already on the
 * planner: a plan somebody made on purpose is not rewritten from a settings
 * page, and the planner has its own per-evening control for the Saturday when
 * four become eight.
 *
 * It only ever raises a dish. A recipe for eight planned by a household of
 * two is still a recipe for eight - this app does not scale down - so the
 * number is a floor under the week rather than a target for it.
 */
function ServingDefault({
  value,
  onChange,
  disabled,
}: {
  /** The chosen count as a string, or "" for "whatever the recipe makes". */
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const choices = Array.from({ length: MAX_SERVINGS }, (_, i) => i + 1);

  return (
    <Stack spacing={1}>
      <TextField
        select
        size="small"
        label="Usually cooking for"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        sx={{ maxWidth: { sm: 260 } }}
      >
        {/*
         * A real answer rather than a blank: it puts the app back to planning
         * each dish for whatever it makes, which is what it did before anyone
         * was asked.
         */}
        <MenuItem value="">Whatever the recipe makes</MenuItem>
        {choices.map((choice) => (
          <MenuItem key={choice} value={String(choice)}>
            {choice}
          </MenuItem>
        ))}
      </TextField>
      <Typography variant="caption" color="text.secondary">
        New dinners are planned for this. It never cooks a recipe for fewer
        people than it was written for, and this week&rsquo;s plan keeps the
        numbers it already has.
      </Typography>
    </Stack>
  );
}

/**
 * Your own number, and only ever your own.
 *
 * A phone number is the one field here that reaches somebody outside the app,
 * so nobody gets to type it on another person's behalf: a digit wrong sends
 * the week's shopping to a stranger who never asked for it.
 */
/** Your own name, as the rest of the household sees it. */
function MyName({
  current,
  maxLength,
}: {
  current: string;
  maxLength: number;
}) {
  const [draft, setDraft] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await renameMeAction(draft);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setDraft(result.name);
      setSaved(true);
    });
  }

  return (
    <Card>
      <CardContent component="form" onSubmit={save}>
        <Typography variant="h2" sx={{ mb: 1 }}>
          Your name
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          How you are listed to everyone in this household.
        </Typography>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
          <TextField
            label="Name"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setSaved(false);
            }}
            slotProps={{ htmlInput: { maxLength } }}
            fullWidth
            size="small"
          />
          <Button
            type="submit"
            variant="outlined"
            disabled={draft.trim() === current || pending}
            sx={{ flexShrink: 0 }}
          >
            Save
          </Button>
        </Stack>
        {error ? (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        ) : null}
        {saved ? (
          <Alert severity="success" sx={{ mt: 2 }}>
            Saved.
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}

function MyPhone({
  current,
  consented,
  smsConfigured,
}: {
  current: string | null;
  consented: boolean;
  smsConfigured: boolean;
}) {
  const [draft, setDraft] = useState(current ? formatPhone(current) : "");
  // Seeded from what is stored rather than from whether a number exists: the
  // two really are separate, and somebody who unticked the box last week
  // should not find it ticked again today.
  const [consent, setConsent] = useState(consented);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(null);

    startTransition(async () => {
      const result = await saveMyPhoneAction(draft, consent);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setDraft(result.phone ? formatPhone(result.phone) : "");
      setConsent(result.consented);
      setSaved(
        !result.phone
          ? "Removed."
          : result.consented
            ? "Saved. You will get the week's list by text."
            : "Saved. You will not be texted until you check the box.",
      );
    });
  }

  return (
    <Card>
      <CardContent component="form" onSubmit={save}>
        <Typography variant="h2" sx={{ mb: 0.5 }}>
          Your phone
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          {smsConfigured
            ? "Used to text you the week's shopping list. Clear it to stop."
            : "Texting is not set up on this deployment yet, so a number here does nothing for now."}
        </Typography>

        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
          <TextField
            label="Phone"
            type="tel"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="(555) 123-4567"
            autoComplete="tel"
            fullWidth
            size="small"
          />
          <Button type="submit" variant="outlined" disabled={pending}>
            Save
          </Button>
        </Stack>

        {/*
         * The agreement, and everything a carrier requires be shown next to it.
         * Kept under the field rather than behind a link: consent given without
         * the frequency and the cost in front of you is not really given.
         */}
        <Box sx={{ mt: 2 }}>
          <SmsConsentCheckbox
            checked={consent}
            onChange={setConsent}
            disabled={pending}
          />
          <Box sx={{ mt: 1 }}>
            <SmsDisclosure />
          </Box>
        </Box>

        {error ? (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        ) : null}
        {saved ? (
          <Alert severity="success" sx={{ mt: 2 }}>
            {saved}
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Members({
  members,
  householdName,
}: {
  members: MemberView[];
  householdName: string;
}) {
  return (
    <Card>
      <CardContent>
        <Typography variant="h2" sx={{ mb: 0.5 }}>
          Who is in {householdName}
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          {members.length === 1
            ? "Just you, for now."
            : `${members.length} people share this library and plan.`}
        </Typography>

        <Stack divider={<Divider />}>
          {members.map((member) => (
            <Box key={member.id} sx={{ py: 1.25 }}>
              <Typography>{member.name}</Typography>
              <Typography variant="body2" color="text.secondary">
                {member.email}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {/*
                 * Three states, not two. Somebody with a number who never
                 * ticked the box gets nothing, and showing their number bare -
                 * exactly as it looks for a member who does get the text -
                 * would say the opposite.
                 */}
                {!member.phone
                  ? "No number — will not get the shopping text"
                  : member.smsConsented
                    ? formatPhone(member.phone)
                    : `${formatPhone(member.phone)} — has not agreed to be texted`}
              </Typography>
            </Box>
          ))}
        </Stack>
      </CardContent>
    </Card>
  );
}

function InviteForm({
  inviteDays,
  maxNameLength,
}: {
  inviteDays: number;
  maxNameLength: number;
}) {
  const [kind, setKind] = useState<InviteKind>("family");
  const [email, setEmail] = useState("");
  const [newHousehold, setNewHousehold] = useState("");
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function send(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setCreated(null);

    startTransition(async () => {
      const result = await createInviteAction(kind, email, newHousehold);
      if (result.ok) {
        setCreated(result.invite);
        setEmail("");
        setNewHousehold("");
      } else {
        setError(result.error);
      }
    });
  }

  return (
    <Card>
      <CardContent component="form" onSubmit={send}>
        <Typography variant="h2" sx={{ mb: 2 }}>
          Invite someone
        </Typography>

        <ToggleButtonGroup
          exclusive
          value={kind}
          onChange={(_, next: InviteKind | null) => next && setKind(next)}
          size="small"
          sx={{ mb: 1.5 }}
        >
          {(Object.keys(KIND_COPY) as InviteKind[]).map((value) => (
            <ToggleButton key={value} value={value}>
              {KIND_COPY[value].label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>

        <Typography color="text.secondary" sx={{ mb: 2 }}>
          {KIND_COPY[kind].detail}
        </Typography>

        <Stack spacing={1.5}>
          {kind === "outside" ? (
            <TextField
              label="Name their household (optional)"
              placeholder="The Smiths"
              value={newHousehold}
              onChange={(e) => setNewHousehold(e.target.value)}
              slotProps={{ htmlInput: { maxLength: maxNameLength } }}
              helperText="What their family will be called. Left blank, it takes their own name."
              fullWidth
              size="small"
            />
          ) : null}

          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            <TextField
              label="Their email (optional)"
              /*
               * A helper rather than the placeholder it replaces. The field
               * does two things - sends the invitation, and locks the code to
               * that address - and a placeholder said only the second, only
               * while the field had focus, and vanished at the first key.
               * This is the one moment before an irreversible send, and the
               * one place the lock can be explained before it turns away
               * somebody who signs up with a different address. "Lowkey Meal
               * emails it" also sets it apart from Text it, which opens your
               * own phone.
               */
              helperText="Lowkey Meal emails it. Only that address can use it."
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              fullWidth
              size="small"
            />
            {/*
             * A button beside a fullWidth TextField gets squeezed below its
             * own text and wraps - which is what made this one two lines tall.
             * Refusing to shrink fixes the cause; shrinking the line height
             * instead left it two lines on a desktop and a 28px tap target on
             * a phone, where it did not wrap at all.
             *
             * Beside the field it also stretched to the field's full height,
             * helper line included, and stood 67px tall next to a 41px box.
             * From `sm` up it keeps to the top and takes the box's height;
             * on a phone it sits full width underneath at the contained
             * button's own 49px, the better size for a thumb.
             */}
            <Button
              type="submit"
              variant="contained"
              disabled={pending}
              sx={{
                flexShrink: 0,
                alignSelf: { sm: "flex-start" },
                py: { sm: 1.25 },
              }}
            >
              Create code
            </Button>
          </Stack>
        </Stack>

        {error ? (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        ) : null}

        {created ? (
          <Alert severity="success" sx={{ mt: 2 }}>
            <Typography variant="body2" sx={{ mb: 1 }}>
              {created.kind === "family"
                ? "This code joins your household."
                : created.householdName
                  ? `This code starts ${created.householdName}.`
                  : "This code starts a household of their own."}{" "}
              It works once, and expires in {inviteDays} days.
            </Typography>
            <Typography
              sx={{
                fontFamily: "monospace",
                fontSize: "1.25rem",
                letterSpacing: 1,
              }}
            >
              {created.code}
            </Typography>
            <InviteEmailStatusLine created={created} />
            <InviteActions link={created.link} kind={created.kind} />
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * Whether the invite reached the address it was made for.
 *
 * Said every time an address was given, because the alternative - silence -
 * reads as success. A failed send sits beside a working code, so the line
 * says what to do instead rather than only that something went wrong.
 */
function InviteEmailStatusLine({ created }: { created: CreatedInvite }) {
  if (!created.email || !created.emailed) return null;

  const message =
    created.emailed === "sent"
      ? `Emailed to ${created.email}.`
      : created.emailed === "unavailable"
        ? "Email is not set up on this deployment, so text it or copy the link."
        : `It could not be emailed to ${created.email} just now - text it or copy the link instead.`;

  return (
    <Typography variant="body2" sx={{ mt: 1 }}>
      {message}
    </Typography>
  );
}

/**
 * Mail a pending invite again, to the address it was made for.
 *
 * Answers in its own label rather than an alert, because there can be several
 * of these on the page and an alert would not say which row it belonged to.
 */
function EmailAgainButton({ inviteId }: { inviteId: string }) {
  const [pending, startTransition] = useTransition();
  const [label, setLabel] = useState("Email");

  return (
    <Button
      size="small"
      color="inherit"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await emailInviteAgainAction(inviteId);
          setLabel(
            result.ok && result.status === "sent" ? "Emailed" : "Not sent",
          );
          setTimeout(() => setLabel("Email"), 3000);
        })
      }
    >
      {label}
    </Button>
  );
}

/**
 * Hand a fresh code to the person it is for.
 *
 * `Text it` opens the inviter's own Messages with the link written in, and
 * they choose who it goes to. It is deliberately not a phone field that
 * Lowkey Meal texts from its own number - see `invite-text.ts` for why that would
 * break the carrier registration the shopping-list texts depend on.
 *
 * `Copy link` is for everywhere `sms:` does nothing: a desktop without
 * Messages set up, or an invite going out by WhatsApp or email instead.
 */
function InviteActions({ link, kind }: { link: string; kind: InviteKind }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Refused clipboard access (insecure context, denied permission). The
      // code is on screen above either way, so not worth an error state.
      setCopied(false);
    }
  }

  return (
    <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap", mt: 1.5 }}>
      <Button
        variant="contained"
        size="small"
        href={smsHref(inviteMessage(link, kind))}
      >
        Text it
      </Button>
      <Button variant="outlined" size="small" onClick={copy}>
        {copied ? "Copied" : "Copy link"}
      </Button>
    </Stack>
  );
}

function PendingInvites({ invites }: { invites: InviteView[] }) {
  const [pending, startTransition] = useTransition();

  return (
    <Card>
      <CardContent>
        <Typography variant="h2" sx={{ mb: 0.5 }}>
          Codes waiting to be used
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          Each works once. Withdraw one if it went to the wrong person.
        </Typography>

        <Stack divider={<Divider />}>
          {invites.map((invite) => (
            /*
             * Two lines on a phone, one from `sm` up. A code is sixteen
             * characters of monospace that cannot wrap, and beside a chip and
             * two buttons at 393px it lost the width it needed and ran
             * underneath the chip. Stacked, the code and its email get the
             * whole row and the controls sit beneath them.
             */
            <Stack
              key={invite.id}
              direction={{ xs: "column", sm: "row" }}
              sx={{
                py: 1.25,
                alignItems: { xs: "stretch", sm: "center" },
                gap: { xs: 0.5, sm: 1.5 },
              }}
            >
              <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <Typography sx={{ fontFamily: "monospace" }}>
                  {invite.code}
                </Typography>
                <Typography variant="body2" color="text.secondary" noWrap>
                  {/*
                   * "Only ..." so the address reads as a lock, the pair of
                   * "Anyone with the code" - beside an Email button a bare
                   * address reads as where it was sent, which is the half
                   * that does not matter after the fact.
                   */}
                  {invite.email
                    ? `Only ${invite.email}`
                    : "Anyone with the code"}
                </Typography>
              </Box>
              <Stack
                direction="row"
                sx={{ alignItems: "center", gap: 1.5, flexShrink: 0 }}
              >
                <Chip
                  size="small"
                  label={invite.joinsFamily ? "Family" : "Outside"}
                  color={invite.joinsFamily ? "primary" : "default"}
                  variant={invite.joinsFamily ? "filled" : "outlined"}
                />
                {/*
                 * Text only, no Copy here: a pending row is somebody re-sending
                 * a code whose first text went astray, which is a phone moment,
                 * and two more buttons would push this row onto two lines at
                 * phone width. The full pair is on the code when it is made.
                 */}
                {invite.email ? (
                  <EmailAgainButton inviteId={invite.id} />
                ) : null}
                <Button
                  size="small"
                  color="inherit"
                  href={smsHref(
                    inviteMessage(
                      invite.link,
                      invite.joinsFamily ? "family" : "outside",
                    ),
                  )}
                >
                  Text
                </Button>
                <Button
                  size="small"
                  color="inherit"
                  disabled={pending}
                  onClick={() =>
                    startTransition(async () => {
                      await revokeInviteAction(invite.id);
                    })
                  }
                >
                  Withdraw
                </Button>
              </Stack>
            </Stack>
          ))}
        </Stack>
      </CardContent>
    </Card>
  );
}

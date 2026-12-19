"use client";

import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Checkbox from "@mui/material/Checkbox";
import FormControlLabel from "@mui/material/FormControlLabel";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { useState, type FormEvent } from "react";

import { signIn, signUp } from "@/lib/auth-client";

import { SmsConsentCheckbox, SmsDisclosure } from "./SmsDisclosure";

type Mode = "sign-in" | "sign-up";

/**
 * Signup takes an invite code alongside the usual fields. The server is the
 * real gate (see src/lib/auth.ts); requiring it here only saves a round trip.
 */
export function AuthForm({
  mode,
  initialInviteCode = "",
}: {
  mode: Mode;
  initialInviteCode?: string;
}) {
  const router = useRouter();
  const isSignUp = mode === "sign-up";

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [phone, setPhone] = useState("");
  const [smsConsent, setSmsConsent] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    // better-auth's sign-up body schema accepts arbitrary extra fields at
    // runtime, but the generated client type lists only the built-in ones.
    // The invite code is read by the before-hook in src/lib/auth.ts, and the
    // phone number by the after-hook once the account exists.
    const signUpWithExtras = signUp.email as (input: {
      name: string;
      email: string;
      password: string;
      inviteCode: string;
      phone: string;
      smsConsent: boolean;
      termsAccepted: boolean;
    }) => ReturnType<typeof signUp.email>;

    // A request that never reaches the server (offline, a dropped connection,
    // airplane mode) makes the client throw rather than return `error`. Safari
    // words it "Load failed". Without this the button stayed busy for good and
    // the failure only reached Sentry.
    let result: Awaited<ReturnType<typeof signIn.email>>;
    try {
      result = isSignUp
        ? await signUpWithExtras({
            name,
            email,
            password,
            inviteCode,
            phone,
            smsConsent,
            termsAccepted,
          })
        : await signIn.email({ email, password });
    } catch {
      setError(
        "Could not reach Lowkey Meal. Check your connection and try again.",
      );
      setBusy(false);
      return;
    }

    if (result.error) {
      setError(result.error.message ?? "Something went wrong. Try again.");
      setBusy(false);
      return;
    }

    // Signing in on an AI assistant's behalf (MCP-PLAN.md): the server answers
    // with where to go next - the consent page, or straight back to the
    // assistant - instead of the library.
    const next = result.data as { redirect?: boolean; url?: string } | null;
    if (next?.redirect && next.url) {
      window.location.href = next.url;
      return;
    }

    router.push("/recipes");
    router.refresh();
  }

  return (
    <Box sx={{ maxWidth: 420, mx: "auto", mt: 6 }}>
      <Card>
        <CardContent>
          <Stack component="form" onSubmit={handleSubmit} spacing={2.5}>
            <Box>
              <Typography variant="h2">
                {isSignUp ? "Create your account" : "Welcome back"}
              </Typography>
              <Typography
                variant="body2"
                color="text.secondary"
                sx={{ mt: 0.5 }}
              >
                {/*
                 * Somebody who arrived from an invite link is holding a code
                 * already, and telling them they need one is the wrong first
                 * line - while nothing said what Lowkey Meal even is, which is the
                 * one question a stranger has that copy alone can answer.
                 */}
                {isSignUp
                  ? initialInviteCode
                    ? "A shared recipe box, weekly meal planner and shopping list. Your invite code is filled in."
                    : "Lowkey Meal is invite-only. You will need a code from someone already using it."
                  : "Sign in to see the family recipe box."}
              </Typography>
            </Box>

            {error ? <Alert severity="error">{error}</Alert> : null}

            {isSignUp ? (
              <>
                <TextField
                  label="Invite code"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  required
                  slotProps={{
                    htmlInput: { style: { letterSpacing: "0.15em" } },
                  }}
                />
                <TextField
                  label="Name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  autoComplete="name"
                />
                <TextField
                  label="Phone (optional)"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  autoComplete="tel"
                  helperText="Only used to text you the week's shopping list. You can add it later."
                />
                {/*
                 * Shown only once there is a number to agree about. An opt-in
                 * beside an empty field is a question nobody has been asked
                 * yet, and it makes the form longer for the people who are
                 * going to skip the number anyway.
                 */}
                {phone.trim() ? (
                  <Box>
                    <SmsConsentCheckbox
                      checked={smsConsent}
                      onChange={setSmsConsent}
                      disabled={busy}
                    />
                    <Box sx={{ mt: 1 }}>
                      <SmsDisclosure />
                    </Box>
                  </Box>
                ) : null}
              </>
            ) : null}

            <TextField
              label="Email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />

            <TextField
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete={isSignUp ? "new-password" : "current-password"}
              helperText={isSignUp ? "At least 10 characters." : undefined}
            />

            {isSignUp ? (
              <TermsCheckbox
                checked={termsAccepted}
                onChange={setTermsAccepted}
                disabled={busy}
              />
            ) : null}

            <Button
              type="submit"
              variant="contained"
              size="large"
              disabled={busy || (isSignUp && !termsAccepted)}
            >
              {busy ? "Working…" : isSignUp ? "Create account" : "Sign in"}
            </Button>

            <Typography variant="body2" color="text.secondary" align="center">
              {isSignUp ? (
                <>
                  Already have an account? <Link href="/sign-in">Sign in</Link>
                </>
              ) : (
                <>
                  Have an invite code?{" "}
                  <Link href="/sign-up">Create an account</Link>
                </>
              )}
            </Typography>

            {/*
             * Only on the way in. Offering a password reset to somebody part
             * way through choosing a password is an invitation to abandon a
             * form they were two fields from finishing.
             *
             * Always shown rather than gated on a provider existing: finding
             * out is one click, and the page it leads to says so plainly. The
             * alternative is a sign-in page that silently offers no way back
             * in, which is worse for exactly the person who needs it.
             */}
            {isSignUp ? null : (
              <Typography variant="body2" color="text.secondary" align="center">
                <Link href="/forgot-password">Forgotten your password?</Link>
              </Typography>
            )}
          </Stack>
        </CardContent>
      </Card>
    </Box>
  );
}

/**
 * Agreeing to the terms and privacy policy, required to make an account
 * (guideline 1.2; the sign-up route refuses without it, `auth.ts`). The links
 * open a new tab - in the iPhone app, Safari - so the form keeps what was
 * typed.
 */
function TermsCheckbox({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled: boolean;
}) {
  return (
    <FormControlLabel
      control={
        <Checkbox
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          disabled={disabled}
          sx={{ alignSelf: "flex-start", pt: 0.25 }}
        />
      }
      label={
        <Typography variant="body2" color="text.secondary">
          I agree to the{" "}
          <Link href="/terms" target="_blank" rel="noopener">
            Terms of Service
          </Link>{" "}
          and{" "}
          <Link href="/privacy" target="_blank" rel="noopener">
            Privacy Policy
          </Link>
          , including that abusive or offensive content isn&apos;t allowed.
        </Typography>
      }
    />
  );
}

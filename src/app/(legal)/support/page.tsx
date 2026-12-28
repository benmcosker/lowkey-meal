import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";
import type { Metadata } from "next";

import { APP_NAME, CONTACT_EMAIL } from "@/lib/legal";

export const metadata: Metadata = {
  title: `Support — ${APP_NAME}`,
  description: `How to get help with ${APP_NAME}.`,
};

/**
 * Where to go when something is wrong.
 *
 * The App Store asks for a support URL that opens without signing in and says
 * how to reach a person, and the sign-in page does neither. Deliberately one
 * email address and no form: a form means storing messages and handling spam,
 * and the privacy policy would have to say so.
 *
 * Plain MUI Links with an href, never `component={Link}`: this is a server
 * component.
 */
export default function SupportPage() {
  return (
    <>
      <Typography variant="h1" sx={{ mb: 1 }}>
        Support
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Something not working, or a question about {APP_NAME}? Write to us.
      </Typography>

      <Typography variant="h2" sx={{ mb: 1 }}>
        Email
      </Typography>
      <Typography sx={{ mb: 1 }}>
        <Link href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</Link>
      </Typography>
      <Typography sx={{ mb: 3 }}>
        It helps to say what you were doing, what you expected, what happened
        instead, and whether it was on an iPhone, an iPad or in a browser.
      </Typography>

      <Typography variant="h2" sx={{ mb: 1 }}>
        Your account and your data
      </Typography>
      <Typography sx={{ mb: 3 }}>
        You can delete your account yourself at any time from the Household
        page, under Delete my account. The{" "}
        <Link href="/privacy">privacy policy</Link> explains what is kept and
        for how long, and the <Link href="/terms">terms of service</Link> cover
        the rest.
      </Typography>
    </>
  );
}

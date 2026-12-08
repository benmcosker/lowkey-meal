# Deploying Trivet

Target: Vercel for hosting, Neon for Postgres, Vercel Blob for uploaded PDFs and
photos. Everything below needs accounts you control; nothing here can be done
on your behalf.

Budget about half an hour, most of it waiting for DNS and a first build.

## 1. Database (Neon)

Create a project at [neon.tech](https://neon.tech). From the connection details
panel, copy **both** connection strings:

| Neon calls it     | Goes in               | Used by         |
| ----------------- | --------------------- | --------------- |
| Pooled connection | `DATABASE_URL`        | the running app |
| Direct connection | `DIRECT_DATABASE_URL` | migrations only |

Both are needed, and they are not interchangeable. Neon's pooled endpoint runs
PgBouncer in transaction mode, which does not support the session-level locks
Prisma Migrate takes out — migrations against it hang or fail with errors that
do not mention pooling. The app wants the pooled URL, because serverless
functions open far more connections than Postgres will accept directly.

## 2. Blob storage (Vercel)

In the Vercel dashboard: **Storage → Create → Blob**, then connect it to the
project. Connecting the store seeds `BLOB_READ_WRITE_TOKEN` on the project for
you, so there is nothing to copy on the first setup.

**It is an ordinary stored variable from that moment on, and this is the part
that catches people.** Rotating the token in the Blob store does not update the
project's copy — the store issues a new one and the project keeps serving the
old, which fails as `403` on the next upload and nowhere else. A rotation is
three steps, all of them by hand:

1. Rotate in **Storage → your Blob store → Tokens**.
2. Paste the new value over the project's `BLOB_READ_WRITE_TOKEN` in
   **Settings → Environment Variables**.
3. **Redeploy.** Environment variables are read into the build, so a running
   deployment goes on using the value it was built with however many times you
   save the new one.

Record the date in `lifecycle.json` when you do; the weekly health check reads
it, and no API can tell it when a token was last rotated.

Skipping this step is worse than it looks. Uploads fall back to
`./public/uploads`, which on serverless hosting is a fresh empty directory on
every deploy: every photo silently disappears the next time you push.

## 3. Project (Vercel)

Import the GitHub repo. The defaults are correct — the build command does not
need changing, because `package.json` defines a `vercel-build` script that
Vercel prefers automatically:

```
node scripts/migrate-on-deploy.mjs && next build
```

That runs pending migrations against `DIRECT_DATABASE_URL` before building, so
a deploy that changes the schema applies it rather than booting against the old
one — but **only for production deployments**.

### Why previews do not migrate

Preview deployments share the production database unless you have given them
one of their own. That is a worse arrangement than it sounds. A preview builds
from a branch, so it applies whatever a migration looks like _at that moment_,
and Prisma records a migration by name: if the migration is then rewritten
before it merges, the corrected version never runs. Production is left carrying
a schema that no commit in the repository describes.

This is not hypothetical. It happened here — a preview applied the households
migration twenty-two minutes before its pull request merged, the migration
having been rewritten in between. The column it added was missing in
production, the household page still rendered because listing invites does not
select that column, and creating one failed with a bare Next.js error digest.

So previews skip migrations, and the build says so in its log rather than
leaving you to infer it.

### Giving previews their own database

The better arrangement, and the one that lets previews test their own
migrations. In the Neon integration on Vercel, enable a database branch per
preview deployment; Neon branches copy schema and data, and are disposable.

Once previews have their own database, let them migrate it: set

```
PREVIEW_DATABASE_IS_DISPOSABLE=true
```

on the **Preview** environment only. It is a variable rather than a code change
because it is a fact about how the databases are wired, and it belongs in the
same place as the connection strings — set by whoever knows which database a
preview is actually pointed at.

## 3b. The production domain

`lowkeymeal.com`. It is registered at Wix, with its nameservers pointed at
Vercel, so the DNS is configured in Vercel. The app was `trivetbox.com` until
December 2026; that domain still points at the project, and `next.config.ts`
redirects it to the new one (see below), so nothing saved under the old name
ends in a 404.

**The bare apex is the production domain; `www` redirects into it.** Vercel sets
this up the other way round by default, and it was deliberately flipped. Do not
flip it back without also changing `BETTER_AUTH_URL` in the same breath: if the
canonical host and that variable disagree, signing in appears to work and then
immediately does not, because the visitor is redirected to one host while the
callback and the session cookie belong to the other. `www` is kept as a redirect
rather than deleted so that typing it still arrives somewhere.

**Do not leave a second live hostname serving the app, and redirect it rather
than deleting it.** Renaming the Vercel project did not re-alias
`mcmullen-meal-magic.vercel.app`, so for a while the app answered on it
directly - a second copy, under the old brand, which sign-in then refuses:
Better Auth trusts only the origin `BETTER_AUTH_URL` names, so a request from
any other host comes back `Invalid origin`. That is correct behaviour and a good
reason to have exactly one way in.

The fix is a 308 to the canonical host, not removal. A rename almost always
happens to an app somebody is already using, and the people using it have the
old address saved - on a phone home screen, in a bookmark bar, in a text message
somebody sent months ago. Deleting the hostname turns all of that into a bare
404 with no clue where the app went, and the person who has to explain it is
you. A redirect lands them in the right place and quietly updates what they have
saved. Deleting is only the right call when nothing points at the old name.

Do not reach for `trustedOrigins` here. Accepting requests from the old host
would stop the error while keeping the retired brand serving the app, which is
preserving the problem rather than fixing it. `trustedOrigins` is for hostnames
the app genuinely intends to answer on.

**The old domain.** `trivetbox.com` redirects (307) to `lowkeymeal.com` for
browsers, with three exceptions: `/api/` and `/.well-known/`, so password-reset
links already in inboxes and the Apple site association file keep working, and
the iPhone app itself (its user agent carries `TrivetApp`), because a build from
before the move has the old domain as its home. `SITE_ORIGINS` in `site.ts`
keeps both domains trusted for sign-in for the same reason. When no build with
the old home is left, drop the app exception, make the redirect permanent, and
drop the old origins.

Changing the domain means changing `BETTER_AUTH_URL` to match and redeploying -
Vercel snapshots environment variables at build time, so editing the value alone
changes nothing about the running deployment.

It is also the address AI assistants know Trivet by: the MCP endpoint is
`BETTER_AUTH_URL` plus `/api/mcp`, and every assistant's token is issued by,
and bound to, that origin. A domain change disconnects every assistant; each
person reconnects it once with the new address.

## 4. Environment variables

Set these in **Settings → Environment Variables**, for Production and Preview:

| Variable                | Required | Value                                                                                                                                                              |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`          | yes      | Neon **pooled** string                                                                                                                                             |
| `DIRECT_DATABASE_URL`   | yes      | Neon **direct** string                                                                                                                                             |
| `BETTER_AUTH_SECRET`    | yes      | `openssl rand -base64 32` — a fresh one, not the dev value                                                                                                         |
| `BETTER_AUTH_URL`       | yes†     | The production origin, scheme and no trailing slash: `https://lowkeymeal.com`                                                                                      |
| `ANTHROPIC_API_KEY`     | no       | Enables PDF extraction                                                                                                                                             |
| `INSTACART_API_KEY`     | no       | **Not obtainable.** Instacart has closed new developer applications with no waitlist. Leave unset; the provider is hidden until a key exists.                      |
| `INSTACART_API_BASE`    | no       | Only meaningful once a key exists: `https://connect.dev.instacart.tools` for development, `https://connect.instacart.com` for production                           |
| `RESEND_API_KEY`        | no       | Enables password resets. Needs Sending access only. Without it `/forgot-password` says so rather than sending nothing                                              |
| `EMAIL_FROM`            | no       | The sender address — `info@lowkeymeal.com`. Its domain must be verified under Resend → Domains; an unverified sender is accepted by the API and then not delivered |
| `BLOB_READ_WRITE_TOKEN` | —        | Seeded by Vercel when the Blob store is connected, then stored like any other — a rotation is pasted in by hand and needs a redeploy (§2)                          |

Mail goes through Resend rather than Twilio, and that is the one place this
deployment keeps a second vendor. Twilio sells email — it owns SendGrid, and it
sits in the same console — which would have meant one account, one bill and one
credential to rotate. It is a thirty-day trial and then a monthly plan, against
a dozen password resets a year. A free tier elsewhere was the cheaper trade.

Verifying the sender domain means adding the records Resend gives you. They go
in **Vercel**, under the domain's DNS records: trivetbox.com was bought through
Vercel, so there is no registrar to visit.

Two things to watch there. Vercel's `Name` field takes the subdomain part only,
not the whole hostname — a host of `resend._domainkey.trivetbox.com` is entered
as `resend._domainkey`, and pasting the whole thing yields
`...trivetbox.com.trivetbox.com`, which never resolves and reports nothing
useful. And until the records resolve, Resend accepts mail from
`info@trivetbox.com` and quietly fails to deliver it — the same shape of silent
failure as unregistered A2P traffic: nothing bounces, nothing errors, nothing
arrives.

That is sending. **Receiving** goes through ImprovMX's free plan (set up 19
November 2026): it holds no mailboxes, it forwards to the owner's personal
inbox. Its records sit on the domain itself in Vercel's DNS, added by
ImprovMX's Vercel preset:

| Name     | Type | Value                                  |
| -------- | ---- | -------------------------------------- |
| (blank)  | MX   | `mx1.improvmx.com`, priority 10        |
| (blank)  | MX   | `mx2.improvmx.com`, priority 20        |
| (blank)  | TXT  | `v=spf1 include:spf.improvmx.com ~all` |
| `_dmarc` | TXT  | `v=DMARC1; p=none;`                    |

They do not touch Resend's, which live on `send` and `resend._domainkey`. A
domain may carry only one SPF record per name, so a second sender on the bare
domain means merging its `include:` into that one TXT, not adding another.
`p=none` asks receiving servers to report, never to reject.

Two forwarders, one per domain. On `lowkeymeal.com` Forward Email has a
catch-all, so `copyright@` (the DMCA agent's address, below), `support@`
(`CONTACT_EMAIL`: the address on every policy page and in the text-message
HELP wording, so it must keep forwarding) and `info@` (the sender of the
app's own emails, `EMAIL_FROM`, so a reply to a password reset reaches
someone) all arrive. The old `trivetbox.com` aliases stay in the ImprovMX
dashboard until that domain is retired, because mail already in the wild still
uses them. On ImprovMX there is no catch-all, so any other address bounces. Gmail filed the
first forwarded test as junk, so the receiving inbox has filters marking mail
to `copyright@` and `support@` as never spam: a takedown notice
nobody sees is the one email this setup exists for. Testing the forward from
the same Gmail it forwards to does not work (Gmail drops its own message
coming back); test from any other account.

**`lowkeymeal.com` receives through Forward Email**, not ImprovMX: ImprovMX's
free tier covers one domain and `trivetbox.com` holds it, and $9 a month was not
worth it for a hobby app. Forward Email's free plan allows any number of domains
and forwards without storing anything. Set up 7 December 2026. Three things
differ from the ImprovMX setup above:

- **DNS is at Wix, not Vercel.** The domain is registered at Wix; its
  nameservers were pointed at Vercel and then reset, because Vercel's DNS would
  not accept any record for the zone. Wix's own records page holds all of them.
  `trivetbox.com` stays on Vercel DNS.
- **The apex MX records cannot go in Wix's "Other MX records" box**, which only
  takes subdomains. They go through **Your mailbox → connect a business email →
  Other**. That form hardcodes the priorities at 10 and 20, and Forward Email's
  verification accepts them.
- **The forwarding rule is a TXT record**, and the free plan keeps it in DNS.
  That makes the destination address public to anyone who looks the domain up,
  so use Forward Email's **Encrypt** button and publish the encrypted value.

| Name    | Type | Value                                          |
| ------- | ---- | ---------------------------------------------- |
| (blank) | MX   | `mx1.forwardemail.net`, priority 10            |
| (blank) | MX   | `mx2.forwardemail.net`, priority 20            |
| (blank) | TXT  | `forward-email=` and the encrypted destination |

That one TXT is a catch-all: `support@`, `info@`, `copyright@` and anything else
at `lowkeymeal.com` reach the owner's inbox. Per-alias rules are possible on the
free plan (options A to G in Forward Email's FAQ) but not needed. Resend's
records for this domain are a DKIM TXT on `resend._domainkey`, two CNAMEs on
`rsend` and `send`, and a `_dmarc` TXT. Its current format uses CNAMEs where the
older one used an SPF TXT and an MX. The first forwarded test landed in spam,
as with ImprovMX, so the receiving inbox has a filter marking mail to
`lowkeymeal.com` as never spam.

### The DMCA agent

Lowkey Meal's designated agent for copyright notices is registered with the
US Copyright Office's DMCA Designated Agent Directory (filed 19 November 2026,
$6; amended 8 December 2026, $6 again, to add the lowkeymeal.com names and
email): service provider Benjamin James McOsker, agent email
`copyright@lowkeymeal.com`, eight alternate names. The directory entry is the
list of record for those names. The published details are
in `src/lib/copyright-agent.ts`, which the terms page reads; the law asks that
the two match, so amend the filing first ($6) and that file the same week.
**The designation lapses unless renewed every three years: renew by 19
November 2029.** If Trivet becomes a company, the service provider changes to
the company's name, which is a new designation.

`BETTER_AUTH_URL` earns its dagger twice over now: reset links are built from
it, so a wrong value produces links pointing at an origin nobody is serving,
and the only symptom is people reporting that the link is broken.

The app refuses to start if a required variable is missing, and names all of
them at once rather than failing on the first. Optional ones are logged at boot
with what each costs.

**† `BETTER_AUTH_URL` is the exception, and it is worth knowing why.** It is
required for sign-in to work, but it is _not_ in `REQUIRED` in `src/lib/env.ts`

- only `DATABASE_URL` and `BETTER_AUTH_SECRET` are. So if it is missing, stale
  or wrong, the app boots cleanly, every page renders, and **sign-in fails with
  no startup error and nothing in the logs**. Better Auth uses it to build
  callback URLs and to scope the session cookie, so the symptoms are a redirect
  to the wrong origin, or a cookie that will not stick. If authentication ever
  breaks after a domain change, check this first: it is the cause almost every
  time.

**Previews cannot authenticate**, because they get a different origin per
branch and this is set to the production one. That is accepted rather than
worked around - previews are switched off for this project (Ignored Build Step),
so nothing is waiting on it.

## 5. Check the deploy

```bash
curl https://lowkeymeal.com/api/health
```

Healthy:

```json
{
  "status": "ok",
  "database": { "reachable": true, "migrated": true, "users": 0 }
}
```

It runs a real query rather than returning a bare 200, because the failures
worth catching all look like a healthy app until something touches the
database. The three states it distinguishes:

| Response                                                | Meaning                             | Fix                                                                                                                                                                           |
| ------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reachable: false`                                      | Wrong or unreachable `DATABASE_URL` | Check the pooled string and Neon's IP rules                                                                                                                                   |
| `reachable: true, migrated: false`                      | Connected, schema never created     | The `vercel-build` script did not run — check the build log                                                                                                                   |
| `disabledFeatures` contains `Texting the shopping list` | No SMS provider configured          | Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM_NUMBER`. US numbers also need A2P 10DLC registration, or carriers drop the messages without reporting anything |
| `status: "read-only"`                                   | Reads work, every write is refused  | `reason` says which: a read replica means `DATABASE_URL` points at the wrong endpoint; read-only mode is usually the provider, over a limit or mid-maintenance                |
| `status: ok`                                            | Working                             | —                                                                                                                                                                             |

`disabledFeatures` lists any optional integration that is off, so you can tell
a deliberate omission from a typo in a key name.

## 6. Create the first account

Signup is invite-only and there is no bootstrap screen, so the first account is
made by hand. Against the **direct** connection:

```sql
INSERT INTO "user"(id, name, email, "emailVerified", "createdAt", "updatedAt")
VALUES ('bootstrap', 'Your Name', 'you@example.com', true, now(), now());

INSERT INTO invite(id, code, "expiresAt", "createdAt", "createdById")
VALUES ('bootstrap-invite', 'PICKSOMETHINGRANDOM',
        now() + interval '7 days', now(), 'bootstrap');
```

Then open `https://lowkeymeal.com/sign-up?code=PICKSOMETHINGRANDOM`.

That row is a placeholder, not a login — it has no password and cannot sign in.
Delete it once your real account exists:

```sql
DELETE FROM "user" WHERE id = 'bootstrap';
```

The invite survives on its own; deleting the placeholder does not revoke the
account it created.

Everyone after the first is invited from inside the app.

## Rolling back

Vercel's instant rollback reverts the code but **not** the database. A deploy
that ran a destructive migration is not undone by rolling back the deploy — the
old code then runs against the new schema, which usually fails in a less
obvious way than the deploy did. Migrations in this repo are written to be
additive for that reason; keep them that way, or take a Neon branch before
deploying anything that drops a column.

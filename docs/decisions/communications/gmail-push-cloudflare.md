# Communications — Gmail push on Cloudflare

### New mail pulls the check-in forward through a push, with no copy written

Decided by the owner, 2026-11-28 (relayed by Grok Bot, 8:37 PM ET): a Gmail
push lands on Cloudflare and pulls the flagged person's Tex check-in forward
within about two minutes, Tex reads the new mail live, and no day notes are
written. It replaces the one thing the `mail.in-notes` copy was kept for: a
Gmail pass that wrote a day called `lookSoonForMail`
("New mail brings a look
forward"). The check-in already lists new mail read live from Gmail since its
last look (`newMailSince`, since 2026-10-21), so a look pulled forward by a push sees the
mail without any note, and Tex's code changes not at all.

**Current rollout (SUPA-93).** A verified Cloudflare push marks one
eligible mailbox. Only a fresh mark schedules a check of that connection
30 seconds later. The check confirms the mark still matches, the owner
remains a member with the owner role, the flag is still on, and the mailbox
is due. Both that check and the recovery sweep claim a pass in the same
transaction that queues it. The Gmail-only pass rechecks consent before
opening any credential.

The recovery sweep runs every five minutes, the shortest ordinary polling
interval. It covers missed pushes, work still running at the 30-second check,
and installations without push. This replaces 1,440 scheduled checks of the
flagged population each day with 288, plus individual mailbox checks on
fresh pushes. Missed pushes may therefore wait longer for recovery.

Removing the day notes and the recovery timer still requires a test email
showing a push bringing a check-in forward within about two minutes (the
owner's condition after the 2026-11-07 miss).

**The path.**

1. Gmail `users.watch` on the mailbox's `INBOX` publishes to a Cloud Pub/Sub
   topic; an authenticated push subscription posts to the gateway at
   `POST /google/push/gmail` (`apps/mcp/src/gmailPush/receive.js`).
2. The gateway checks Google's signed OIDC token itself: RS256 against
   Google's published keys, issuer Google, audience exactly
   `<PUBLIC_ORIGIN>/google/push/gmail`, `email` exactly the configured push
   service account and verified. Anything else is a 401 and no work. Any
   Google account can get Google to sign a token; only ours names our service
   account.
3. A per-mailbox Durable Object (`GmailPushMailbox`, named by the mailbox key:
   hex SHA-256 of the lowercased address) drops repeats within two minutes, so a burst of mail is one call.
   A mailbox the daily renewal never registered has no connection id there,
   and its push is dropped without reaching the control plane.
4. One call to the control plane, `POST /gateway/gmail-push/landed`
   (gateway secret), which asks the `mail.in-notes` flag for the mailbox's
   owner and tells Tex's check-in schedule that mail landed (since
   2026-12-01, `tellTexOfMail`; [tex-service](../texting-assistant/tex-service.md)),
   which keeps the rules: two minutes to settle, at most one look an hour
   started by mail, 08:00 by night, none once today's three check-in texts
   are used. It brings
   forward the mailbox's group-chat mail looks and `wake: mail` routines
   (`wakeMailRoutines`, `lib/routines/wake.ts`: a minute out, never within
   five minutes of the last look), as the old Convex receiver did.
5. A daily cron trigger on the gateway (`renew.js`) lists the flagged Gmail
   mailboxes (`/gateway/gmail-push/mailboxes`, which answers connection ids
   and mailbox keys, never an address) and renews any watch with
   under two days left (watches last seven) through
   `/gateway/gmail-push/renew`.

**The Google token never leaves Convex.** The renewal's schedule and its
choice of mailbox live on Cloudflare, but the control plane mints the token
and makes the one `users.watch` call itself, as it does for every live Gmail
read (`gatewayRoutes/personMail.ts`). Handing the gateway a Google access
token would have been a first and would widen what the gateway secret can
get, for no saving: both cost one call per mailbox per renewal.

**Inert until configured.** Two non-secret vars on the gateway turn it
on, passed by production's deploy (`deploy-mcp.yml`) from GitHub variables of
the same names rather than written in `wrangler.toml`, because they name our
Google Cloud project and this repository is public (2026-11-30): `GMAIL_PUSH_TOPIC` (`projects/<project>/topics/<topic>`) and
`GMAIL_PUSH_SERVICE_ACCOUNT` (the push subscription's service account). While
either is unset, the receiver refuses everything and the cron does nothing.
The topic must live in the Google Cloud project of the OAuth client the
`agent` role mints from, with publish granted to
`gmail-api-push@system.gserviceaccount.com`. Production sets them
(2026-11-28): topic and push service account in the production Google Cloud
project; staging
and preview leave them unset. No new OAuth scope: `users.watch` runs on the
`gmail.readonly` grant every live Gmail read already uses.

**No address leaves Convex.** The mailbox list carries a connection id and a
mailbox key (hash) per mailbox; the cron logs one line of counts per run. The
only address the gateway ever sees is the one inside a Google push, which it
hashes to find the mailbox and passes to `/landed` to be compared, never logged.

**One watch per mailbox, and the gateway holds it.** A mailbox has one Gmail
watch per OAuth client, so two registrars would take it from each other.
`docs/decisions/communications/google-push.md` describes the Convex receiver
(`/google/push/pubsub`), which registered Gmail, Chat and Calendar watches
from inside each sync pass. Since 2026-11-29 (the owner's go-ahead relayed by
Grok Bot) a Gmail pass no longer registers a Gmail watch
(`lib/googlePush/ensure.ts`); the gateway's daily renewal moves each flagged
mailbox's watch to `gmail-mail-landed` with the same OAuth client and the same
`gmail.readonly` grant, and the old receiver goes quiet for Gmail. Chat and
Calendar stay on the old topic; the old subscriptions and the Convex
`GOOGLE_PUSH_*` settings are unchanged, and the old receiver is kept until the
second pull request. Staging sets no `GMAIL_PUSH_*` vars, so it runs no
renewal. A mailbox nobody flagged keeps its old watch until it lapses (at
most seven days) and is then left to the timer, as push is latency and
polling is the guarantee. Rolling back is one revert restoring the Gmail
branch of `ensureGooglePush`, which re-takes the watch on the next pass.

**Cost.** One control-plane call per mail burst per flagged mailbox, one list
call a day, and one renewal call per mailbox about every five days.

Tests: `apps/mcp/test/gmailPush.test.mjs` (the token checks, repeats, the
cron's no-op and its call shape) and `apps/convex/__tests__/gmailPush.test.ts`
(the flag gate, `lookSoonForMail`'s rules, the routes' secret).

/**
 * The two pins the graph itself consults: the barrier set, where taint stops,
 * and the HTTP routes allowed to reach a credential. Moved out of
 * `fixtures.helpers.ts` unchanged, beside the analyzer that reads them, so that
 * `graph.helpers.ts` does not import the fixture module that re-exports it.
 */

/**
 * THE CREDENTIAL BARRIER SET.
 *
 * Every function here is decrypt-capable **and** may be called by a public
 * function. Taint stops at a barrier: its callers do not inherit it.
 *
 * That is a real relaxation of the property this file used to enforce — that
 * no public function could reach a credential *at all* — and it was added
 * deliberately, because the alternative is that a person can never read or
 * write their own bucket from the console. A read path has to obtain a
 * credential somewhere, and no static rule can prove that a function which
 * holds one does not leak it: a `returns: v.string()` handler could return
 * `credential.secretAccessKey` and satisfy any validator-based check.
 *
 * So the barrier is not a *proof*, it is a **pin**. What it buys:
 *
 *  - The set is enumerated here, by name. Adding a second one is a diff to
 *    this file that a reviewer sees, exactly like adding to the
 *    decrypt-capable list below.
 *  - Everything else is unchanged. A public function that calls
 *    `getBindingForGateway` directly — the reviewer's original attack — still
 *    fails, because that function is not a barrier. So does one that calls
 *    `verifyStorageBinding`, or any *new* internal function that opens a
 *    credential without being listed here.
 *  - The barrier's own return validator is checked for credential fields (see
 *    the test below), and `__tests__/fileContent.test.ts` asserts
 *    behaviourally that no credential and no note content reaches a caller,
 *    an audit row, or an error.
 *
 * A barrier earns its place by being small enough to read in one sitting and
 * by doing exactly one thing with the credential. `runFileOperation` builds one
 * `S3Store` and hands it to `lib/fileOps.ts`, which has no access to the
 * credential at all. **Do not add one without that property.**
 */
/**
 * The second member. Read the paragraph above before adding a third.
 *
 * `functions.encryptionKeys.exportWorkspaceDataKeys` decrypts every generation
 * of a workspace's data key and returns the plaintext material — the console's
 * `exportEncryptionKeys` is `docs/decisions/encryption.md`'s "Revocation and
 * export" (the gateway's `export_encryption_keys` was removed on 2026-10-08): the customer must
 * be able to get the key itself, not only decrypt with it through us, or the
 * first non-negotiable is false the moment they leave — by revoking our
 * credential on their own bucket, or by exporting off managed storage. That is
 * a *deliberate* disclosure this codebase has never needed before — every
 * other barrier and every other decrypt-capable function returns something
 * *derived* from a credential (file content, a signed request); this is the
 * first that hands back the credential itself, on purpose, to its owner.
 *
 * What makes it small enough to be a barrier and not a hole: it performs no
 * authorization of its own. `authorizeEncryptionExport` — a *different*,
 * non-barrier internal mutation — checks the owner role, spends the rate
 * limit, and writes the audit row, all three in one transaction, before the
 * console's public `exportEncryptionKeys` action ever calls this one. A
 * barrier that also decided who may call it would be two things to get right
 * instead of one; this one does exactly the thing `runFileOperation` does —
 * open a credential and hand back the single value its caller asked for.
 */
export const CREDENTIAL_BARRIERS = new Set([
  "functions.files.runFileOperation",
  "functions.encryptionKeys.exportWorkspaceDataKeys",
  /*
   * The vault's barrier (`functions/vault.ts`, decided by the owner
   * 2026-10-10). It opens a bucket credential and the data key to seal or
   * open one login's name, sites and people, and returns only those, except
   * `reveal`, which returns the values to the person on a live view link, and
   * `edit`, which changes them in place and returns only what changed by
   * name. Its callers are the signed-in actions, which check the person
   * against the link or the membership first.
   */
  "functions.vault.runVaultOperation",
  /*
   * The live calendar read behind "Join and take notes"
   * (`functions/meetingCalendar.ts`, built on the owner's 2026-10-28 go for
   * joining scheduled meetings from the app, with calendars read live and
   * never copied since 2026-10-21). It mints a Google access token for each of
   * the person's own calendar connections, reads the day, and returns meetings
   * and addresses only. Its caller, `upcomingMeetings`, takes the user from
   * the session; the claim inside refuses anyone but the owner of the personal
   * workspace the calendars belong to. It reaches no storage credential: it is
   * here because the Google refresh token is sealed with the same decrypt.
   */
  "functions.meetingCalendar.readMeetingCalendars",
  /*
   * A bot's webhook (`functions/botHooks.ts`, decided by the owner
   * 2026-11-25: Grok bots hold areas and hear about their mail). It opens one
   * bot's sealed address, header and signing key, makes one signed POST that
   * says mail arrived and where (never the message), retries once, and
   * returns only `{ok, status}`. Its callers, `testBotHook` and `pingBot`,
   * take the user from the session and clear them with `authorizeBotCall`
   * (membership, role for a test, an hourly allowance) first.
   */
  "functions.botHooks.callBotHook",
]);

/**
 * THE HTTP ROUTES THAT MAY REACH A CREDENTIAL.
 *
 * There are two, and there is a reason it cannot be zero: the whole product is
 * a worker in another datacentre signing S3 requests with the customer's own
 * key, and the only way it gets that key is over HTTPS from here.
 * `/gateway/binding`'s *purpose* is to return a decrypted secret, and so is
 * `/gateway/ingest/binding`'s.
 *
 * ── The second entry, and what it costs ─────────────────────────────────────
 *
 * `/gateway/ingest/binding` was added with the Email Worker, and it is exactly
 * what the paragraph below warns about: a second internet-facing path to other
 * people's bucket keys. It is here rather than folded into the first because it
 * cannot present the same proofs. `/gateway/binding` requires an end user's
 * access token and derives the workspace from that grant; an inbound email has
 * no user token, because nobody is present and nothing was authorized just now.
 *
 * What it keeps, and what is checked below: the caller still cannot name a
 * context. It presents a ticket the control plane minted, bound at mint time to
 * whatever `resolvePersonalContextForIngestion` answered for a name a *sender*
 * typed. What it gives up is "a real person authorized this just now", and the
 * bound is that a stolen `EMAIL_WORKER_SECRET` reaches one ingestion-enabled
 * personal context's credential per single-use, five-minute ticket, rate-limited
 * per name, and no shared context ever.
 *
 * Any additional entry would need the same argument made again, in this comment.
 *
 * So this is not a barrier and must not be read as one. A barrier stops taint
 * propagating — everything that calls through it comes out clean, which is why
 * `CREDENTIAL_BARRIERS` has one member and a long warning attached. This is a
 * **pin**: the route is still decrypt-capable, it still appears in the
 * enumerated `decryptCapable` set below, and every *other* http route in the
 * codebase still fails if it can reach a credential. Adding an entry here is a
 * diff a reviewer sees, and it means another internet-facing path
 * to other people's bucket keys.
 *
 * What keeps the exemption honest, all enforced below:
 *
 *  - the route must actually be an `httpAction` and must actually be
 *    decrypt-capable, or the pin is stale;
 *  - **every** route in `http.ts` — this one included — must be built by the
 *    `gatewayRoute` factory, and that factory must require the gateway secret,
 *    so no route can be added that skips proof #1;
 *  - `expectedWorkspaceId` must never be used as a lookup key anywhere, which
 *    is what keeps proof #2 meaningful: the workspace comes from the grant the
 *    user's token resolved to, and the caller cannot name the workspace it
 *    gets.
 *
 * None of that proves the route does not leak. Nothing static can. It bounds
 * the blast radius to one reviewed, two-factor-authenticated path, and
 * `__tests__/controlPlane.test.ts` carries the behavioural half.
 */
export const CREDENTIAL_HTTP_ROUTES = new Set([
  "http.gatewayBinding",
  "http.gatewayJobsOpen",
  "http.gatewayIngestBinding",
  // The mover's door (`/gateway/mover/open`, owner 2026-10-14: no file passes
  // through Convex on a whole-bucket move). The argument made again: the
  // gateway secret, plus a ticket this deployment minted for one page of one
  // workspace's running move, hashed at rest, five minutes long and deleted
  // when spent. The request carries the ticket and nothing else; workspace,
  // page and rules come off the ticket and the migration row, and a ticket
  // for a page the move has passed opens nothing. A stolen gateway secret
  // alone opens nothing; with a live ticket, one page of one move already
  // under way.
  "http.gatewayMoverOpen",
  // The splice scan's door (`/gateway/scan/open`, Reviewer's review,
  // 2026-12-02): the gateway secret, plus a single-use ticket from its own
  // `scanTickets` table, hashed at rest, five minutes long and deleted when
  // spent, minted only by the staff-run, audited, one-time scan. The workspace
  // comes off the ticket; the answer is that workspace's binding, managed key
  // and sealed cursor for the gateway's read-only, counts-only door. A mover
  // ticket opens nothing here.
  "http.gatewayScanOpen",
  // The person's own Gmail (`/gateway/email/send`, owner 2026-10-17:
  // email goes out from the person's own mailbox, never from ours). The
  // argument made again: the gateway secret, plus the person's live access
  // token on a grant that may write, the same two proofs as
  // `/gateway/binding`. The sender is resolved from that grant's person, never
  // from the request: only their own personal workspace's Google connections,
  // and only one whose consent granted `gmail.send`; a `from` naming anybody
  // else's address matches nothing. The token is minted inside the route,
  // spent on one request to Gmail, and never returned, logged or stored; the
  // answer is the sender's address or a refusal word. A stolen gateway secret
  // alone sends nothing; with a live token, mail as that one person, inside
  // their hourly and daily limits, after the gateway's send-review gate.
  // `__tests__/personEmail.test.ts` carries the behavioural half.
  "http.gatewayPersonEmail",
  // A connected app's API (`/gateway/connect/call`, the owner 2026-10-21:
  // the official Slack connector). Gateway secret plus the person's live
  // editor grant; the connection is the cleared workspace's own, a personal
  // one only for its own person and never from a group chat. The token is
  // opened in `callProvider`, spent on one request to an allow-listed
  // method, and never returned. `__tests__/connections/slackConnect.test.ts`.
  "http.gatewayConnectCall",
  // The same route saving a draft (`/gateway/email/draft`, owner 2026-10-19):
  // the same two proofs and the same sender resolution, but only a connection
  // whose consent granted `gmail.compose`, and the token is spent on one
  // request to Gmail's drafts endpoint. A draft reaches nobody; inside the
  // person's draft limits. `__tests__/personEmailDraft.test.ts`.
  "http.gatewayPersonEmailDraft",
  // The person's own Google Calendar (`/gateway/calendar/event`, owner
  // 2026-10-17: calendar changes for testers). The same argument as the
  // Gmail route above: gateway secret plus the person's live write grant;
  // the calendar is resolved from that grant's own personal workspace, and
  // only a connection whose consent granted `calendar.events`. The token is
  // minted inside the route, spent on a lookup and one change to the primary
  // calendar, and never returned, logged or stored. A stolen gateway secret
  // alone changes nothing; with a live token, that one person's calendar,
  // inside their limits, never an event with guests.
  // `__tests__/calendarWrite.test.ts` carries the behavioural half.
  "http.gatewayCalendarWrite",
  // The person's own Google Chat (`/gateway/chat/send` and
  // `/gateway/chat/spaces`, owner 2026-10-22: Tex messages people on Chat).
  // The same argument as the calendar route: gateway secret plus the
  // person's live write grant; the account is resolved from that grant's own
  // personal workspace, and only a connection whose consent granted every
  // Chat send scope. The token is minted inside the route, spent on finding
  // the direct message or space and one message (or one listing of spaces),
  // and never returned, logged or stored. A stolen gateway secret alone sends
  // nothing; with a live token, that one person's messages, inside their
  // limits. `__tests__/googleChatSend.test.ts` carries the behavioural half.
  "http.gatewayChatSend",
  "http.gatewayChatSpaces",
  // `/gateway/chat/recent` (owner 2026-10-23: check-ins read Chat): the same
  // argument, a connection whose consent granted `chat.messages.readonly`; the
  // token is spent on listing spaces and reading a few, never returned.
  "http.gatewayChatRecent",
  // The person's own Gmail, read (`/gateway/email/search` and
  // `/gateway/email/read`, owner 2026-10-18: mail the sync does not hold is
  // read from the connection). Gateway secret plus the person's live access
  // token on a grant holding `context:private`, addressed to a personal
  // workspace that grant's person created and owns; an editor or member of
  // it is refused, and a shared workspace has no mail. The mailbox is
  // resolved from that workspace's own Google connections, never from the
  // request; an address naming anybody else's matches nothing. The token is
  // minted inside the route, spent on Gmail reads and never returned, logged
  // or stored, and nothing read is kept. A stolen gateway secret alone reads
  // nothing; with a live private token, that one person's mail, 120 reads an
  // hour. `__tests__/personMail.test.ts` carries the behavioural half.
  "http.gatewayPersonMailSearch",
  "http.gatewayPersonMailRead",
  // The person's own Google Calendar, read (`/gateway/calendar/days`, owner
  // 2026-10-21: calendars are no longer copied into notes, so a day is asked
  // of Google when it is wanted). The same clearance as the Gmail reads
  // above: gateway secret plus a live access token on a grant holding
  // `context:private`, addressed to a personal workspace its person owns.
  // The calendars are that workspace's own connections, never named by the
  // request. The token is minted inside the route, spent on events.list and
  // never returned, logged or stored, and nothing read is kept.
  // `__tests__/personCalendar.test.ts` carries the behavioural half.
  "http.gatewayPersonCalendarDays",
  // Gmail push's renewal (`/gateway/gmail-push/renew`, owner 2026-11-28: the gateway renews each flagged mailbox's
  // Gmail watch daily). Gateway secret only, no person's token: the mailbox is a flagged personal workspace's own
  // connection, the token is minted inside `gmailPush.renew` and spent on one `users.watch` to a topic of the
  // right shape, and nothing comes back but an expiry or a fixed code. `__tests__/gmailPush.test.ts` carries the
  // behavioural half.
  "http.gatewayGmailPushRenew",
]);

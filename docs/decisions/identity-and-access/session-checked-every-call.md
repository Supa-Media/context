# Signing out ends a token at once: the session is checked on every call

Decided 2026-10-28 (CASA round 2, post-sign-out credential window).

`@convex-dev/auth` gives each sign-in a session row and an access token (a
JWT, one hour) whose subject is `userId|sessionId`. Its `getAuthUserId` reads
the subject and nothing else, so after sign-out deleted the session row, a
token issued before it kept reading and writing every Convex function for the
rest of its hour. `@supa-media/convex`'s `requireAuthId` wraps the same call.

Every Convex function now takes the person from `functions/lib/signedIn.ts`
(`getAuthUserId`, `requireAuthId`), which also loads the session row and
answers signed out when it is gone, expired, someone else's, or not named:

- A query or mutation reads the row itself. In a query the row joins the read
  set, so a live subscription re-runs and goes blank the moment its session is
  signed out.
- An action or HTTP action has no database, so it asks the internal query
  `liveSession.isLive`, which runs under the same identity.

What a simplification would cost: going back to the library's helper, or
adding a module that imports it, re-opens the hour. `__tests__/signedIn.test.ts`
refuses any import of the unchecked helpers outside `signedIn.ts`,
`liveSession.ts` and `lib/emailProof.ts`, and proves a signed-out token is
refused by a query, a mutation and an action.

## The app's own gateway token ends with its session too (2026-12-23)

Found by the Agent Mail test run: the token a page reads mail and notes with (a
console grant, one hour) was tied to its person and not to the sign-in that
minted it, so a copy of one still read for the rest of its hour after its page
signed out. Each grant now names its session, and whatever deletes a session
ends that session's grants (`functions/lib/accessHandOff/signedOut.ts`): this
device, another one, every device, "This wasn't me", and signing in again over
an old session. A mint reads the session again in the transaction that writes
the grant, so one on its way when the session ends gives no token.

It costs a read nothing. Whoever decides a grant is already asked about the
token on every read, and is told of the sign-out instead: the control plane in
the same transaction, or the person's object a moment later through the queue
deletions use, object first and tried again until it has it. A shorter life
with a list of signed-out tokens was the alternative; it would have added the
trip this avoids. `/mcp` alone may repeat an answer for up to ten seconds
(`mcpSessions.js`), and only for the older tokens the control plane decides;
the app's own reads never do. The page also drops every token it holds as it
signs out (`apps/mobile/features/agent/forgetConsoleGrants.ts`).

Attacked in `apps/convex/__tests__/consoleSignOut.test.ts` and
`apps/mcp/test/mailNotesRoute.test.mjs`. A grant minted before this names no
session and lives out its hour.

Not covered here: an AI client's connection is not a sign-in; it is revoked on
its own and checked on every request already. The
upstream wrapper (`@supa-media/convex` `requireAuthId`) should grow the same
check in supa-framework; until it does, this repository does not use it.

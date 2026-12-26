# Identity and access — invitations and sign-in

### A grant is one person's tooling, and the refusal follows the listing

`listGrants` showed every grant in a context to `owner` and `editor` alike. The
argument for that was written about a *shared* context — "which robots can read
our notes" is a question the people responsible for the place need answered —
and then applied to every context there is. What it meant in a personal workspace is
that somebody invited in to write notes opened Settings and found the owner's
nine connected clients sitting there: every AI tool that person uses, how much
of the context each one can read, and when it last read it. That is how it was
found, by the guest, who asked whether it was intended.

It is `owner`-only now, and the line is drawn there because it is
`revokeGrant`'s: an owner may cut off any client in their context, anybody may
unplug their own, and there are no other levers. An `editor` had neither, so
reading was the whole of their authority over rows they could never act on —
which is the sentence this codebase already used to withhold a `member`'s view
of somebody else's clients, and it is no less true a rung up.

**The refusal moved with it, and that is the half to re-derive rather than
preserve.** `revokeGrant` answered an editor `INSUFFICIENT_ROLE` and a member
`GRANT_NOT_FOUND`, on the stated ground that an editor could already enumerate
every grant and so learned nothing from being told which role they lacked.
Narrowing the listing turned that same sentence into an existence oracle: a
named refusal for a colleague's real grant and a not-found for an invented id
tells an editor which guessed ids are real. The rule — *the error may never tell
you something `listGrants` would have refused to tell you* — did not move; its
premise did, and a guard whose premise has been removed is worse than no guard,
because it still reads like one.

The console's half is smaller and is not disclosure: an owner of a shared
context is shown their colleagues' clients deliberately, but in a list headed
"Your endpoint", one card below a sentence promising that every client *you* add
appears below. Unmarked, a colleague's Claude is indistinguishable from one of
your own with a Revoke button beside it, so a row that is not yours says so —
from `isMine`, which the server already returned and the console dropped on the
floor, and never re-derived here from a user id. It does not name the person:
the row has to answer "is this mine", and who uses which AI client is more than
that question needs.

### An invitation is addressed to a string, and its token is stored in the clear

Two things about `functions/invitations.ts` look like oversights and are not.

**`inviteMember` never resolves the invitee.** It writes a row addressed to the
`@name` or the email, returns `null`, and finds out who that is only when
somebody accepts. Resolving up front — to store a `userId`, to answer "sent"
versus "no such person", to skip writing a row nobody can answer — turns the
invite box into a name-enumeration endpoint for the whole platform, because the
attacker in this threat model is the *inviter* and anybody with an account has
one. For the same reason `listInvitations` returns pending invitations and
nothing else: a decline, a withdrawal and an expiry must be the same absence, or
saying no tells the sender you exist. The one permitted asymmetry is that
inviting an existing member is a no-op — an owner can already enumerate their
own members.

**The token is not hashed**, which is the opposite of the rule `oauthGrants`
follows, and the difference is that this token is not a bearer credential:
accepting also requires being the addressed identity, so a dump of the table is
inert for anybody who is not already the invitee. Hashing would buy no
confidentiality and would cost the only delivery channel there is —
`listMyInvitations`, the invitee's own query — while nothing here sends email.

Ownership is not transferable. Every context has exactly one `owner`, written by
`createWorkspace`; `inviteMember` and `setMemberRole` both exclude `owner` in
their argument validators, and `removeMember` refuses to delete it. Adding
`owner` to either union would be an ownership transfer with no confirmation and
no way back. `@name` resolving to a person depends on that invariant — a handle
addresses the sole owner of the personal context it names.

### An invitation is delivered, and the delivery is scheduled rather than sent

`inviteMember` mails an `email` invitee a link. Three things about how are
load-bearing, and each undoes a different half of the section above.

**The send is scheduled, never called.** A `ctx.runAction` would hand the
inviter three answers to "does that mailbox exist": a return value, an exception
from Resend, and — needing no API at all — a latency difference between a call
that made an HTTPS round trip and one that did not. `ctx.scheduler.runAfter`
enqueues a job in a separate transaction whose return value is discarded, so
`inviteMember` still returns `null` and still takes the same time. That is what
makes it safe for the *scheduled* job to decide things the mutation never could,
including whether the address already belongs to somebody.

**A `@name` invitee is mailed too, at their account's verified address.** This
used to say a handle was mailed nothing, because finding an address would be
"resolving an identifier to a person at invite time". That had the place wrong:
the lookup happens in the scheduled job, which the paragraph above already
established is safe, and `inviteMember` resolves the addressee anyway for the
existing-member no-op. The rule's real cost was the common case going silent —
someone invited `@shyoh` by name and `@shyoh` heard nothing (reported by the
owner, 2026-10-10). The job resolves the handle with `resolveAddressedUser`, the
same authority accepting uses, mails only a verified address, never mints a
sign-in code for it (a handle only names an existing account), and drops every
refusal silently; the address never reaches the inviter, the row, the audit
detail or a log. `listMyInvitations` stays the fallback for every invitation,
because mail is dropped for an unverified inviter, dropped with no Resend key,
sent at most once per row, and may simply not arrive. Reversing this fails
`invitationEmail/sendAndContent.test.ts`, "a @name invitee is mailed at their
verified address".

**The emailed link is not the invitation token being used as a credential.** The
token still only addresses the invitation; what signs a recipient in is a
separate `authVerificationCodes` row, minted through `auth:store` and stored as
a keyed hash of the code (see "Codes are stored as a keyed hash" below). Making the token itself authenticate would invert the
unhashed-token decision in one step: a forwarded email would hand over an
account. No code is minted for an address whose account already has any
membership; auto-authentication serves the referral path, and the blast radius
of a standing credential in a stranger's empty account is not that of one in an
established member's.

**What bounds that code is single use, not a short clock.** It lives as long as
the invitation it travelled with — seven days — and dies on first claim:
`verifyCodeOnly` deletes the row before validating anything else, and answering
the invitation at all (accept, decline, or the owner revoking it) deletes it too.
So the window is seven days of *unclaimed* link, never seven days of usable
credential.

This was 24 hours, on the reasoning that a link is replayable and forwardable in
a way a typed code is not, so a week of it is a week of a live credential in
other people's archives. That risk is real and was overruled deliberately: at 24
hours the common case is somebody opening on Tuesday an invitation sent on
Sunday, and being asked for a code anyway. A link that expires before its
invitation does is a link that mostly expires, and an invitation that half-works
is the thing this flow exists to remove. Shortening it again without also
changing what "expires on first claim" means would be re-taking a decision
somebody already made with the trade in front of them.

`emailSentAt` is claimed in a transaction *before* the HTTP call, so one row is
one message. At-most-once over at-least-once deliberately: Context mailing the
same person four times because a job retried is indistinguishable, from their
side, from us being the abuse.

**That bounds duplicates and does not bound floods**, which is worth stating
because it read as a fence and was not one. `inviteMember` supersedes an
existing invitation and clears `emailSentAt` — on purpose, since re-inviting
somebody must not be a no-op in their inbox — so a re-invitation mails again,
and the only ceiling was `INVITE_LIMIT`, 20 per hour per account, on free
accounts. What rode on that gap is a subject line: a workspace display name is
80 characters the sender chooses, arriving from our domain with a real app
link beneath it.

So there is a second limit, keyed on the **recipient** rather than the row or
the sender, which is the only key that survives a second offer, a second
inviter, a second workspace and a second account. It is consumed inside the
scheduled action, and *last*, after every other refusal: enforcing it in
`inviteMember` would raise an error at an inviter whose presence depended on
other people's invitations to that address, which is a cross-tenant oracle, and
consuming it earlier would spend budget on mail that was never going to be
sent. The key is a hash of the address — footprint, not confidentiality, since
addresses are guessable.

**The link signs its recipient in, through a second provider, and that
separation is load-bearing.** `@convex-dev/auth`'s `Email()` hardcodes an
`authorize` that refuses any verification without a matching `params.email` —
right for a code typed off a screen, fatal for a link whose premise is that the
URL carries everything. `@supa-media/convex` registers a separate link-only
provider (`MAGIC_LINK_PROVIDER_ID`), which `auth.ts` opts into via `magicLink`.

Clearing the check on the OTP provider instead is one line shorter and would be
a serious regression: the rate-limit key in `verifyCodeAndSignIn` is derived
from `params.email`, so a verification with no email is not rate limited at
all, and the OTP secret is six digits. The separation holds at redemption
because the library resolves which `authorize` to run from the provider
recorded **on the row**, never from what the caller claims — and there is now a
test that redeems a real mailed code with no email and asserts a session, so
losing the override fails CI instead of silently making every link inert.

Sign-in codes for the link are minted by the app, not the library, so
`SIGNIN_CODE_TTL_MS` governs their life and `magicLink.maxAge` does not — see
"The sign-in link's life is `SIGNIN_CODE_TTL_MS`" below.

### There is no get-invitation-by-token query, and there must not be one

`acceptInvitation` throws one `INVITATION_NOT_FOUND` for never-issued,
not-yours, already-answered and expired. The invite screen keeps that collapse
structurally rather than by discipline: it looks its token up in the caller's
own `listMyInvitations`, so all four causes arrive as the same absence before
any copy is chosen. The obvious future improvement — a by-token query, for a
faster first paint — would reopen exactly the oracle `invitationNotFound()`
closes.

A failed subscription is the one permitted exception, with its own view. A query
error says nothing about the token, and telling somebody their emailed link is
spent when it is not is unrecoverable — the link is in an email they may never
open again.

### The sign-in link's life is `SIGNIN_CODE_TTL_MS`, and never `magicLink.maxAge`

`auth.ts` sets `magicLink: { maxAge: 60 * 60 }` while the link is good for the
invitation's seven days. Both are correct, and the obvious reading — that the
provider's `maxAge` is the link's expiry, so the two contradict each other — is
wrong. An earlier comment in `auth.ts` believed it, and "aligning" them is the
tidy-up to expect.

`@convex-dev/auth` reads `maxAge` in exactly one place, `signIn.js`, and only
where the **library** generates the code. Redemption checks the row instead
(`verifyCodeAndSignIn.js`: `verificationCode.expirationTime < Date.now()`).
`functions/invitationEmail.ts` mints its own code and passes its own
`expirationTime`, so `maxAge` never touches the invitation link at all.
Verified rather than argued: with `maxAge` set to **one second** the whole suite
still passes, including the seven-day expiry assertion. A test pins this.

What `maxAge` does bound is the one path that reaches this provider without
going through us. `api.auth.signIn` is public, so anybody can call
`signIn("magic-link", { email })` for an address they do not own. Nothing
reaches them — no `sendVerificationRequest` is configured, and a configured one
would mail the address that was named — but the code it mints is real, and this
is the provider with no email check and no rate limit. An hour is the shortest
useful life for it. **Setting it to seven days to "match" the invitation
lengthens only that code and buys the link nothing.**

### The two onboarding gates ask two different questions

They both used to count workspace memberships, and somebody invited into another
person's context broke that rule in both directions at once: before accepting
they had zero, so the `(app)` gate sent them to onboarding and they never saw
the invitation; the moment they accepted they had one, so the welcome gate sent
them to the console permanently, and they could never claim a name or own
anything. Being given a context locked them out of having one.

So the `(app)` gate asks whether there is anything here for you — a context you
can open, or an invitation you can answer — and the welcome gate asks whether
this flow has already run, which is a question about contexts you **own**.
Collapsing them back into one number restores both bugs. `standingFrom` returns
`undefined` unless *both* subscriptions have landed, because a standing built
from a resolved workspace list and an in-flight invitation list reads
`invitations: 0` — the exact shape of "send this person to onboarding".

### …and a third question nobody was asking: how do you get one?

The gates above are right and, on their own, left an invitee in a room with no
door. `needsOnboarding` renders rather than redirects for somebody who can
reach a context they do not own — correctly, since sending them to "claim your
name" throws away the invitation that brought them — and it says the prompt
"belongs on a banner rather than in a redirect". There was no banner.
`/welcome` was ready for them the whole time (`resolveWelcomeRoute` counts
contexts **owned**, so it renders at zero) and **nothing in the app linked to
it**. Being given a context was a one-way door out of ever having one.

So `offerOwnContext` is a third rule, and it is a different question again:
not "is there anything here for you" and not "has this flow already run", but
"is any of what is here *yours*". It answers from the console's own context
list, and the two ways it must fail are the ways its neighbours fail: never
while the list is loading (`undefined` is not "owns nothing", and a prompt that
flashes in front of a two-year user is the redirect bug wearing a banner), and
never for somebody who already owns one, because onboarding is not re-runnable
and the entry would lead to a screen that bounces them.

It is one accented entry, last in the rail's Contexts group. The group is where
it belongs because it answers the question that group raises — these are the
contexts you can open, and none of them is yours — and it is accented because
the person it is for arrived through somebody else's invitation and has no
reason to suspect the product does anything else. It is a callback rather than
a `ConsoleRoute`: `/welcome` is not under `/console`, and putting it in that
union would have `routeForPath` pretending to parse a URL it never sees.

### Everybody starts with a personal workspace, and is not asked for folders

Decided by the owner (Dev2, 2026-10-16), replacing "a context you were given is
enough": every account, free or paid, starts with a personal workspace of its
own, and every other workspace (one added for a side project, one somebody
shared) sits beside it. So `needsOnboarding` renders only for somebody who
**owns** a personal workspace. An invitee with nothing to open still answers
the invitation first (`/invite`), so the referral is kept; once they can open
something and still own nothing, the next stop is `/welcome`.
`offerOwnContext` stays as the fallback entry.

Nobody is asked which folders to create. "Start fresh" already wrote the five
starting folders; an empty bucket somebody brought now gets the same five when
they continue past the report (`laysOutAfterDryRun`, only on the verifier's
`empty`, never on `existing-context` or an unread bucket), and an empty
personal workspace found later in the console is laid out without a press
(`SetupPrompt`'s `autoStart`, never for a visitor or the demo). A shared
workspace is still asked what kind it is, since the kind picks its extra
folders. Reversing this fails `onboardingRoute.test.ts`,
`onboardingMount.test.ts` and `consoleSetupPrompt.test.ts`.

### Sign-in is invite-only, and the lock is on the server

Decided by the owner (Dev2, 2026-09-28): Context is closed to early adopters.
Anybody can put their address on the waitlist; only an **admitted** address is
mailed a sign-in code or given an account. The waitlist and sign-in are one
email field, on the homepage (in the page, above the note, never a redirect)
and on `/login`, and the page says "you're on the list" right away rather than
only by email (2026-09-29) — so whether an address is let in is knowable by
anybody who types it. That was chosen knowingly: it is an early-access list,
and a removed row reads exactly like a waiting one.

What admits an address is one function, `isAdmitted` in
`functions/lib/waitlist.ts`: `OPEN_SIGNUP=true`, an existing account, the staff
allowlist, a pending unexpired invitation to a workspace, or a waitlist row
staff admitted. **Existing accounts are never asked**, so turning the gate on
locks nobody out, and a member inviting a teammate is letting them in.

The page asks `waitlist.enter` and draws the answer; that is the explanation,
not the lock. The lock is `createSupaAuth`'s `admission` hooks in
`apps/convex/auth.ts`: `canCreateUser` refuses a new account for every provider
(it runs when `@convex-dev/auth` mints a code, so a stranger's email OTP or
public magic-link request writes nothing), and `canReceiveEmailCode` refuses the
mail. A "simplification" that gates only the UI would let anybody call
`signIn("email")` directly. `__tests__/waitlist.test.ts` fails if either hook is
unwired, and its sabotage record says by how much.

Self-hosters get the same gate; their `ADMIN_EMAILS` are admitted, and
`OPEN_SIGNUP=true`, set by hand, reopens sign-up. A deploy never sets it
(`deployEnv.test.ts`).

**Sign-up opened, and the public copy says so (2026-12-01).** Production signups
are open (Billy, head of product, with Sayo's go, for the Dec 1 launch). The
homepage, `/login`, the built-in welcome pages and the agent and SEO files
(`llms.txt`, `agents.md`, the JSON-LD and the rest in `infra/router`) no longer
say "waitlist" or "invite only": they say sign in or sign up. The gate and the
waitlist itself stay in code for a deployment with `OPEN_SIGNUP` unset, where
the server still answers "you're on the list" in place.


### No account signs in with a fixed code (2026-11-11)

The CASA assessment failed 1.2.1, 1.3.1, 1.3.2 and 1.3.4 because the CUJ
account (`TEST_ACCOUNT_EMAIL`), the directory and App Store reviewer
(`connector-review@supa.media`), the directory sample principal, Google's
reviewer and the App Store phone alias `+12025550123` took fixed codes that
never expired, worked any number of times and had no per-code attempt limit.
One of them was public in this repository's history. Staging's personas took
`000000`, and an old `TEST_OTP_EMAIL` / `TEST_OTP_CODE` pair in the auth patch
could give any one address a fixed code on any deployment.

All of that is gone. The owner asked for the same controls as a customer's
code, without weakening any standard flow:

- **Issued codes.** The accounts that cannot read their mail keep a provider
  each (`test-email*`, refusing every other address), but it accepts only a
  code staff issue for one review (`functions/signInCodes.ts`, the "Issue a
  sign-in code" workflow): six random digits, mailed to the team inbox and
  never printed in a log, single-use, expiring after ten minutes for every
  account, ten wrong tries in all against the
  code, and the ordinary ten an hour under the address. Issuing again replaces
  the last one. Starting a sign-in through these providers mints nothing, so a
  stranger naming the public address cannot replace or guess at a stored code
  (`patches/@convex-dev__auth.patch`).
- **The App Store phone alias is retired.** It is texted nothing and signs
  nobody in; it stays reserved so no account can claim it. Apple's reviewer
  signs in to `connector-review@supa.media` with an issued code.
- **`DEV_OTP_BYPASS` is honoured nowhere**, staging included
  (`functions/lib/otpBypass.ts`). Staging's scripts issue a persona's code
  through the deploy key (`scripts/staging-sign-in-code.mjs`).
- **The old variables are read by nothing** and the deploy deletes their values
  from each deployment (`deploy-convex.yml`, "Remove retired fixed sign-in
  codes").

A "simplification" back to a fixed code fails `issuedSignInCodes.test.ts`
(single use, expiry, the ten-miss limit, a start that mints nothing) and
`reviewerAccount.test.ts` (no provider carries a code, and nothing reads the
retired variables).

### Codes are stored as a keyed hash (2026-11-11)

CASA 1.1.3: every one-time code was stored as an unsalted SHA-256. A
six-digit code is one of a million, so a copy of the table gave every live code
back in well under a second. Every short code (the library's email and
reviewer codes, texted phone codes, the ten-digit codes a text link mints, the
codes that prove or recover an email address) is now stored as an HMAC-SHA256
under a key held only in the deployment's environment: `AUTH_CODE_HASH_KEY`
when set, otherwise the auth signing key every deployment already has
(`functions/lib/oneTimeCodes.ts`, and `hashVerificationCode` in the auth
patch). Each store has a purpose of its own in the hashed input.

Adaptive hashing (Argon2id, bcrypt, scrypt, PBKDF2) can slow guessing, but a
six-digit code has only a million possible values. This design requires a
secret outside the database to compute a candidate's stored value, so a stolen
table alone does not permit offline verification of guesses. The lookup stays
deterministic because the library finds a code by its hash through an index.
Invitation links minted before the change are 190-bit tokens
and are still accepted by their old hash until they expire (the patch reads
that fallback only for `magic-link` rows, and it goes after 2026-11-19).
`oneTimeCodes.test.ts` and `issuedSignInCodes.test.ts` fail if a plain digest
comes back.

### Issued reviewer and test codes expire after ten minutes (2026-11-13)

CASA 1.3.1 asks for the same expiry controls on exception accounts as on
customer accounts. An issued reviewer or CUJ code now lasts ten minutes,
including a code issued before this change with a multi-day expiry. Before the
auth library verifies it, `beforeVerification` bounds it by its original
`issuedAt` plus ten minutes and its stored expiry, whichever comes first. An
expired code is deleted together with its lifecycle row in the same mutation;
an issued-provider code missing that row is refused. The `days` override is
removed from the internal functions and the issuance workflow.

Review access uses a fresh code at the time of sign-in, or an assessor-owned
account receiving ordinary email codes. A long review window is not a reason
to extend a verifier's lifetime. The cost is that an issued code cannot be put
in an unattended review form days in advance. Reintroducing that convenience
would recreate the exception this decision removes.

`issuedSignInCodes.test.ts` drives the real public sign-in action: every issued
account is refused at the ten-minute boundary, a fresh code works just before
it, an old multi-day verifier and an orphan verifier are refused, and consumed
or superseded codes never sign in again. Removing the pre-verification guard
must fail the old-code and orphan-code tests.

The implementation and database-only compromise model are described in
[authentication verifiers](../../architecture/authentication-verifiers.md).

### The CUJ test account signs in with a mailed code (2026-11-30)

From 2026-11-11 the production CUJ account (`TEST_ACCOUNT_EMAIL`) had a
provider of its own, `test-email`, that opened only with a code staff issued.
Starting a sign-in through it minted nothing and mailed nothing, but the login
page still said "A new code is on its way". The bots that run its journeys and
reconnect the Lab runner slots read its inbox, so they asked, waited and got
nothing; the newest mail there was a "Check it's you" code, which was always
mailed. Billy asked, on 2026-11-30, that codes arrive and that no staff code be
hand-issued to get past it.

So the CUJ account now signs in through the ordinary `email` provider, like a
customer: asking mails a random, single-use, ten-minute code to its inbox,
under the same per-address send budget and guess limit. That satisfies the
CASA controls the 2026-11-11 change was for; only the fixed code failed them,
and it stays retired. The account keeps its test privileges, which follow its
verified address, not its provider. Staff can still issue it a code, now under
the ordinary provider (`issuedCodeAccounts`), and an ordinary code with no
issued row is not an orphan (`beforeVerification`). The reviewer accounts keep
their issued-code providers: their inboxes are not ours to read.

Tests: `__tests__/testAccountSignIn.test.ts` (the code is mailed, signs in to
the existing account, works once, a staff code still works, a stranger is
still refused) and `__tests__/testAccount.test.ts`. The test inbox is checked
on a schedule
([account-mail-checks](../observability/account-mail-checks.md)).

### The YC review account signs in with a staff-set password (2026-11-14)

The decision above says a long review window is not a reason to extend a
verifier's lifetime. The owner made one exception on 2026-11-14, after the
tradeoff was put to them: YC's partners review an application whenever they
get to it, and a ten-minute code cannot sit in that form. So one account,
`yc-review@supa.media`, signs in with a password instead, and until
2026-11-18, when Google's reviewer joined it (below), nothing else did
(`functions/lib/reviewerPassword.ts`, `functions/reviewerPasswords.ts`,
the "Set a reviewer password" workflow):

- staff set it with the deploy key; it is 20 random characters (about 117
  bits), mailed to the team inbox, never in the repository or a log;
- only a salted HMAC-SHA256 under the code key is stored, purpose
  `reviewer-password`;
- it lasts 30 days, setting another replaces it, and revoking ends it;
- after ten wrong passwords in an hour it refuses everyone until the hour is
  up. Guesses never delete it, because the address is public and a stranger
  could otherwise end the reviewer's access;
- the account is a reserved reviewer (`isReservedReviewer`): its own workspace
  only, no Google connection, no founding slot, no phone check.

What it costs: until it expires, everyone holding the password shares one
account, and it is a second kind of verifier for an assessor to read. Adding
another password account is a line in `PASSWORD_ACCOUNTS` and so a diff a
reviewer sees. `reviewerPasswords.test.ts` fails if the password stops
expiring, loses its guess limit, is stored readable, or opens any other
address.

### Google's reviewer signs in with the same password (2026-11-18)

Seyi approved on 2026-11-18 extending the staff-set password to
`google-review@supa.media`. Google's verification reviewer also reviews
whenever they get to it, so a ten-minute code has the same problem it had for
YC. The account uses the same controls, and the same code path, as YC's: 20
random characters, a salted keyed hash under purpose `reviewer-password`, 30
days, replaced by setting again, ended by revoking, and the ten-wrong-tries
lock for an hour. It is the second entry in `PASSWORD_ACCOUNTS`.

Its issued-code provider, `test-email-google-review`, is retired, so no
weaker or second path opens the account. It is still held to its own
workspace (`isReservedReviewer`), and it may still connect Google
(`mayHoldGoogleConnection`). The CASA controls the 2026-11-11 and 2026-11-13
decisions name still hold for it: no fixed code, no code that never expires
(the password lasts 30 days, the one exception to the ten-minute rule that the
YC section above records), and a keyed salted hash.

### Shopify's reviewer signs in to the App Store account with a password too (2026-11-29)

Shopify's App Store review (requirement 4.5.5) asks for a login its reviewer
can use whenever they get to the app, and a ten-minute issued code has the
same problem it had for YC and Google. Seyi approved finishing the Shopify
listing on 2026-11-29, so the directory and App Store reviewer account,
`connector-review@supa.media` (`REVIEWER_EMAIL`), is the third entry in
`PASSWORD_ACCOUNTS`, under exactly the same controls: 20 random characters, a
salted keyed hash under purpose `reviewer-password`, 30 days, replaced by
setting again, ended by revoking, ten wrong tries in an hour lock it for that
hour, mailed only to the team inbox, and the Actions log prints only the
expiry.

Unlike Google's, its issued-code provider (`test-email-reviewer`) stays:
Apple's reviewer still signs in to the same account with **Issue a sign-in
code**. On `/login` the account asks for its code as before, and the code step
offers **Sign in with a password instead** (`mayUsePassword`), which only this
account and the two password-only accounts get. The account is still a
reserved reviewer (`isReservedReviewer`): its own workspace only, no Google
connection, no founding slot. `reviewerPasswords.test.ts` fails if the address
leaves `PASSWORD_ACCOUNTS` or the workflow's choices, or if its issued-code
provider is dropped.

### The ChatGPT and Claude directory reviewers sign in with a password too (2026-11-30)

OpenAI rejected the Context ChatGPT app on 2026-11-17 (submission
`asdk_app_6aebbfe1bc8c8191a2c69af9e7818078`, v1.1.0 at
`https://mcp.context.lc/mcp/chatgpt/v2`): its reviewers could not finish
sign-in or OAuth. The form gave `directory-review@supa.media` a fixed
six-digit code. That code was retired on 2026-11-11, and a ten-minute issued
code has the same problem it had for YC, Google and Shopify. So the directory
reviewers' sample-only principal is the fourth entry in `PASSWORD_ACCOUNTS`,
under exactly the same controls: 20 random characters, a salted keyed hash under
purpose `reviewer-password`, 30 days, replaced by setting again, ended by
revoking, ten wrong tries in an hour lock it for that hour, mailed only to the
team inbox.

On `/login` the address goes straight to the password box (`usesPassword`), so
a reviewer never sees a code screen. Nothing else about the account changes. It
is still a reserved reviewer (`isReservedReviewer`), held to its own sample
workspace, `@directory-review`, with no Google connection. It keeps the
connector-only exception from "Check it's you" that #2983 gave it, still
anchored to the account its issued-code provider made, which is why that
provider stays registered. `connector-review@supa.media` is never given to
directory reviewers, because it holds older real archives.

Billy approved this on 2026-11-30 with two conditions, both held by tests:

- **The password never goes into mail, a log, an artifact, a note or a pull
  request, in any form.** Billy tightened this at 3:00 PM the same day: not even
  sealed. So the password is generated inside its 1Password item (vault Context,
  "Context — ChatGPT/Claude directory reviewer (directory-review)") and nobody
  sees it. The workflow reads it with the repository's existing read-only
  service account (`OP_SERVICE_ACCOUNT_TOKEN`, the one Sync Secrets uses) and
  hands it to `reviewerPasswords:setFromVault`, which answers only with the
  expiry. That adds no new secret and no credential that can write to the vault.
  `mailToTeam` and `set` refuse this account. The other accounts' path is
  unchanged and never holds the 1Password token. The first sealed run's log
  (46500899165) was deleted. Tests: `reviewerPasswords.test.ts`, "the directory
  reviewers' password never leaves 1Password".
- **It opens no workspace but `@directory-review` and the public `@context-lc`
  help workspace.** Its `@context-lc` membership is a row staff added before
  the reach checks; no code path grants it. Every join door (invitation, email
  domain, share) refuses, and `listMyWorkspaces` reads back exactly those two.
  It also creates no workspace of its own: `createWorkspaceHandler` caps it at
  zero (`mayCreateWorkspace`), so the app, the gateway and onboarding all refuse
  it. Tests: `reviewerReach.test.ts`, "the directory reviewers' sample principal
  reaches only @directory-review and @context-lc" (both of its cases).

#### Issuing and revoking a review password

1. In GitHub, open Actions and run **Set a reviewer password**
   (`.github/workflows/set-reviewer-password.yml`).
2. Fill in the inputs:
   - `environment`: `production` or `staging`.
   - `account`: `yc-review@supa.media`, `google-review@supa.media` or
     `connector-review@supa.media` (Shopify's App Store reviewer) or
     `directory-review@supa.media` (the ChatGPT and Claude directory reviewers;
     first generate a new password in its 1Password item, for example
     `op item edit <item> --vault Context --generate-password='letters,digits,20'`,
     then run `set`; the job sets that password and prints only the expiry).
   - `action`: `set` or `revoke`.

   The same from the command line:

   ```
   gh workflow run set-reviewer-password.yml -f environment=production -f account=google-review@supa.media -f action=set
   ```

   Use `-f action=revoke` to end the current password.

3. Where the password goes:
   - The password is mailed only to the deployment's team inbox
     (`SIGNUP_ALERTS_EMAIL`).
   - The Actions log prints only the expiry (for `set`) or the count revoked
     (for `revoke`). This repository and its logs are public, so the password
     never appears there.
   - Give it to Google only through the verification's private review form, in
     the reviewer instructions or test credentials field.
4. Its life:
   - It lasts 30 days. Run `set` again before it lapses. That replaces the old
     password.
   - Run `revoke` when the review ends.
   - Ten wrong tries in an hour lock the account for that hour. Nothing to do
     but wait, or run `set` for a new password. Setting replaces the row, so the
     miss count starts again at zero.

### The reviewer account reaches nothing beyond its own workspace

The reviewers' codes are handed to people outside the company, and the phone
alias's old code was public in this repository's history. So the accounts they
open are held to their own workspace (2026-10-28):

- it never starts a Google connection;
- it never joins another workspace, by invitation or by email domain;
- it reads nothing through a grant or a person-addressed share in a workspace
  it is not a member of;
- it keeps the one address that names it: no address is added and the mail
  address never moves, because every check here reads that address.

`isReservedReviewer` in `functions/lib/reviewerAccount.ts` is the one test. A
row naming the reviewer grants nothing, which is the same answer as for a
stranger. A pending invitation to it stays unspent. Undoing this lets whoever
holds a reviewer's code read whatever anyone shares with a public address.
`reviewerReach.test.ts` fails if any of the six doors loses its check.

Google's verification reviewer has to press Connect Google, so it gets a
principal of its own, `google-review@supa.media` (2026-10-28). Since 2026-11-18
it signs in with the staff-set password above, given only through Google's
private review form, not with issued codes. This account may connect Google
(`mayHoldGoogleConnection`) and is held to its own workspace like the other.
`functions/reviewerReachAudit.ts` counts, without naming anything, what either account already holds from before these checks.

## After accepting, and the Accept button (Dev2, 2026-11-29)

- **Somebody whose own AI is already connected gets no welcome card.** One
  connection reaches every workspace its person joins, so for them accepting
  is the whole job. `sharedWelcome` asks the account's connections
  (`hasOwnAi`: theirs, not the desktop app, not the console's own sign-in),
  never only the workspace just joined, where their grant is not filed. They
  get the intro's one-line band, which still says what the view leaves out.
  Reversing it brings back a set-up step that is already done.
  `__tests__/sharedWelcome.test.ts` fails if it is.
- **Decline left, Accept right and filled**, on the invitation screen and the
  invitations list. `decisionPrimary` is `decision`'s box filled white: the
  same size, border and radius, so declining is as easy to hit and only the
  fill marks the way forward. The OAuth consent screen keeps two plain
  `decision`s. `__tests__/inviteScreens.test.ts` pins the order and the fill.

### A sign-in refresh the network lost is asked again

Convex stops its socket when the server says a sign-in has expired, and starts it again only when `fetchAccessToken`
answers. The library threw when the refresh request itself failed, so one lost request, after sleep or a change of
network, left the app "Offline" until it was relaunched, with the network back. The patch
(`patches/@convex-dev__auth.patch`) waits up to 16 seconds, or for the browser's `online` event, and asks again. Only
the server's own answer of no tokens ends a session. It retries every failure rather than a list of known network
errors, because WebKit's wording is not in the library's list.

`apps/mobile/__tests__/authRefreshRetry.test.ts` fails if a lost refresh throws again.

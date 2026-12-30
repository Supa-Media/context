# Identity, grants, invitations, and ingestion

_Moved out of `CLAUDE.md` verbatim. See `docs/decisions/README.md` for the index._

### No per-account address is advertised

Moved to [No per-account address is advertised](./identity-and-access/ingestion.md#no-per-account-address-is-advertised-dev-2026-12-01).

### Ingestion is on the apex, which makes the reserved-name list a security control

Moved to [Ingestion is on the apex, which makes the reserved-name list a security control](./identity-and-access/ingestion.md#ingestion-is-on-the-apex-which-makes-the-reserved-name-list-a-security-control).

### Mail lands in a personal context and nowhere else

Moved to [Mail lands in a personal context and nowhere else](./identity-and-access/ingestion.md#mail-lands-in-a-personal-context-and-nowhere-else).

### A group chat's address

Moved to [A group chat's address](./identity-and-access/ingestion.md#a-group-chats-address).

### The privacy tier is a scope on the grant, never an inference from a role

Moved to [The privacy tier is a scope on the grant, never an inference from a role](./identity-and-access/grants-and-reach.md#the-privacy-tier-is-a-scope-on-the-grant-never-an-inference-from-a-role).

### A third-party OAuth callback carries a secret the browser kept, not just `state`

Moved to [A third-party OAuth callback carries a secret the browser kept, not just `state`](./identity-and-access/grants-and-reach.md#a-third-party-oauth-callback-carries-a-secret-the-browser-kept-not-just-state).

### The same derived-subjects shape closes a teardown gap, not just a binding gap

Moved to [The same derived-subjects shape closes a teardown gap, not just a binding gap](./identity-and-access/grants-and-reach.md#the-same-derived-subjects-shape-closes-a-teardown-gap-not-just-a-binding-gap).

### A first-party signed shell may have its own grant approved by the session hosting it

Moved to [A first-party signed shell may have its own grant approved by the session hosting it](./identity-and-access/grants-and-reach.md#a-first-party-signed-shell-may-have-its-own-grant-approved-by-the-session-hosting-it).

### One connection reaches every context its person belongs to

Moved to [One connection reaches every context its person belongs to](./identity-and-access/grants-and-reach.md#one-connection-reaches-every-context-its-person-belongs-to).

### One context is pinned for everybody, and the pin is reach rather than membership

Moved to [One context is pinned for everybody, and the pin is reach rather than membership](./identity-and-access/grants-and-reach.md#one-context-is-pinned-for-everybody-and-the-pin-is-reach-rather-than-membership).

### A routing suggestion is a dry-run, never permission

See [A routing suggestion is a dry-run, never permission](./identity-and-access/routing-suggestions.md).

### Tex can be a person's Executive assistant

See [Tex can be a person's Executive assistant](./identity-and-access/tex-as-assistant.md).

### An Executive assistant acts for a person only under a named power

See [An Executive assistant acts for a person only under a named power](./identity-and-access/assistant-powers.md).

### A review is owed by a position and decided by whoever holds it then

See [A review is owed by a position and decided by whoever holds it then](./identity-and-access/position-reviews.md).

### The org chart is the position notes, copied into tables that change with them

See [The org chart is the position notes, copied into tables that change with them](./identity-and-access/org-chart-is-the-notes.md).

### A position names its bot by a link to the bot's card

See [A position names its bot by a link to the bot's card](./identity-and-access/position-actor-links.md).

### One inbox lists every obligation, and a person and an agent read it the same way

See [One inbox lists every obligation, and a person and an agent read it the same way](./identity-and-access/unified-inbox.md).

### A position's working knowledge stays with the position

See [A position's working knowledge stays with the position](./identity-and-access/position-memory.md).

### Orient tells a bot how its organization works

A bot's orient carries its positions, powers, the mail rules and where lessons go, read from the position notes and policy notes on every call, for any organization with a chart.
See [Orient tells a bot how its organization works, from the live chart](./identity-and-access/org-in-orient.md).

### A grant is one person's tooling, and the refusal follows the listing

Moved to [A grant is one person's tooling, and the refusal follows the listing](./identity-and-access/invitations-and-signin.md#a-grant-is-one-persons-tooling-and-the-refusal-follows-the-listing).

### An invitation is addressed to a string, and its token is stored in the clear

Moved to [An invitation is addressed to a string, and its token is stored in the clear](./identity-and-access/invitations-and-signin.md#an-invitation-is-addressed-to-a-string-and-its-token-is-stored-in-the-clear).

### An invitation is delivered, and the delivery is scheduled rather than sent

Moved to [An invitation is delivered, and the delivery is scheduled rather than sent](./identity-and-access/invitations-and-signin.md#an-invitation-is-delivered-and-the-delivery-is-scheduled-rather-than-sent).

### There is no get-invitation-by-token query, and there must not be one

Moved to [There is no get-invitation-by-token query, and there must not be one](./identity-and-access/invitations-and-signin.md#there-is-no-get-invitation-by-token-query-and-there-must-not-be-one).

### The sign-in link's life is `SIGNIN_CODE_TTL_MS`, and never `magicLink.maxAge`

Moved to [The sign-in link's life is `SIGNIN_CODE_TTL_MS`, and never `magicLink.maxAge`](./identity-and-access/invitations-and-signin.md#the-sign-in-links-life-is-signin_code_ttl_ms-and-never-magiclinkmaxage).

### The two onboarding gates ask two different questions

Moved to [The two onboarding gates ask two different questions](./identity-and-access/invitations-and-signin.md#the-two-onboarding-gates-ask-two-different-questions).

### …and a third question nobody was asking: how do you get one?

Moved to […and a third question nobody was asking: how do you get one?](./identity-and-access/invitations-and-signin.md#and-a-third-question-nobody-was-asking-how-do-you-get-one).

### Everybody starts with a personal workspace, and is not asked for folders

Moved to [Everybody starts with a personal workspace, and is not asked for folders](./identity-and-access/invitations-and-signin.md#everybody-starts-with-a-personal-workspace-and-is-not-asked-for-folders).

### Sign-in is invite-only, and the lock is on the server

Moved to [Sign-in is invite-only, and the lock is on the server](./identity-and-access/invitations-and-signin.md#sign-in-is-invite-only-and-the-lock-is-on-the-server).

### The hook is a capture-only OAuth client, and that is the whole design

Moved to [The hook is a capture-only OAuth client, and that is the whole design](./identity-and-access/agents-and-workspace-identity.md#the-hook-is-a-capture-only-oauth-client-and-that-is-the-whole-design).

### A workspace's name can be given back, and only its owner can give it

Moved to [A workspace's name can be given back, and only its owner can give it](./identity-and-access/agents-and-workspace-identity.md#a-workspaces-name-can-be-given-back-and-only-its-owner-can-give-it).

### OPEN: the local agent and the console agent are two different principals

Moved to [OPEN: the local agent and the console agent are two different principals](./identity-and-access/agents-and-workspace-identity.md#open-the-local-agent-and-the-console-agent-are-two-different-principals).

## The covered-context set is a reach, not an identity

Moved to [The covered-context set is a reach, not an identity](./identity-and-access/agents-and-workspace-identity.md#the-covered-context-set-is-a-reach-not-an-identity).

## Friends let friends in, three at a time

Context is invite-only (`apps/convex/functions/lib/waitlist.ts`). Since
2026-09-29 a live referral is one more thing that lets an address in (Dev2,
from the referrals artboard): a person whose AI tool has called gets three
invites, each for one typed address and good for 14 days. Somebody let in by a
referral waits seven days before inviting, and staff can give anyone more,
revoke an unused invite, or pause new ones for everyone.

- **An invite admits an address, never a session.** The friend still types
  the address and is mailed a code; `/join/<token>` only says who invited
  them. A forwarded link does nothing for anybody else.
- **Joined and expired are derived** from the account's creation time and the
  clock (`lib/referrals.ts`, `inviteStatuses`), so nothing needs a sweep and
  there is no second answer to drift. Several invites to one address credit
  the oldest; the rest come back to their senders.
- **Sending never reveals who else invited an address.** `send` asks
  `isAdmittedWithoutReferral`, so an address somebody else invited reads like
  any other; `already` is only said for what the waitlist field already says.
- **The mail carries no text from the inviter.** It goes from our address to
  any address a person types.
- **Outside links (the Discord join link first) live in `communityLinks`**,
  edited in the staff console, never hard-coded. `members` links are only
  handed to signed-in callers.

Simplifying any of this away costs the waitlist its meaning. Tests:
`apps/convex/__tests__/referrals.test.ts`.

## One person, several sign-in emails, and accounts are never joined

Decided by the owner, 2026-10-09. An account belongs to a person, and that person may sign in with several emails: a work one, a home one. Each extra address is a `signInEmails` row, confirmed by a code mailed to it, and every "who is this address?" question goes through `lib/signInEmails.ts`. That covers sign-in (`findUserByEmail` in `auth.ts`), shares and invitations (`lib/identities.ts`), the invite-only gate, and invitation mail. `users.email` stays the one address mail goes to; a returning sign-in never replaces it (`@supa-media/convex` 1.8.0).

An address already on another account is never "joined", because two accounts each own a personal workspace and one person must not have two. When that other account owns **no** workspace (someone who only ever joined other people's), confirming the code moves its memberships over and closes it. If it owns anything, the address is refused before a code is sent, and again when the code is confirmed. The code is the consent, since only the mailbox's holder can read it.

Simplifying this to "match people by `users.email`" would turn every added address into a second account the first time it signs in. `__tests__/signInEmailsSignIn.test.ts` runs the real sign-in and fails if that happens. Letting an add take an address from an account that owns a workspace would delete somebody's notes on the strength of one mailed code; `__tests__/signInEmails.test.ts` refuses it.

The first-sign-in question "Do you already use Context with another email?" (board s7) was retired on 2026-10-09, when sign-in moved to phone numbers. The phone now ties a person to the account they already have, so new people no longer get the extra step.

Closing an account frees every address it signs in with. Shares addressed to any of them are revoked, as they are for the main address, so a dead account can never hold an address (`personalRows.ts`).

Every account also confirms a phone once (`functions/phoneCheck.ts`, behind `PHONE_CHECK`, on in production since 2026-10-09 by Dev2's choice; `deploy-convex.yml` syncs it, and the GitHub secret set to anything else turns it off). One phone number belongs to one account.

**People sign in with their phone (Dev2, 2026-10-09; boards p1–p3).** The sign-in page asks for a phone first. A phone an account holds, confirmed on it or linked for texting, is texted a code, and the `phone-verify` provider (`@supa-media/convex`, wired in `auth.ts`) signs in only when Twilio Verify approves that code, to the account holding the phone (`functions/phoneSignIn.ts`). A phone nobody holds and staff have not let in goes on the waitlist with just the number ("login and waitlist sign up", Dev2 2026-10-09) and is texted nothing. Staff let phone rows in from the admin Waitlist tab like any other, and Add takes phones as well as addresses. A let-in phone is texted a code, and that code makes its account with the phone already confirmed (`signInUser`). Nothing is mailed or texted on Let in for a phone row. An account a phone made is then asked for an email once (`EmailCheckScreen`, `myPhoneCheck.needsEmail`). If that address already has its own account and the phone account is still empty, the empty one folds into it and the phone moves with it (`signInEmails.ts`, "moved"); the person signs in again with the phone and lands in the account they had. So a stranger can only make us text numbers some account holds or staff let in, which keeps the public action from becoming an SMS pump. Lookups, texts per number, texts overall, code checks per number and waitlist joins are all rate limited. The answers "joined" and "already" reveal whether a number is on the list, as `waitlist.enter` does for an address. Email stays one link away, and an invitation's `/join` link stays on email. `__tests__/phoneSignIn.test.ts` runs the real sign-in. It fails if a wrong code signs in, if an unconfirmed phone signs in, if a number not let in is texted or gets an account, if a phone fold takes an account holding another phone, or if the check limit stops guarding.

**An address is sent at most five email codes in fifteen minutes (Dev2, 2026-10-28).** Asking for a code is public, and each ask mailed one, so a let-in address could be flooded. The budget is spent inside `auth:store`'s `createVerificationCode`, in the transaction that writes the code (`functions/lib/emailCodeSends.ts`, wrapped in `auth.ts`). Counting it at the send instead would be worse than none: the library writes the new code before mailing it, so a refusal there would leave the person holding a code that had just been replaced. Refused in the transaction, nothing changes and the newest code in their inbox still works. It is per address only. A deployment-wide cap would let one person lock everybody out; admission is what bounds a flood across many addresses. The cost is that a stranger can spend your budget, but the codes it sends land in your inbox, and the wait is at most fifteen minutes. The guess limit stays per address and a new code does not reset it. Only the `email` provider is counted. `__tests__/emailCodeSends.test.ts` fails if `store` is exported unwrapped, if the key stops ignoring case, or if the invitation link's code starts counting.

**One person, one account, however many emails (Dev2, 2026-10-09).** When the phone check is answered with a number another account already holds, the two are one person: the email sign-in proved the mailbox, and the code proves the phone. If this account owns nothing, it closes into the holder and its emails go along ("joined"; the person signs in again and lands there). If the holder owns nothing, as an account a phone made may, it closes into this one and its phone and texting link come here. Only when both own a workspace is the number refused, because accounts are never joined. Since 2026-10-12 a join also never happens onto a holder that already has a confirmed email, because a texted code alone must not put an email on someone's account ([account safety](./identity-and-access/account-safety.md)). Signing in with that phone already reached the holder, so a join gives nothing the phone did not. `lib/account/phoneJoin.ts`; `__tests__/phoneCheck.test.ts` fails if two owning accounts are joined or an empty one is refused.

Staff can also type a person's phone in the console's People tab (`/admin/people`, `lib/adminFns/people.ts`; Dev2, 2026-10-09, ahead of signing in with a phone number). A typed phone counts as confirmed, because staff vouch for the person they know. The one-phone-one-account rule still holds: a number another account holds is refused and never moved. The staff audit trail keeps only the last four digits. `__tests__/adminPeople.test.ts` fails if a held number is accepted or a whole number reaches the trail.

Staff can also archive an account there (Dev2, 2026-10-09, for test accounts cluttering the console). Archiving only hides the account from People and from Growth's figures and roster, along with the workspaces it made. It deletes nothing: the account, its workspaces and their buckets stay, it can still sign in, and Unarchive undoes it. Real deletion stays the account owner's own action. The `archivedAccounts` row goes when the account is closed.

**Google is the one new way in, and never a second account (Seyi, 2026-12-09, "Yes to sign-in step 3"; behind `CONTEXT_ONE_SIGNIN`).** The design is projects/sign-in-sign-up-redo/step-3-architecture.md in @supa; the code is `functions/oneSignIn.ts` and `functions/lib/oneSignIn/`. `/auth/google/start` and `/auth/google/callback` on the Convex site do the round trip with state, PKCE and the browser binding every third-party connect carries (grants-and-reach.md): a completion secret, kept hashed as `hashedCompletion` beside `hashedState`, and the PKCE verifier ride in a cookie set on the starting browser alone, never through Google and never stored on the server, and a callback with any other secret spends the attempt. They ask for `openid email profile` only, exchange the code on the server, and land on the app's `/login/google` with a row id and nothing else. The result waits in `googleSignIns`, bound to the hash of a key only the browser holds, spent once, within 15 minutes. The `google` credentials provider finishes it by the linking table: the Google ID (an `authAccounts` row, provider `google`, so a fold moves it) signs in where it is; `email_verified` false or missing is refused; a verified Gmail matching exactly one verified account signs in there; any other verified address matching one account must type back a code mailed to it first, because Google's flag is not proof of a non-Gmail mailbox; two or more matches are refused. With no match nothing is made until a phone's texted code is typed back, with the same `checkCode` and `spendCheck` as phone sign-in. A phone whose account has a confirmed email signs in only, and the Google ID goes on only through `attachGoogle`, behind an emailed proof (account-safety.md). A phone held by nobody makes the account then, through the invite gate, and only that fires the signup alert and conversions. "I'm new" without a phone is refused for a Tex arrival (`from=tex`). With the flag unset the routes answer 404 and the provider refuses. Set to `no-google`, the one sign-in page is on and Google is not, whatever Google client the deployment holds (Dev, 2026-12-24). `__tests__/oneSignIn.test.ts` and `oneSignInPhone.test.ts` fail if any of these stop holding.

**A name picked at sign-in is followed by the storage step (2026-12-29).** The one sign-in claims the `@handle` itself, and claiming it makes a workspace with nowhere to keep notes. Only `/welcome` starts that storage, so the name step lands on `/welcome?resume=new` (with `next` when a link brought them) and never straight on `next`: going straight to Tex left the workspace without storage, and the gateway refuses the Tex page then (`storage_unavailable`). A first run ends in the console, not on Tex, because Tex is refused until the new storage has been checked. The bare Tex page hands an owner with no storage at all to the console's front door, which finishes the setup (`onboarding/resume.ts`), once a sign-in, and only when that door would really ask; a deeper Tex link, or an answer still loading or failed, moves nobody. `__tests__/oneSignIn.test.ts` and `texPageAddress.test.ts` fail if either is undone.

## A shared workspace opened to an email domain

Decided by the owner, 2026-10-09 (boards s3/s4). An owner of a **shared** workspace can open it to everyone at an email domain, such as `choir-org.example`, from Settings › Sharing › Your organization. Somebody with a confirmed address there joins when they open a link to the workspace, either with their main email or with one added on Account settings. They join with the role the owner picked, which is Can read by default. The invite-only gate lets that address in. When they stop signing in with any address at the domain, they leave (`viaDomain` on the membership).

This is membership, never publication, so non-negotiable #5 holds. Every joiner is a named account whose mailbox was proven by a code, and the owner sees each one in People and can remove them. Three rules keep the set honest:
- An owner can add only a domain they sign in with themselves.
- A personal mail service (`gmail.com` and the rest of `lib/emailDomains.ts`) is never a domain, because anybody can get an address there, and opening a workspace to one would publish it.
- A personal workspace is never opened.

To anybody outside the domain, the join answers exactly as a missing workspace does. The switch stops new joins and leaves the people already in.

Dropping the "owner must sign in with it" rule would let anybody open a workspace to a domain they do not belong to. Allowing personal mail domains would turn a workspace into a public one. `__tests__/workspaceDomains.test.ts` fails on either, on a join that ignores the switch, and on an email removal that does not mean leaving.

### Signing up from a domain-shared note

Decided by the owner, 2026-10-16. Somebody who is not signed in opens a shared note whose workspace is open to their email domain. They are asked to sign in with that domain, and if they have no account, one is made for them. Three rules make that work.

- **Admission by domain.** An address at a domain with an enabled row on a live, shared workspace is let in (`lib/waitlist.ts`, `domainIsOpenToShared`). A switched-off row, a row on a personal workspace, a row whose workspace was deleted, a personal mail service, and a look-alike (`sub.` the domain, or the domain followed by `.evil.com`) admit nobody. The read is bounded at 100 rows per domain. Dropping the shared-workspace check would let a personal workspace's row admit people; dropping the personal-mail refusal would let anybody with a Gmail address in through any workspace that once had such a row. `__tests__/workspaceDomainAdmission.test.ts` fails on each.
- **One address, thirty minutes, no proof.** For thirty minutes after an account is made, while it holds exactly one confirmed address (its sign-in one, nothing attached), it may add a personal address without a code sent to the first (`lib/freshSignup.ts`, `requireProofToAddEmail`). The person who just signed up with a work address may not be able to read that mailbox later, so the code would strand them. A second address, or any older account, needs the usual proof. Widening the rule to two addresses, or past the window, would let a stolen session attach an address without proof. `__tests__/signInEmailsFreshSignup.test.ts` covers the window, the second address, and the pure rule; `__tests__/emailProof.test.ts` ages its account past the window so it still tests the guard.
- **Setup names the person and makes their own workspace.** A person who joined through a domain and owns no personal workspace is asked for a name once (`mySetup` and `finishSetup` in `functions/accountSetup.ts`). The slug comes from the name through the same availability check the name picker uses, so a reserved word such as `admin` is never claimed; a taken slug gets `-2`, `-3` and so on, then a random suffix. Finishing again returns the workspace already made, without creating another. Skipping the availability check would hand out a mailbox-role name, which `lib/names.ts` exists to stop; dropping the idempotency would give a retry a second personal workspace. `__tests__/accountSetup/accountSetup.test.ts` and `accountSetupNames.test.ts` cover both.

The app's version of that setup also asks for a confirmed phone and a confirmed personal email before Continue is offered (`features/auth/AccountSetupScreen.tsx`, rules in `accountSetupModel.ts`). `finishSetup` itself checks only the name, so today that requirement lives in the app: a client that calls `finishSetup` directly skips it. `__tests__/accountSetupScreen.test.ts` fails if Continue ignores the phone or the email. Whether the server should refuse without both is open.


## Directory sample account (2026-11-04)

Public connector review uses a dedicated principal and a provider of its own
that takes only a code staff issue for it: single-use, expiring and
attempt-limited (no fixed code since 2026-11-11; see
[invitations-and-signin](./identity-and-access/invitations-and-signin.md)). The existing App Store and Google review
identities remain independent. Like the original directory principal, this
account cannot join other workspaces, accept outside grants, attach another
sign-in address or hold a Google connection. It receives ordinary workspace
permissions, never the production test account privileges. Issued-code and reach
tests prove these boundaries.

### A username changes twice, and the old one stays yours

See [A username changes twice, and the old one stays yours](./identity-and-access/username-changes.md).

### Dev sign-in on previews and staging: Cloudflare Access, then a persona code

See [Dev sign-in on previews and staging](./identity-and-access/dev-sign-in.md).

### A bot mails past its manager only as an escalation

See [A bot mails past its manager only as an escalation](./identity-and-access/mail-reach.md).

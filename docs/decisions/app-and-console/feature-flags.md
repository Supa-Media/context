# Feature flags: one id per feature, who has it chosen in the console

## Each unfinished feature has its own flag, and every flag expires (2026-11-08)

Decided by the owner, 2026-11-08: *"instead of just making a 'isDogfood' flag,
i'd prefer if each feature had a unique Id or something and then in the staff
dashboard allow me to add or remove users to a feature list, Id like for this
to add almost no latency at all"*, then *"would need a way to enable a feature
for a group of users that I know i would be consistently testing with"* and
*"put expiration dates on flags, either remove the feature or launch it"*. The
design was approved as drawn, with its three defaults (a group chat counts the
sender's flags; groups as well as people; Context first, the generic parts to
supa-framework later).

- **The ids live in code**, in `packages/shared/src/flags.cjs`, read by the
  control plane, the gateway and the app. An id is `area.name` in lower-case
  words joined by hyphens, and is never reused.
- **Who has a flag lives in Convex**: `featureFlags` (its mode: `off`,
  `people`, `everyone`; a missing row is off), `featureFlagPeople` (people by
  name), `testerGroups` and `testerGroupPeople` (saved groups such as Dogfood
  or Friends and family) and `featureFlagGroups` (a group on a flag's list).
  In `people` mode a flag is on for the people named and everyone in a group
  on its list. The lists never go in the repository: it is public, and who is
  testing what is theirs.
- **Staff manage it in the console's Features tab**
  (`functions/featureFlags.ts`, `apps/mobile/features/admin/FeaturesSection.tsx`):
  staff only (`requireAdmin`, so the second factor applies), every change in
  the admin audit trail. Ids with rows but no flag in code are listed under
  "Launched or removed" with a Clear button.
- **Every flag expires.** `expires` is at most 90 days after `added`
  (`MAX_FLAG_DAYS`), the console shows the countdown and turns it amber in the
  last 14 days, and once it passes `flagProblems` names the flag and
  `apps/convex/__tests__/featureFlags.test.ts` fails, so CI is red until a pull
  request launches the feature (deletes the flag, keeps the code) or removes
  it. Editing `expires` later is held to the same 90 days from `added`.
- **Off is the answer for anything unsure**: an id not in code, no row, a
  person not on the list, nobody signed in.
- **A flag only turns code on.** It never widens what anyone can see; the
  privacy engine does not read flags.

Reading one, with no call of its own anywhere:

- **Gateway, and Tex through its door**: `flagOn(session, id)` (`apps/mcp/src/flags.js`). Every
  session carries its acting person's set as `session.flags`. Their person
  object, which already answers every request's session, keeps the set
  (`workspaceStore/personFlags.js`) and `sessionFor` adds it; a person their
  object does not answer for yet gets it from `/gateway/session`, in the same
  read (`controlPlane.resolveGatewaySession`). Durable Objects never read
  flags themselves: the gateway passes the answer with the call that needs it.
- **The set reaches the object** (`apps/convex/functions/flagObjects.ts`): each
  change staff make is pushed at once to the people it touches (one person, a
  group's members, a flag's list, or everyone when a flag goes to or from
  `everyone`), and an hourly reconcile writes again wherever the set moved
  since the last push (`flagsPushed` on the homes row), which catches a lost
  push, a newly switched person, a new account and a flag launched or removed
  in code.
- **The app**: `useFlag(id)` (`apps/mobile/features/flags/useFlag.ts`), one
  shared live query (`functions/featureFlags:myFlags`), so a change arrives by
  itself. Off until its first answer; no earlier answer is kept on the device,
  so a set never outlives the account it was read for.
- **The control plane**: `flagOnFor(ctx, userId, id)`, `peopleWithFlag(ctx,
  id)` and `flagsFor(ctx, userId)` in `apps/convex/functions/lib/featureFlags.ts`.
- **A group chat** counts the flags of the person who sent the text. Its turn's
  session is the chat's own grant, so Tex looks the sender up through the door
  for any flag it checks; until it does, a group turn's session carries the
  grant's person's set.
- **CI checks every id the code reads**: a `flagOn`, `useFlag`, `flagOnFor`,
  `peopleWithFlag` or `flagMode` naming an id not in the list fails
  `featureFlags.test.ts`, since such a check would silently never run.

**What replacing it costs.** A single "dogfood" switch is what the owner
turned down: it cannot open one feature to one tester. Dropping the expiry
check lets flags pile up, which is what the old Features tab did with vault
key use, left switched on for everyone long after it needed a switch.

## Vault key use is launched, and the old switches are gone (2026-11-08)

The owner, 2026-11-08: *"let's clean up the vault flag, it's been on for
ages"*. Every session's store now carries `vaultProxy`
(`apps/mcp/src/sessionStore.js`), `/gateway/binding` no longer carries a
`features` sibling, and `functions/featureSwitches.ts` is deleted. That old
switch also took up to about four minutes to apply, because it rode in the
storage binding the workspace object keeps (`FRESH_MS`) and a switch did not
clear it. Its `featureSwitches` table was emptied in both deployments on
2026-11-08 and its definition removed, together with auto-organize's emptied
`organizerSettings` ([removed-features](./removed-features.md)); a schema push
that drops a table still holding rows is refused, so a retired table is
emptied first and its definition deleted after. The check:
`apps/mcp/test/vaultLaunched.test.mjs`.

## A flag can be on for staff in code, the console's row still wins (2026-11-29)

The owner, 2026-11-29: *"the saves flag: launch PR for staff now"*. Flags are
not flipped in the console any more; a launch is a pull request. The first
step of one is `staff: true` on the flag in `flags.cjs`: the flag is on for
staff (the verified `ADMIN_EMAILS` addresses, `userIsStaff`) when it has no
row or its row is in `people` mode. The console's row still wins: `people`
and `everyone` widen it as before, and a row set to `off` turns it off for
staff too, the rollback short of a revert. Staff are on no list, so a mode
change on such a flag is pushed to everyone, at once
(`apps/convex/__tests__/flagObjects.test.ts`). The second step, after staff has
run clean, is the pull request that launches it for everyone. Only
`flagsFor` and `flagOnFor` add staff; `peopleWithFlag` does not, and serves
`mail.in-notes`, which has no staff default. The first two flags launched
this way are `files.app-saves-in-objects` and `files.app-reads-in-objects`; the reads flag
launched to everyone and was deleted on 2026-12-02
([app-reads-through-gateway](../storage-and-credentials/app-reads-through-gateway.md)), and the saves flag on
2026-12-07 ([app-saves-through-gateway](../storage-and-credentials/app-saves-through-gateway.md)). The trash list
(`files.app-trash-list-in-objects`) and Shared with me
(`shares.shared-with-me-in-objects`) followed for staff on 2026-12-06, the off-Convex
launch dates Steve Jobs agreed (staff first, then everyone); the trash list
launched to everyone and was deleted on 2026-12-09. Share cards
(`files.share-cards-in-objects`), granted notes (`shares.granted-in-objects`, removed unused in SUPA-369)
and visibility (`notes.app-visibility-in-objects`) went on for staff the same
day: the staff step that has to come before Convex's tree copy stops.

**What replacing it costs.** Turning staff on by console rows puts the
launch outside review and outside a revert. The check:
`apps/convex/__tests__/featureFlags.test.ts` ("a flag on for staff in code").

Since 2026-12-24 one thing comes before the console's row, for the two check-in flags only: the off switch
[below](#the-two-check-in-flags-have-an-off-switch-a-bot-can-press-2026-12-24).

## Default on for everyone and 7-day expiry (2026-12-17)

The owner decided on 2026-12-17 (SUPA-249) that new behavior ships **on for everyone by default** (`defaultOn: true` in `packages/shared/src/texShared/flags.cjs`) behind a flag kept strictly as an instant rollback switch (setting the flag's console row to `off` overrides `defaultOn: true` with no deploy). Every flag must be cleaned up within **7 days** (`MAX_FLAG_DAYS = 7` — either launch it by deleting the flag and keeping the code, or remove the feature), unless the owner explicitly asked for a `longLived: true` flag.

## The two check-in flags have an off switch a bot can press (2026-12-24)

`mcp.orient-one-trip-check` and `mcp.orient-check-once` change how bots check in, including the bots that would revert
them. A revert waits for a deploy and then the hourly reconcile, so Torvalds and Bug Basher asked for a faster way back
before either goes on for staff (SUPA-322, [PR #1724](https://github.com/Supa-Media/context/pull/1724)).

`check-in-flags-off.yml`, started by hand from main, puts the time in the flag's own Convex setting
(`CHECK_IN_FLAGS_OFF_ONE_TRIP` or `CHECK_IN_FLAGS_OFF_CHECK_ONCE`). `functions/lib/featureFlags.ts` reads that before the
console's row and the code, so the flag is off for everyone. The workflow then writes every person's set again with the
reconcile that already runs hourly (`all: true`), and passes only once one whole walk has written everybody and failed
nobody. It does not trust the record of earlier writes: a write whose answer was lost is in the person's object and not
in that record. `clear` removes the setting. On production it needs a review on #1724 whose whole text is
"Approved to clear" and the flag's id, from our bots or somebody GitHub lists as owner, member or collaborator, on
#1724's newest commit and made after the off. GitHub can list an admin as a contributor, and then the admin's own
approval does not count, which only leaves the flag off. Any later review that is not an approval stops it, whoever
wrote it, until a new approval follows. Bots share one GitHub login, so that is a record and not a lock, and it does not
see comments or mail.

- It can only turn off, and only these two. Clearing gives back what the code and the console's row say, so an Off set
  by a person in the console still holds.
- No Convex table, field or function was added ([convex-auth-only](../storage-and-credentials/convex-auth-only.md)), so
  there is no line in the admin audit trail. The workflow run is the record of what was switched and when, and the bot that
  started it adds a line with the run's link to SUPA-322.
- It goes when the flags go: a test fails if it names a flag that is no longer in the list.

**What replacing it costs.** Without it a fault in the check-in can stop the bots that would undo it. The checks:
`scripts/check-in-flags-off.test.mjs` and `apps/convex/__tests__/flagObjects.test.ts` ("the check-in off switch").

## An AI connection staff allowed can set a flag (2026-12-25)

Dev2, 2026-12-25, on learning that a default in code takes a merge and a deploy: *"why isnt this a live switch as
well?"*, then *"ok, build that, get it done please"*. Flags were live, but only as buttons in the staff console, which
an agent cannot press. `manage { action: "flags" }` (`apps/mcp/src/tools/featureFlags.js`, `POST /gateway/flags`) lists
them and sets one, through the same code as the console's buttons (`lib/featureFlagModes.ts`), so it reaches people in
seconds. This changes the 2026-11-29 rule that a flag moves only by pull request; a flag's default is still code.

A connected AI also reads mail and web pages, and what it reads can tell it to change a flag. So
(`apps/convex/functions/lib/flagConnections.ts`):

- **The person allows the connection first**, once, with Allow on the console's Flags page, behind its second factor.
  No tool can do it. The yes is a field on that connection's own grant (`maySetFlags`): it covers no other connection,
  ends when that one is disconnected, and is asked for again if the app reconnects as a new one. Only the connection's
  own person allows it; any staff member can stop it.
- **The control plane decides on every call**, from the token alone: the person is staff now, the token is the
  connection's own, and the client is an outside AI app. A helper's pass, a computer run's, a bot's run, Tex and the app
  are refused, whatever mark they carry.
- **One flag in the code's list, and only its mode.** Tester lists and groups stay in the console.
- **Never a `guarded` flag**, in either direction: one that changes who can reach something, where access rules are
  read, what money pays, or something setting it back does not undo (`files.tree-copy-stopped` skips changes nothing
  replays). A person sets those with the console's buttons, which are as live. A new flag is marked `guarded: true`, or
  added to the test's list of flags somebody looked at; the test fails until it is one or the other (Bug Basher's
  review, 2026-12-25).
- **Tex's flag path** ([live flags](https://github.com/Supa-Media/tex/blob/main/docs/decisions/texting-assistant/live-flags.md)):
  more people getting a flag needs `read`, a note in @supa or an Actions run; everyone also needs a staff member to
  have had it two hours, so a list with nobody on staff never counts; `override: "<who>: <why>"` skips both and is kept.
  Fewer people needs nothing. Back to a default that is wider needs the `read` and no hours, since somebody turned it
  down. The console's own buttons keep no such path, as before.
- **Every change is in the staff trail** with the person, the connection's name and grant, what it was, and why. The
  Flags page shows the newest 20 and undoes a flag's last change while the flag still reads it. The mutation asks that
  again, by the change's id, so a page that is behind can't overwrite somebody else's newer change.
- **The page lists every connection that may set flags**, read by the yes itself (`by_may_set_flags`), whoever's it is
  and however many old connections there are, so there is always a Stop. A yes ends when its person leaves staff.

A bot that works through a person's own connection (`bind_bot`) is that connection: allowing it lets the bot set flags
too. Only a bot's run on its own pass is refused as a bot.

What it does not stop: an allowed connection fooled by something it read can still turn a flag off, or name an
override. That is why allowing is per connection, the change is recorded, and Undo and Stop are on one page. An app
names itself, so the page also says when each connection was made and last used.

It added one route and two functions to Convex, where the flags already are, and no table: Dev2 chose "Yes, add it" on
2026-12-25 ([convex-auth-only](../storage-and-credentials/convex-auth-only.md)). They leave with the flags.

**What replacing it costs.** One yes for the whole account would let every connected app, and any page one of them
reads, change the product for everyone. The checks: `apps/convex/__tests__/flagConnections.test.ts` and
`apps/mcp/test/featureFlagsTool.test.mjs`.

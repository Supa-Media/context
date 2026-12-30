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
- **Every flag expires.** `added` is the UTC day the flag first lands on main (the merge date, not the day its pull request opened). `expires` is at most 90 days after `added`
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

## Default on for everyone and 7-day expiry (2026-12-17)

The owner decided on 2026-12-17 (SUPA-249) that new behavior ships **on for everyone by default** (`defaultOn: true` in `packages/shared/src/texShared/flags.cjs`) behind a flag kept strictly as an instant rollback switch (setting the flag's console row to `off` overrides `defaultOn: true` with no deploy). Every flag must be cleaned up within **7 days** (`MAX_FLAG_DAYS = 7` — either launch it by deleting the flag and keeping the code, or remove the feature), unless the owner explicitly asked for a `longLived: true` flag.

## The check-in flags' off switch is gone (2026-12-26)

From 2026-12-24 `mcp.orient-one-trip-check` and `mcp.orient-check-once` had an off switch a workflow could press
(`check-in-flags-off.yml`), for a faster way back than a revert. Both flags were removed with their code instead of
launched (SUPA-483, `projects/flags-due-dec-31`), so the workflow, its script and the two
`CHECK_IN_FLAGS_OFF_*` Convex settings it wrote went with them. Nothing reads those settings now. What stayed: a
reconcile counts a person whose object did not take the write as failed, and does not record it
(`apps/convex/__tests__/flagObjects.test.ts`).

## Staff flag permissions through MCP (2026-12-28)

The owner asked for the same flag controls through MCP and the staff console (SUPA-508 and SUPA-510).
This supersedes the separate Allow step and rollout delays introduced on December 25. The flag's
default still lives in code. Both interfaces change its saved mode through `applyFlagSetting`.

A staff member can ask their connected AI to call `manage { action: "flags" }` to list flags or pass
`flag` and `to` to set one to off, testers, everyone or default. A direct change to everyone takes
effect immediately. The reason, evidence link and legacy override are optional audit details.
Tester lists and groups remain in the console. Tex manages its own flags separately.

- The control plane verifies current staff status, membership, client registration and token on every request.
  Listing needs read access. Setting also needs effective write access. This applies to existing and new
  external connections. A helper pass, machine job, bot runner, Tex or the Context app cannot use this route.
- The Flags page lists the staff member's own writable AI connections. Stop blocks a connection immediately.
  Only its owner can restore it through the staff console. Staff can also stop explicitly approved connections
  listed for other accounts. Old Stops only cleared the approval field, so the first check consults the staff
  history for that grant, including changes outside the recent undo list. If more than 1,000 audit
  entries cover an old unmarked grant, access stays stopped until its owner restores it. The console
  and gateway use the same per-grant cutoff. Newly issued grants carry the decision directly.
- Sensitive flags remain labeled because changing a mode back cannot undo every effect. For example,
  `files.tree-copy-stopped` skips changes that nothing replays. Keep marking these flags in the registry.
- The record includes the staff account, connection, grant and old and new modes. Undo checks the last change
  and current value again on the server. The page shows the most recent 20 changes.

**Tradeoff.** Any existing writable AI app connected by staff can now change a flag for everyone, including
a bot bound to that same connection. The tool tells agents to take instructions only from the person.
A malicious message could still fool an agent. Stop and disconnect remain available to staff.

**Rollback.** To reinstate opt-in, require an explicit `maySetFlags` mark in the gateway mutation
and console listing. Retain the optional `flagChangesStopped` field and keep writing both fields
on Stop and Allow. Removing a field already stored on grants would fail schema validation.
These decisions stay in the control plane and do not change the connection that a person object holds.

The original gateway route and two functions stay with the flags until the control plane moves
([convex-auth-only](../storage-and-credentials/convex-auth-only.md)). The tests are
`apps/convex/__tests__/flagConnections.test.ts` and `apps/mcp/test/featureFlagsTool.test.mjs`.

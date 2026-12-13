# Rule A: a group chat may do what everyone in it may do (2026-12-11)

Sayo set the rule through Billy (2026-12-11, 1:07 PM ET). Seyi signed it through Grok Bot (11:03 PM ET, "rule A, Sayo's rule"; "include shared personal notes now"). Steve Jobs approved the scope (project SUPA-209, `tex-privacy-model`).

## The rule

- **Read:** Tex may read a note in a group chat when every person in the chat can open it.
- **Edit:** Tex may change it when every person can open it and the person asking can edit it. Otherwise the write is refused with the internal code `view_only`. No text a person sees says "unauthorized". Tex says "You can view it but not edit it".
- **Mixed room:** a note the room can't open answers the same as a missing note. The refusal carries `askerCanOpen: true` only when the asker alone could open it, so Tex may offer 1:1 without naming the note.
- **Personal workspaces:** a personal note opens only when a named share reaches every person in the chat. An unshared personal note stays hidden.

## What it replaces

- The team-tier cap on group grants (`lib/textGroupReach.ts`: "the grant never holds `context:private`"). Under rule A each person in the chat carries their own tier: `private` only for an owner of that workspace, `team` otherwise.
- That part of P-8 (2026-11-30) which kept every personal note out of a chat. Unshared personal notes stay hidden.
- The room ceiling (Dev2, 2026-11-28) stays. Rule A is its honest form: the chat gets what every person in it can see, worked out per note rather than by one tier and one role.

## How it's enforced

- Behind `CONTEXT_GROUP_RULE_A` in the Convex env. It takes `on`, `off` or a list of handles, the same shape as `CONTEXT_BATCH_READS`. Unset, it's on for staging and isolated previews only and off in production, as `TEX_NAME_FIRST_SETUP` is. No deploy pushes it; a person sets it in production by hand.
- The control plane (`liveReach`) gives each reached workspace a per-person list `{ userId, role, tier, grantedNames }`, re-read from membership and `grantedNamesFor` on every call, with nothing cached. A chat with a guest who has no account keeps today's rule, since a guest has no standing to check a note against.
- The gateway checks `canSee` for every person in that list, and all of them must pass. That check sits at one point, `apps/mcp/src/session.js` `roomReading`, which sets the session's tier, names and role to the room's. It is not a new `...Check` or `...Gate` function and doesn't touch the call sites. The gateway has no flag of its own: it acts only on rows that carry people, which the control plane sends only with the flag on.
- One tier and one name set give the exact all-must-pass answer: `private` only when every person is an owner and the grant reads private; row tokens (`#...`) only when every person holds them; other names only when every `team`-tier person holds them (an owner opens those by tier). A row token on a note that isn't sealed is held to every person too, which can only hide more.
- Writes take the asker's own role (the grant's person); an asker missing from the room reads as a `member`.
- Disclosure is unchanged: opening a note for the group turn doesn't license copying private-origin facts into group memory ([[products/tex/privacy-model]]).

## Rollback

Unset `CONTEXT_GROUP_RULE_A` (it's off by default), then revert the pull request. The revert also restores the team-tier cap and the old P-8 text.

Tests: `apps/convex/__tests__/textGroupRuleA.test.ts` (control-plane half) and `apps/mcp/test/groupRuleARoom.test.mjs` (gateway half, five made-up-workspace isolation tests).

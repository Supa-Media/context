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

- On for every chat, with no switch. It shipped behind the feature flag `tex.group-rule-a` (on by default from 2026-12-22, SUPA-209), which was launched and deleted under Seyi's Dec 17 flag policy (every flag is gone within 7 days). The `CONTEXT_GROUP_RULE_A` Convex env before it is not read either.
- The control plane (`liveReach`) gives each reached workspace a per-person list `{ userId, role, tier, grantedNames }`, re-read from membership and `grantedNamesFor` on every call, with nothing cached. A chat with a guest who has no account keeps today's rule, since a guest has no standing to check a note against.
- The gateway checks `canSee` for every person in that list, and all of them must pass. That check sits at one point, `apps/mcp/src/session.js` `roomReading`, which sets the session's tier, names and role to the room's. It is not a new `...Check` or `...Gate` function and doesn't touch the call sites. The gateway has no flag of its own: it acts only on rows that carry people, which the control plane leaves out for a chat with a guest who has no account.
- **The room is the whole chat.** An ask runs on the asker's own grant, whose readers are the asker alone, so the control plane judges people against the chat's own row (`textGroups.reachPeople` / `reachGuests`), never the grant's readers. Someone in the chat who isn't a member of a workspace leaves that row on today's rule.
- One tier and one name set give the exact all-must-pass answer: `private` exactly when every person is an owner; row tokens (`#...`) only when every person holds them; other names only when every `team`-tier person holds them (an owner opens those by tier). An owner is handed the row tokens the others hold outside sealed folders (`ownerRoomNames`): an owner opens those notes at `private` anyway, so this gives them nothing, and it lets a note shared by name with everyone else open. Inside a sealed folder an owner opens only the tokens they hold, so none is added there.
- **The team-tier cap is lifted for an all-owner room only.** Group grants are still minted without `context:private`; `roomReading` reads such a room at `private` while the session's scopes never gain `context:private`, so whatever asks for that scope itself (the person's texts backup, `readsPrivateAnywhere`) stays shut. Owner-only tools that judge by the read tier (`scope === "private"`) open in such a room, as they would for any of its owners 1:1.
- Writes take the asker's own role (the grant's person); an asker missing from the room reads as a `member`. A change the asker's role can't make is refused as `view_only` with the words "You can view it but not edit it" (`apps/mcp/src/tools/roomRefusal.js`). A named edit share still needs every person's edit token, which can only refuse more.
- `askerCanOpen`: a read the room can't open still answers "not found"; when the asker alone could open it (their own tier and names, and the note is there), the refusal adds `askerCanOpen: true` and never the note's name.
- **Personal workspaces:** only the asker's own, on their own ask. The room there is the asker (its owner) and everyone else as an outsider holding only what a row names them on (`guestViewOf`). It reads at `team` with the guest marker, so only a note shared by name with every other person opens, and it is never written.
- **What Tex is told:** each shared row carries `roomRoles: [{ person, role }]` (a display name, never an address or number) and `askerRole` for Tex's RIGHT NOW line. `tex_session` drops `people`, so another person's names never leave Context.
- Disclosure is unchanged: opening a note for the group turn doesn't license copying private-origin facts into group memory ([[products/tex/privacy-model]]).

## Rollback

Revert the pull request that launched the flag, and give the restored flag a new `added` and `expires` date in that same revert (its old dates fail `featureFlags.test.ts`). Once that is deployed, the console's `off` turns rule A off. There is no switch that works without a deploy.

Tests: `apps/convex/__tests__/textGroupRuleA.test.ts` (control-plane half), `apps/mcp/test/groupRuleARoom.test.mjs` (gateway half, five made-up-workspace isolation tests) and `apps/mcp/test/groupRuleARefusals.test.mjs` (`view_only`, `askerCanOpen`, the cap lift, personal named shares, `roomRoles`).

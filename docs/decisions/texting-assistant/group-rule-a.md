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

- Behind the unified feature flag `tex.group-rule-a` (`packages/shared/src/texShared/flags.cjs`, `defaultOn: true`), on for everyone with no console row, production included. It moved off the `CONTEXT_GROUP_RULE_A` Convex env, which nothing reads any more (Seyi's decision relayed by Linus, 2026-12-22, SUPA-209; Seyi's Dec 17 flag policy). The console's Features tab is the switch: `off` is the instant rollback everywhere; `people` keeps it for a list, and then a chat gets rule A only when every person in it is on the list (`lib/textGroupReach.ts` `groupRuleAOn`). The env's old per-workspace list has no equivalent.
- The control plane (`liveReach`) gives each reached workspace a per-person list `{ userId, role, tier, grantedNames }`, re-read from membership and `grantedNamesFor` on every call, with nothing cached. What a row shared by name gives each person is the workspace object's own answer, asked as the store opens (`ws.open` with `room`, `workspaceStore/rowNames.js` `heldByEach`, `store/heldNames.js` `takeRoom`; 2026-12-31): the control plane's copy of those rows stopped on Dec 26, so a note shared with the whole chat since then stayed shut, and one somebody was taken off since then stayed open. Nothing opens where the object says one of the people left, is no longer an owner where they were read as one, or, for the asker, may no longer write. Tests: `apps/mcp/test/heldNames.test.mjs`. A chat with a guest who has no account keeps today's rule, since a guest has no standing to check a note against.
- The gateway checks `canSee` for every person in that list, and all of them must pass. That check sits at one point, `apps/mcp/src/session.js` `roomReading`, which sets the session's tier, names and role to the room's. It is not a new `...Check` or `...Gate` function and doesn't touch the call sites. The gateway has no flag of its own: it acts only on rows that carry people, which the control plane sends only with the flag on.
- **The room is the whole chat.** An ask runs on the asker's own grant, whose readers are the asker alone, so the control plane judges people against the chat's own row (`textGroups.reachPeople` / `reachGuests`), never the grant's readers. Someone in the chat who isn't a member of a workspace leaves that row on today's rule.
- One tier and one name set give the exact all-must-pass answer: `private` exactly when every person is an owner; row tokens (`#...`) only when every person holds them; other names only when every `team`-tier person holds them (an owner opens those by tier). An owner is handed the row tokens the others hold outside a chat's home (`workspaceStore/rowNames.js` `heldByEach`): an owner opens those notes at `private` anyway, so this gives them nothing, and it lets a note shared by name with everyone else open. Inside a sealed folder an owner opens only the tokens they hold, so none is added there.
- **The team-tier cap is lifted for an all-owner room only.** Group grants are still minted without `context:private`; `roomReading` reads such a room at `private` while the session's scopes never gain `context:private`, so whatever asks for that scope itself (the person's texts backup, `readsPrivateAnywhere`) stays shut. Owner-only tools that judge by the read tier (`scope === "private"`) open in such a room, as they would for any of its owners 1:1.
- Writes take the asker's own role (the grant's person); an asker missing from the room reads as a `member`. A change the asker's role can't make is refused as `view_only` with the words "You can view it but not edit it" (`apps/mcp/src/tools/roomRefusal.js`). A named edit share still needs every person's edit token, which can only refuse more.
- `askerCanOpen`: a read the room can't open still answers "not found"; when the asker alone could open it (their own tier and names, and the note is there), the refusal adds `askerCanOpen: true` and never the note's name.
- **Personal workspaces:** only the asker's own, on their own ask. The room there is the asker (its owner) and everyone else as an outsider with no name there (`personalRoomOf`; since 2026-12-26 nobody's was sent, because the rows they came from had stopped, and the code that read them went on 2026-12-31). It reads at `team` with the guest marker, so only a note shared by name with every other person opens, and it is never written.
- **What Tex is told:** each shared row carries `roomRoles: [{ person, role }]` (a display name, never an address or number) and `askerRole` for Tex's RIGHT NOW line. `tex_session` drops `people`, so another person's names never leave Context.
- Disclosure is unchanged: opening a note for the group turn doesn't license copying private-origin facts into group memory ([[products/tex/privacy-model]]).

## Rollback

Set `tex.group-rule-a` to `off` in the console's Features tab (the kill-switch; deleting the row leaves rule A on), then revert the pull request if needed. The revert also restores the team-tier cap and the old P-8 text.

Tests: `apps/convex/__tests__/textGroupRuleA.test.ts` (control-plane half), `apps/mcp/test/groupRuleARoom.test.mjs` (gateway half, five made-up-workspace isolation tests) and `apps/mcp/test/groupRuleARefusals.test.mjs` (`view_only`, `askerCanOpen`, the cap lift, personal named shares, `roomRoles`).

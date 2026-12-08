# Tex is a separate service and reaches Context through its door

Decided by the owner, 2026-11-28.

## What

Tex runs as a Worker of its own, built and deployed from its own private repository. Context is the MCP server, and Tex is an MCP client of it like any other. It reaches notes, the calendar, mail and the rest only through MCP, acting as the person under their grant, with the same tools and the same privacy check as the app and every AI client. Tex's memory is notes in the person's workspace.

Outside MCP there are only three small calls: finding whose grant a phone number is, a vault fill that never lets a credential leave Context, and the app or a timer reaching Tex.

What stays in Context, because the non-negotiables put it there:

- A person's Tex tables stay in their personal workspace object, and a group chat's sealed home stays where it is. Tex reads and writes them over MCP.
- Vault credentials are decrypted only in the gateway. Tex asks for a fill and never holds the sealed store.
- A step nobody can take back (an email, a handle claim, a vault key's first use) still waits for a yes the gateway checks, never the model.

Tex gets no power the person could not use through MCP, apart from the three calls above.

## The door

Tex's calls arrive at `texMcpDoor`, which resolves the person's grant token exactly as `/mcp` does and runs the call through the same dispatcher. Tex reaches it over a service binding to a named entrypoint with no public URL. The binding is half the check and the token is the other half. There is no shared token and no secret of the binding's own (non-negotiable 4).

The door enforces Context's rules, whatever Tex asks:

- **The words are Context's.** The person's words for a turn are written once, before the turn's first call. Context keeps them only when the sender's phone belongs to the grant's own person (or, in a group, to a person the chat's newest tag was minted for). Every call of the turn is judged on exactly those words, so the model cannot name the words it is judged by.
- **The egress ledger stays in Context.** What a turn read from outside, and the asks and offers it raised, are kept in the person's own object for the turn, bound to the grant that first named it. Tex sends none of it.
- **The texting token is Context's.** The fifteen-minute token Tex acts with is minted by the gateway when the person's object opens a text's session, never by Tex.
- **Console grants are read-only.** A console grant's call is refused unless the tool is a read. The check is by name, before routing.
- **A Lab test chat's turn only reads (2026-12-01).** Test chats run in Tex's Worker on the developer's own grant, and Tex's Worker answers their writes in the test chat. A call or batch marked `_meta.testChat: true` is refused every write at the door, on any grant, and of Tex's actions it may make only the reads its turn needs: `tex_web`, `tex_session`, `tex_turn` `open`, `tex_notes` `team_can_see` and `tree_jobs`, and `tex_desk` `read`. The mark can only narrow, so it needs no proof of who sent it. Undoing this would let a test turn whose own gate missed a write change the developer's real notes. Held by `apps/mcp/test/texMcpTestChat.test.mjs`.
- **A group chat's home is held to its own.** A chat's grant can't publish, share or change who sees something, and can't reach past its home.
- **Outbound sends come from Context's records.** What a texted turn may send out is set from Context's records, never from the call's arguments.

**Calls of one turn may go together (2026-11-30).** Each door request resolves its token, opens the workspace's storage binding and opens and saves the turn's ledger. A warm text made about 22 of them before its model, each paying all of that, so its calls before the model ran at four to five times their Nov 13 count. Tex's Worker sends the calls it makes in the same tick as one `/tex-mcp/batch` request (`apps/mcp/src/http/texMcpBatch.js`, the contract's `doorBatch.cjs`): one token, one session, one binding, one turn opened and saved after every entry answered. Each entry still meets every gate its single request meets, a connector call is answered `not_batched` and sent alone, and the binding is still opened per request, never kept. Tests: `apps/mcp/test/texMcpBatch.test.mjs`.

**A batch's answers stream as each call finishes (2026-11-30, Billy).** Answered as one JSON body, a batch waited for its slowest call, so a fast call and the step Tex chained on it waited too: group history went from 1.2 s to 2.4 s at p50 after Tex batched. With `params.stream` (contract 0.10.0) the door answers NDJSON, each entry's line as soon as it has answered and what it marked on the turn is kept, then `{ done: true }`. The turn is saved only when what it holds changed, one save at a time, before the answers that depend on it, and an answer whose marks cannot be kept is withheld as a single request's is. Each raised ask goes on the first answer after it was kept, so it reaches Tex once. Without `stream` a batch answers as before, so old callers keep working and there is no flag day. Reverting to one body brings back the slowest-neighbour wait. Tests: `apps/mcp/test/texMcpBatchStream.test.mjs`.

**Staging's writes are stamped and can be undone (2026-12-03, the Tex staging rethink).** Tex's staging Worker binds a second entrypoint, `TexMcpStaging`, the same door in every gate. Every change a call through it records carries `deployment: "tex-staging"` in the workspace's audit trail, in another workspace it routes to and in a group chat's home too. The stamp is set by which entrypoint the binding names, in the staging Worker's own configuration, and never read from a call, so staging cannot leave it off and production cannot be given it. `tex_staging_undo { since }`, a Tex action needing write scope, puts each note staging changed since then back to its newest version from before, through `write_note { restore }`, so every write gate is met and the restore is itself a version. It leaves alone a note anyone else changed since then, lists the notes staging made and the moves and visibility changes it made, and reaches back at most 30 days. Dropping the stamp would make a staging run against real workspaces irreversible except by hand. Tests: `apps/mcp/test/texStagingUndo.test.mjs`.

**Staging's gateway door admits the simulator's group, and no other (Sayo's yes via Billy, 2026-12-06, six conditions).** `GatewayStaging` admits the staging persona's own session and one more kind: a group chat's grant (`context_texts_group`) acting as the persona, whose account the control plane calls the staging test account (`texLivePersona`), for a chat the control plane calls staging-only (`texStagingChat`: its `textGroups` row marked `staging`, every account in it the test account, every number without one a fictional 555-0100 to 555-0199), reaching only that chat's home and the persona's own workspace. The control plane's word is that home itself (its workspace and folder), and the gateway admits only a grant whose one home row, and setup row if any, is exactly that home, so a staging word can't carry another chat's home. The door shuts while the named developer list holds more than two entries (Seyi and Sayo alone), anything unreadable refuses, and each group grant it sees logs one word, admitted or refused, never an id. Dropping any check opens a real group's model turn to staging. Tests: `apps/mcp/test/stagingGroup.test.mjs`, `apps/convex/__tests__/stagingGroupGateway.test.ts`.

**`/mcp` keeps a session ten seconds (2026-12-02, Sayo through Billy, on Architect's conditions).** An AI client's turn makes several `/mcp` requests in a few seconds and each resolved its token with a `/gateway/session` Convex query, a share of the Convex overage. `/mcp` now keeps the session answer, in a copy of its own (`apps/mcp/src/http/mcpSessions.js`, the door's cache with another window): keyed by the token's SHA-256, answers only and never a refusal, the door's `keptSession` allowlist, header tokens the control plane resolves only (a workspace-object token is not a Convex call), for a fixed window of min(10 s, the token's expiry). The binding is never kept: it is opened per request with the token, so the control plane refuses a revoked grant's binding at once; a storage refusal on a kept session drops it and asks for the token again, so the answer is the refusal a request that kept nothing gets. A grant revoked through this gateway is forgotten at once, and a `tools/list` forgets the session whose listing time it changes. A grant revoked elsewhere is taken as a session for at most ten seconds on an isolate that held it; that is the stale window this decision accepts. Logs carry hit and miss counts only. `MCP_SESSIONS=off` resolves every request. Lengthening the window or keeping the binding needs a new decision. Tests: `apps/mcp/test/mcpSessions.test.mjs` (Architect's revocation test is its first two checks).

**What a simplification would cost:** a Tex that reads the bucket or holds a long-lived token becomes a second gateway with none of its tests. A Tex that imports gateway modules skips the checks MCP applies. Tests: `apps/mcp/test/texMcpDoor.test.mjs` (another person's token, no token, a token in the URL and the door's paths asked of the public Worker are each refused); the `forbidden` list in `architecture.config.json` fails CI when Context names Tex's code.

## Tex's own jobs (2026-11-30, 2026-12-01)

Tex keeps when its own jobs are due (the dream, housekeeping, and the check-in with its attention pings), in its own schedule, because the job code is Tex's and this repository is public. Context keeps who may be acted for and the grant: Tex asks `/agent-texts/jobs/grant` when a job is due and `/agent-texts/jobs/end` after it, behind the texting Worker's secret, and Context audits each run. The end of a check-in says whether it texted, so the mailbox states it raised count as told (`texCheckInState`, `lib/texJobGrant.ts`).

The grant and the end name the person by a users id or by their personal workspace id, which stands for that workspace's one owner (Tex's routines know a person by their personal workspace; architect, 2026-12-05). A shared workspace id never names anyone: it gets the same empty answer as an unknown id, so the answer does not say which it was, and the grant's own checks (a live link, not paused) still run on the owner (`resolveGrantUserId`, `functions/texJobGrants.ts`).

Context tells Tex what only Context sees, over `POST /jobs/signal` on Tex's Worker, behind the same secret at `TEX_AGENT_ORIGIN` (`lib/texCheckIn.ts`). New mail in a personal workspace may bring the next look forward. An attention ping is counted and audited here (who may ask, five a day and three emergencies), and Tex answers when it goes. A dream asked for now (`/gateway/dreams/start`) is decided here (owner, linked phone, the meter, once in six hours) and started by Tex's schedule, which answers `running` when one is already due (`lib/dreamNow.ts`). Only an id, a zone and a code cross.

Context's own copies of the schedule (`texDreams`, `texHeartbeats`, `texHousekeeping`, their crons and the `/agent-texts/{dreams,heartbeats,housekeeping}` routes) were removed on 2026-12-01: the code first, then the three tables, once an hourly cron had emptied them (a schema push that drops a table still holding rows is refused). Group chats' own looks stay here (`lib/textGroupLooks.ts`).

**What a simplification would cost:** keeping the schedule here keeps Tex's code in a public repository; letting Tex count attention asks would move a limit no agent may change out of Context. Tests: `apps/convex/__tests__/texJobGrants.test.ts`, `attention.test.ts`, `mailHealth.test.ts`, `texCheckIn.test.ts`, `dreamNow.test.ts`.

## The contract

The shapes Tex and Context share live in `packages/shared/src/texContract`, published as `@supa-media/tex-contract`. Context's gateway imports the workspace source. Tex's repository pins a version.

A change to the door changes the contract in the same pull request and publishes a new version. A contract change must work with the previous release, since the two Workers deploy on their own clocks. `scripts/tex-contract.mjs` in the fast guards fails a change to the contract until its version is bumped.

Each side's `/health` names the contract version it was built with, and never a setting's value. A deploy that needs a version the other side does not yet run waits for that side's `/health` to report it. If the wait times out, the deploy fails and the old version keeps running. It never deploys anyway.

**What a simplification would cost:** a copied contract folder kept in step by a check drifts silently between the two repositories. A shared source with a pinned version is one copy, and the version says what is deployed.

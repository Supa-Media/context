# @supa-media/tex-contract

The contract between [Context](https://github.com/Supa-Media/context) and Tex, the texting assistant. Tex is an MCP client of Context like any other. This package holds what both sides read the same way:

- `texContract/`: the tool names and the catalog snapshot, the wire formats of Context's door, and the six tools' translation.
- `texShared/`: the shared helpers Tex takes with it, such as file kinds, sheets and message anchors.

It is plain CommonJS with no dependencies, and it holds no secrets and no vault code.

## What 0.3.0 replaces

Since 0.3.0 the contract holds everything Context needs from Tex's source, so no Context file imports Tex's code (the clean split, 2026-11-29). In Context, import from `packages/shared/src/texContract/` (`@context/shared/src/texContract/...`); in Tex, from `@supa-media/tex-contract/texContract/...`.

Since 0.3.1:

- `texShared/searchConfig.cjs` (with its `.json` and types) is a copy of `apps/mcp/src/search/config/searchConfig.cjs`.
- `texShared/displayText.cjs` is a copy of `packages/shared/src/displayText.cjs`.
- `parity.test.mjs` keeps both copies equal to their sources, so a search config change in Context is a contract change.
- `texShared/githubOidc.ts` lets each OIDC door take its workflow from Tex's repository's main as well as Context's. It still refuses a token whose repository and workflow disagree (`githubOidc.test.mjs`).

Since 0.4.0:

- `texContract/staffData.cjs` (with its types) holds the calls Context's staff console and Settings → Feedback make of Tex's Worker, through the gateway: `STAFF_DATA_PATH` (`stats`, `spend`, `review_scores`, on the person's own control-plane sign-in, which Tex checks is staff) and `FEEDBACK_SHARING_PATH` (on the console's grant). Tex's figures and each person's sharing yes are Tex's data and leave Context's control plane.

Since 0.5.0:

- `texContract/labLedger.cjs` (with its types) names the Lab's read-only ledger door, `tex_lab_ledger`: one op, `read`, with `owner` (`{ person }` or `{ chat }`) and that owner's own `chat` (`labLedgerChatOf`). It reaches the chats the Lab page shows the developer, their own, their group chats and the ones shared with developers, which `tex_ledger` cannot, and the gateway asks the control plane on the caller's token before it opens one.

Since 0.7.0:

- `texShared/models/promptBudget.cjs` keeps a reserved share for the newest history (`HISTORY_RESERVE`) so a system prompt over the cut no longer drops every earlier turn.

Since 0.8.0:

- `texContract/membersSeal.cjs` (with its types) reads a group chat's members log from its ledger's `members` steps (`membersSnapshot`) and seals what readers outside a turn see (`roomSealOf`, `sealedAnswer`, `sealedThreadIds`). It leaves out anything said while someone in the chat now was away, unless a member released it to them, and strips the plain hashes `from.who` and `people`.

Since 0.9.0:

- `texContract/doorBatch.cjs` (with its types) names the door's batch: `BATCH_PATH` (`/tex-mcp/batch`), `BATCH_METHOD`, `MAX_BATCH_CALLS` (16) and `NOT_BATCHED`. Several calls of one turn go in one request, so the door resolves the token, opens the storage binding and opens and saves the turn once for all of them. Each entry answers `{ result }` or `{ error: { status, code } }`; a call to an outside service answers `not_batched` and goes alone, and a gateway without the path answers 404. Since 0.10.0, `params.stream: true` asks for `STREAM_CONTENT_TYPE` (NDJSON): each entry's `{ at, result }` or `{ at, error }` as soon as it has answered and its marks are kept, then `{ done: true }`. An older gateway answers JSON as before, so read the answer by its content type.

Since 0.16.225 (one kind of bot, SUPA-367), each with its types:

- `texContract/engineChoice.cjs` reads the `system`, `harness`, `runs_on`, `computer` and `only_my_computers` lines of a bot's card or a person's Tex about note into one engine choice (`engineLinesOf`). A null choice keeps today's engine.
- `texContract/turnOwner.cjs` is the record of who owns a turn and what it already did (`turnOwnerOf`, `holdsLease`, `didKey`).
- `texContract/workList.cjs` is a bot's work list (`workListOf`).
- `texStoreWire.cjs` and `texKeys.cjs` know a bot's own store, `bot:<workspaceId>:<botId>`, in the `BOT_STORE` binding.

Since 0.16.226 (a bot's message reaches Tex, SUPA-367), with its types:

- `texContract/botRun.cjs` holds the shapes of `TexRoutines.botRun` (`readBotRunAnswer`), the door's `tex_bot_helper` (`readHelperCall`) `POST /tex-mcp/bot-wake` (`readWakeCall`) and `POST /tex-mcp/bot-lost` (`readLostCall`).

Since 0.16.229 (no computers lent to group chats, SUPA-367):

- `computerTool.cjs` adds `NO_GROUP_LENDING_FLAG` and `computerToolDefinition({ lending })`. `lending: false` is the computers tool without `lend`, `unlend`, `who` and `ask_first`; with no argument it is `COMPUTER_TOOL_DEFINITION`, unchanged.

Since the switch left (SUPA-367, 2026-12-26):

- `computerTool.cjs` no longer has `NO_GROUP_LENDING_FLAG`, `computerToolDefinition` or `MACHINE_THUMB_TOOL`. `COMPUTER_TOOL_DEFINITION` has no `lend`, `who` or `ask_first`; `unlend` stays, to take back a computer lent before.

Since 0.16.231 (the door between a bot and Tex, SUPA-367), each with its types:

- `texContract/botDoor.cjs` names the `tex_bot` action (a bot's settings, one more run's grant, ending a run's own grants) and the `botWork` method Tex answers a bot's work list with.
- `texContract/planModel.cjs` names the path that sends one of Claude Code's model requests on a person's own plan, with the sign-in added by the gateway: its headers, its answers and why there is no plan.

Notes by version stop here. The version is counted from git when the package is published, so no pull request knows its number, and each file says at its top what it holds.

The contract carries facts, never Tex's wording, and Tex's titles, lines and judge questions stay in Tex.

The snapshots are written by `node scripts/tex-contract/snapshot.mjs [--tex <Tex checkout>]`, and `--check` fails when they are stale. When Tex adds a model step or changes what a person can get it to do, it runs the snapshot against its checkout and a Context pull request brings the change in.

## How each side reads it

Context's gateway imports the same files from its own source (`packages/shared/src/`). Tex pins a version of this package. A contract change keeps working with the previous release, and Tex bumps the version when it is ready.

MIT licensed.

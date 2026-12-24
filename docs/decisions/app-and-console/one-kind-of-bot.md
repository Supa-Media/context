# One kind of bot (SUPA-367, Seyi, 2026-12-24)

Tex and the bots a person makes were two systems with two sets of settings. Seyi asked on 2026-12-24 to merge them, and
answered the open questions that afternoon. This note holds what he decided and the shapes both repositories share.
Nothing here runs yet: every part ships behind a flag that is off.

## What was decided

- **Tex's graph on Workers runs every bot.** Handing out a bot's work and restarting its helpers is done in Workers and
  Workflows. A computer or a cloud box only runs the engine: it can be started, sent a message, cancelled and asked how it is.
- **On a person's own plan the real coding tool writes the reply** (Claude Code, Codex or Antigravity), on their computer
  or in our cloud box. Our model sends a quick first text when it is slow, but none
  with "Only run on my computers" on.
- **The backup order** is the chosen computer, another computer the same person owns (only with `computer: any`), our
  cloud box, then the model every user gets, which is a setting and not hardcoded. "Only run on my computers" removes the
  last two. Chats and reply checks still live in our cloud then, and the screen says so.
- **A person's own Tex never runs on a computer that person does not own**, and lending a computer to a group chat goes
  away: a group's long work always runs in our cloud. Group replies stay on our models.
- **One word, bot.** Tex is the bot that comes with an account. A shared bot's chat is one conversation, open to everyone
  the bot is shared with.
- **No new spending cap.** Limits stay what they are today.
- **All bots move together, after a throwaway test bot works,** and each keeps its own way back: `system: runner`.

Turning a flag on beyond staff, and removing the old system, each need the owner's own yes.

## The card is the one source of truth

The lines are the same on a bot's card and in a person's Tex about note:

    system: runner | tex
    harness: claude-code | codex | antigravity | pi
    runs_on: cloudflare | computer | self-hosted
    computer: any | <computer id>
    only_my_computers: on

`engineLinesOf` (`packages/shared/src/texContract/engineChoice.cjs`) reads them into one engine choice, or none. The
rules, each with a test in `apps/mcp/test/oneKindOfBot.test.mjs`:

- **A missing or unreadable line chooses nothing, and nothing chosen is today's path.** Only the exact word `tex` moves a
  bot. A mistyped computer names no computer; it is never read as any computer.
- **`only_my_computers` is answered even when the rest can't be read**, and a value that is neither on nor off counts as
  on. Whoever acts on "nothing chosen" can then wait and say so, instead of sending the work to the cloud the person ruled out.
- **`pi` is our own models and runs in the Worker only**, because no key of ours goes to a computer.
- **`runSettings` answers every other field as it did.** It gains `system` and `onlyMyComputers`, which nothing acts on.

## One owner per turn

When a backup takes over, two runs can be alive at once. The chat's own object keeps one record per turn
(`texContract/turnOwner.cjs`): which attempt holds the lease, and what any attempt already sent or ran. Only the lease
holder may send or write. Every send and tool call carries its key, `<turn>:<n>`, and a new attempt goes on from the
record. After a step marked `repeatable: false` there is no automatic retry. A record with any part unreadable is no
record, because an attempt that missed a line would do that line twice.

## A bot's history is an object of its own

Its owner is `bot:<workspaceId>:<botId>` (`texStoreWire.cjs`, `texKeys.cjs`), in the `BOT_STORE` binding. Not the shared
workspace's object, which ran out of memory on 2026-12-24, and not a Tex store. The id is one that stays when the bot is
renamed: keyed by name, the next bot to take a freed name would open the last one's history. Until `BOT_STORE` is bound a bot has no store, and
a key naming a bot is refused by every workspace's store and by the store's outside door, rather than looked for in a bucket.

## The work list

`texContract/workList.cjs` is the list a bot's page and an agent read, with the ids, states and limits of the runner's
`threads.json`. The test compares them with the runner's own.

## What an agent can do

Every new control has a way through MCP. A line goes on the capability list with the door that adds it, in the same pull
request, because the list may only name actions that exist, and it is written from Tex's own copy
(`scripts/tex-contract/snapshot.mjs`). What is new:

| Action | In the app | Through MCP |
| --- | --- | --- |
| Only run on my computers | bot page switch | the card line `only_my_computers` |
| See a bot's work list | bot page, Tex page | read its work list |
| Stop, restart or answer one item | work list buttons | a work action |
| Approve finished work | work list, Looks good | a work action |
| Move a bot over or back | bot page, Move | `bot_run move` |
| Rename your Tex | Tex settings | Tex's about note |

## Lending a computer to a group chat ends

Behind `tex.no-group-lending`. Seyi, 2026-12-24: "same tex, except let's get rid of the lending computer for long work stuff".

- **The control plane decides, in one place** (`apps/convex/functions/texMachineChats.ts`). With the flag on for the person
  asking or for a computer's owner, that computer is not listed for the chat, so no job starts there, and lending it is
  refused (`LENDING_OFF`). Either person is enough: in a chat where only one of them is staff, the flag still holds for
  whatever touches that person. Between two people without the flag, lending works as before.
- **A part already running is finished or stopped, not abandoned.** Reading, stopping or messaging a run asks with
  `started: true`, which leaves the flag out. Otherwise the job would lose sight of the run and start the same work again
  in the cloud while the computer carried on.
- **The rows stay.** Nothing is deleted, so turning the flag off brings back what each person lent. An owner can still
  take a computer back. Emptying the table and dropping it is a later step that needs the owner's own yes.
- **The words follow the asker's own flag**: the computers tool drops lending. A stale answer there changes only what is
  said. The app's screens follow in a pull request of their own; until then their lend button is refused.
- **Turning it off goes in one order: this flag first, then Tex's `TEX_NO_GROUP_LENDING`.** Tex's own flag is what moves a
  refused part to the cloud, so with only this one on, a group job whose next part was due on a lent computer ends refused.

The tests are `apps/convex/__tests__/noGroupLending.test.ts` and `apps/mcp/test/machineNoLending.test.mjs`.

## Flags

`bots.engine-choice`, `bots.own-computers`, `bots.one-home`, `bots.on-tex`, `bots.work-list` and `tex.no-group-lending`,
on for staff and nobody else. A Durable Object can't read a flag, so the gateway passes the answer in with the call.

**What replacing it costs.** Two sets of settings and two histories for what a person sees as one thing. Reading a bad
line as a default would send work to a computer or a cloud nobody chose.

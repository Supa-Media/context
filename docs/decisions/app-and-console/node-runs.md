# A chat turn or a helper on a person's own computer (SUPA-367, 2026-12-24)

A computer took two kinds of work: a job's part and a bot's run. Both are started and left alone. The merge of Tex and
bots needs a third: work that something in the cloud drives step by step, on the coding tool a person already pays for.
That is a **turn** (one reply in a person's chat) and a **helper** (one thread of a bot's work). The protocol calls them
`Assign.kind: "turn" | "helper"`; the code calls either a node run.

Everyone has this, with no switch, since 2026-12-26. A job's frames, answers and rows are what they were
(`machineNodeRuns.test.mjs`, "a job's frame").

## Only on the asking person's own computer

A turn carries what its person's chat knows, and a coding tool on a computer reads what that computer holds. So a turn,
and a helper with no bot behind it, runs only where the person asking owns the computer. No rule of the computer widens
this: not a lent chat, not "Every bot here". A group's grant is always refused, because it acts for whoever spoke there.

It is checked three times, from different facts: the gateway compares the grant's person with the computer's owner, the
workspace object does it again, and the runner refuses either kind when `fromOwner` is not true.

A bot's helper is its bot's work (`forBot: true`). It keeps every rule its bot has, the locked folder for somebody
else's included ([computer-runs](./computer-runs.md)). The job routes refuse a body that names a bot, so no words in a
request make work a bot's; a bot's own grant does (below).

The runner names a stranger's folder after the job id, and ends an older part by it. So the id it is sent is a hash of
the kind, the person, the bot and the caller's id. A thread called `bot_b` never gets the folder of the bot `bot_b`.

## A bot's own helpers

A bot that runs on Tex starts helpers itself, on the same five routes, with its own run grant as the bearer. Until now
they took a person's texting grant alone.

- **Whose bot** is the grant's word, never the body's. The card is read again at each start: it must say `system: tex`,
  and either `runs_on: computer` or, for a bot on our own models, a `computer:` line; not be paused; and pick no environment that needs a secret.
- **Which computer:** one in the bot's own workspace whose owner lent it, to their own bots or to every bot there. On
  somebody else's, the locked folder of [computer-runs](./computer-runs.md) holds it as it holds any bot. Every other
  computer answers `unknown_machine`, the same as one that isn't there. With none named, or `any`, the card's
  `computer:` line decides, and any means one the bot's own person owns: a lent computer is only used by name. A card
  with `only_my_computers` on uses no lent one at all, but for such a server.
- **The helper's grant** is one more run grant of that bot. It is never made from its person's grant, so a bot reaches
  no computer through its person, and it is not the asking run's, so either may end without the other. Its hash is
  kept with the run, and every end names it: a cancel, a read of an ended run, a newer part, a start that failed.
- **A helper starts, reads and ends nothing.** Its grant looks just like its bot's own, so every bot's call here is first
  held against the grants this workspace's runs were handed (`ws.machine.given`), and a helper's is `forbidden`. Without
  that, a helper somebody took over could start the next before its own hour was up, for ever. No answer is a refusal.
- **Who may read, tell or end it:** that bot. Another bot and the person's own texts get `unknown_run`. The
  texts can't stop it because they could not take back its grant, and would be told it was over when it was not.
- A cancel asks no flag and reads no card, so a bot paused, renamed or switched off mid-run never leaves a grant live.
- A bot speaks to its helper as itself and can't interrupt a step. It can end the run.

The grant can live up to an hour, and the helper at most 30 minutes. On [a server only for your
bots](./computers.md#a-server-only-for-your-bots) both have two hours, as in the cloud, and never more than the owner's longest
run; the environment's logins last as long as the run. Such a computer may delete a run's files as it ends, so Tex tells the
helper shortly before to push its work. If whatever started a helper dies without ever
reading or cancelling it, that grant runs out by itself.

## A bot's own turn

A bot on Tex whose card says `runs_on: computer` has its messages read by the coding tool there, and our own models are
its backup (Dev2, 2026-12-25). Tex starts it on the same route with the bot's run grant and `kind: "turn"`. The tool answers on that computer's own sign-in, as a run the bot runner starts there
does, and a card moves only by asking for a computer itself. It is a bot's helper in
every way above, its marked grant included, so it starts, messages and ends nothing itself. It is held closer in three:

- the card itself must say `runs_on: computer`, and the tool is the card's `harness:`;
- the computer is one the bot's own person owns, never a lent one, since the turn carries the bot's chat. A server kept for
  every bot of the workspace counts as theirs, when their card names it and they approved the bot there
  ([server-boxes](./server-boxes.md#a-server-for-every-bot-of-its-workspace)). The body can't name another than the card does;
- the bot's thread tools come with the start (`workTools`) and are kept on that run. Its MCP connection is shown them
  beside Context's own, and a call to one goes to Tex by the turn's id. Whose turn it is comes from the grant, asked of
  the workspace object on every list and call: a helper, an ended run and any other client have none
  (`machines/turnTools.js`). A tool with the name of one of Context's is refused at the start.

To the runner it is a helper, so no new runner is needed. `onTex.js` `cardOnTex` is the one place that says whose bot it
is: the old start on a computer refuses it (`onTex`); with Tex's own switch off, the gate answers "today" and the runner
starts it as before. A message that comes while an old run of the bot is still going waits for its end.

## One attempt is one run

What drives a turn can be reset halfway and ask again. A run is therefore known by its person, its job (a turn's id,
hashed) and its part (a turn's attempt):

- the same part answers the run already there, with `already: true`;
- a higher part ends every earlier run **and its grant**, and only then is a new grant made. If a grant can't be taken
  back, nothing starts (`supersede_failed`);
- a lower part is refused (`superseded`);
- a part the runner refused, or that was never sent, may be asked for again. One that started is spent.

This holds inside one workspace. A caller that moves a turn to a computer in another workspace must cancel the first run
itself, by its run id. Every end names one run, and a run has one grant, so no end can reach another run's grant.

## A message is answered for

A job's message is sent and forgotten. For these two the runner answers `delivered`: `written` (in the tool's session),
`queued` (Codex reads nothing until its step ends; an interrupt waits for the step to stop) or `gone`. The gateway says
`ok` only for the first two. One message id is taken once, however often it is sent. `written` is not proof that the
model read it.

`checkRun` asks the runner after one run. A runner that no longer has it ends it as `lost`, so nobody waits for a result
that can't come. A runner that does not answer in five seconds is reported as not having answered, never as fine.

A tool inside one long command says nothing for minutes. The runner reads its processes' processor time every 30
seconds and on each `checkRun`, and while they are at work it says so (`usage.busy`). That moves `lastProgressAt` and
starts `idleMs` again, so a long test run is not stopped as stuck. A command that spins forever looks at work too; the
run's own time limit ends it.

A read says every different step taken (`ran`) and `stepsMissed` when the runner's numbering shows one that never
arrived. Whoever retries the work elsewhere decides from these whether it may be done twice.

Once a run has ended, `failed: true` on a step says that call came back marked as failed. On an entry of `ran` it says
every call of that tool and action did, so an answer that claims a save has nothing to stand on. It comes with the
result, which is kept and sent again after a dropped connection; a frame of its own could be lost, and the call would
then read as fine. It is left out otherwise, and three things follow:

- **It is not leave to do the call again.** Claude Code marks a time-out, a server error and a lost connection exactly
  as it marks a refusal (tried on 2.1.358), and the first three may have acted.
- Its absence is not proof the call worked: one that never came back, or was refused in ordinary words, has none.
- A run that is still going says nothing yet.

## The words are not in the process list

A turn's system prompt holds what Tex knows about the person and can be longer than one argument may be. The runner
writes it to a 0600 file, deleted with the run, and Claude Code reads it from there. Codex reads the whole prompt from
stdin. Claude Code keeps a resumed session's first system prompt, so anything that changed belongs in the brief.

## What an older runner sees

Nothing. Each field is sent only to a runner whose facts say it takes it (`turnRuns`, `helperRuns`, `messageAcks`,
`runChecks`); any other is refused `runnerTooOld` before a frame is sent. The tools `antigravity` and `pi` have names in
the protocol and no driver, so the gateway, the workspace object and the runner all refuse them.

## A run missing from a full list is asked after

A runner that reconnects names the runs it still holds, 64 at most, and one it doesn't name ends as lost. It keeps finished
runs until a welcome clears them, so a busy server's list fills with old ones, and a run that finished while the connection
was down could be left out though its result was there. When the list is full, the run is kept and the runner asked about it
(`checkRun`): it sends the result again, or says `unknown`, which ends the run as lost. `machineSockets.test.mjs` holds this.

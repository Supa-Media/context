# A chat turn or a helper on a person's own computer (SUPA-367, 2026-12-24)

A computer took two kinds of work: a job's part and a bot's run. Both are started and left alone. The merge of Tex and
bots needs a third: work that something in the cloud drives step by step, on the coding tool a person already pays for.
That is a **turn** (one reply in a person's chat) and a **helper** (one thread of a bot's work). The protocol calls them
`Assign.kind: "turn" | "helper"`; the code calls either a node run.

Everything here is behind `bots.own-computers` (staff only). With it off, a turn or a helper is refused `notOn`, and a
job's or a bot's frames, answers and rows are what they were (`machineNodeRuns.test.mjs`, "with the flag off").

## Only on the asking person's own computer

A turn carries what its person's chat knows, and a coding tool on a computer reads what that computer holds. So a turn,
and a helper with no bot behind it, runs only where the person asking owns the computer. No rule of the computer widens
this: not a lent chat, not "Every bot here". A group's grant is always refused, because it acts for whoever spoke there.

It is checked three times, from different facts: the gateway compares the grant's person with the computer's owner, the
workspace object does it again, and the runner refuses either kind when `fromOwner` is not true.

A bot's helper is its bot's work (`forBot: true`). It keeps every rule its bot has, the locked folder for somebody
else's included ([computer-runs](./computer-runs.md)). The job routes refuse a body that names a bot, so no words in a
request make work a bot's.

The runner names a stranger's folder after the job id, and ends an older part by it. So the id it is sent is a hash of
the kind, the person, the bot and the caller's id. A thread called `bot_b` never gets the folder of the bot `bot_b`.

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

A read says every different step taken (`ran`) and `stepsMissed` when the runner's numbering shows one that never
arrived. Whoever retries the work elsewhere decides from these whether it may be done twice.

## The words are not in the process list

A turn's system prompt holds what Tex knows about the person and can be longer than one argument may be. The runner
writes it to a 0600 file, deleted with the run, and Claude Code reads it from there. Codex reads the whole prompt from
stdin. Claude Code keeps a resumed session's first system prompt, so anything that changed belongs in the brief.

## What an older runner sees

Nothing. Each field is sent only to a runner whose facts say it takes it (`turnRuns`, `helperRuns`, `messageAcks`,
`runChecks`); any other is refused `runnerTooOld` before a frame is sent. The tools `antigravity` and `pi` have names in
the protocol and no driver, so the gateway, the workspace object and the runner all refuse them.

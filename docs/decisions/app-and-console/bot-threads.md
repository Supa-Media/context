# Each helper is a thread with a state (SUPA-325, 2026-12-23)

Approved spec: `resources/bots/coordinator-proposal.md` in `@supa` (Seyi). The bot's coordinator, the runner's signals
and the app's panel all need to know what each helper is doing, so the pool says it in one place:

- **One file, one writer.** `helperPool.mjs` writes `/tmp/botrun/threads.json` by rename (`threads.mjs` lists the
  fields): each thread's name, state (`working`, `waiting` on a person, `review`, `done`, `failed`), checklist, pull
  request and last progress. An ended thread stays until the run ends. Nothing here is saved to a Durable Object row by
  row. `review` means it ended with a pull request it opened; a merge is a signal, not a state in the file.
- **Progress is output, a tool call or real CPU.** A long silent build counts as progress, so it never reads as quiet.
- **A checklist through one command.** `thread-steps` (`threadSteps.mjs`) works in every harness. The pool copies the
  list and status into the helper's note, at most one save a minute and one at the end, so the helper spends no Context
  call on it and a night of many threads does not overload the workspace's object (2026-12-23). The note itself is first
  saved a minute after its thread starts, in one call with the others started around then, so a thread that ends sooner
  is a single save, the whole note as it ended; it is not in the panel, and takes no mail, before that (2026-12-24).
- **A helper is all of its processes.** Claude Code starts each command in a process group of its own, so counting or
  killing only the helper's first group missed every build it ran. The pool follows the process tree and the groups it
  has seen, both to measure and to stop.
- **Its own memory limit.** 6 GiB, or on a small box what is left beside 1 GiB for the box and 0.5 GiB for the
  coordinator. It was 4 GiB until 2026-12-24, when Anvil and Forge lost 8 of 25 threads to it in 80 minutes: the app's
  typecheck alone peaks at 4.4 GiB without its build info (4,349, 4,323, 4,379 and 4,371 MiB in four runs), and a heap
  of 3 GiB is too small for it. What a day-old build info saves is nothing, so the need is real and the limit fits it. Past it the helper and its builds are stopped as `killed-memory`, read every 5 seconds. For anything
  faster, each helper starts with `oom_score_adj` 500, so the kernel ends a helper's process before the coordinator.
  An Antigravity helper runs as another user the pool can't stop, so it has only the second.
- **A typecheck or a precheck waits for what it grows to.** The build lock (`heavy-lock.sh`) starts one only with 4.5 GiB
  free, or all but 2 GiB of a smaller box, and counts it at that while it runs, so two never start together on 8 GiB.
  File cache the kernel can drop counts as free: until 2026-12-24 it counted as used, and a check waited on 3.4 GiB
  "free" when 7.1 GiB was there. After 5 minutes it starts on the ordinary 1.5 GiB, so threads that wait on one another's memory never wait for good.
- **A memory stop says what was running.** The pool names the largest process and the command that started it before it
  stops them ("pnpm precheck", mostly "tsc --noEmit"), scrubbed, in the thread's result file only, never in the run's
  log. The coordinator reads it on its next wake, and `restart_thread` and `resume_thread` put it in the new brief with
  the advice to run the parts one at a time, so a restart does not run the same command into the same wall.
- **A kernel kill says which program it hit** (SUPA-241). The kernel log says only "node", for a helper's build and the
  pool alike, so the session note adds the program, what started it and the helper: "node (likely expo/cli, started by
  pnpm, in helper 3)". Never an argument, which can hold a key. The kernel's process numbers are the machine's and not
  the container's, so `oomVictims.mjs` matches by name and size against its last reading. That is likely and not
  proof, so the note says "likely", and "no match" when there is none.
- **The coordinator's hand on it.** `thread-stop/<group>` stops a helper (`killed-stopped`); `thread-nudges/<group>/`
  reaches a Claude Code helper at its next tool call, said to be its coordinator's words and never a person's.
- **Threads of one bot message each other** (step 4 of the brief). `thread-message 3 t-5 "text"` (`threadMessages.mjs`)
  reaches a running thread at its next tool call, the way a nudge does, and is said to be another thread's words, which
  can't change its task or allow anything. A thread sends at most 5 in a run, of 500 characters; a longer one is refused,
  not cut. The coordinator's next wake shows a copy of each. A copy wakes nobody, because each wake is a model turn, but
  a message no thread can read (it has ended, or its harness has no hook) wakes the coordinator at once, and one its
  thread ended without reading is shown again as unread. Only a bot with `coordinator: on` has this, since only there
  does someone read the copies. Another bot's thread is never addressed: that goes through its coordinator.

## Old threads can be found and reopened (2026-12-24)

Asked for by Seyi: a bot's coordinator can go back to a thread that ended, in any earlier run, as a Claude project can.

- **A record of each thread, in the bot's kept home.** `~/.coordinator/thread-records.json` (`threadRecords.mjs`, written
  only by the pool): name, a one-sentence description the coordinator gives when it starts the thread, brief, result, pull
  request and the rows it worked on. At most 300, for 30 days. `find_threads` searches these and not the notes in Context,
  so looking for an old thread costs the workspace's object nothing. The description is also on the thread's note.
- **Thread numbers no longer start again each run.** `t-12` is one thread for good, so "reopen t-12" can't mean two things.
- **A reopened thread gets a new number and says what it continues.** Every file of a run is keyed by the number, so
  reusing one would mix two runs' reports. The conversation itself is the same: Claude Code's `--resume`, Codex's
  `exec resume`. It is told when it ended and to check what may have changed since.
- **What the runner keeps, and why.** A deploy changes the image and throws the kept workspace away, and the conversations
  with it. So the runner copies the records and conversations into the bot's own Durable Object (`threadKeeper.js`): every
  5 minutes, at a run's end, only what moved, at most 4 MB a conversation and 32 MB a bot, newest first. Every known
  secret shape is taken out before anything leaves the box; a thought that holds one is left out whole, since a signed one
  can't be edited. The logs count files and never name one. A workspace reset deletes the copy, and a run that was going
  on during the reset can't write it again.
- **When the conversation is gone** (it was too large, it ran on another provider, or it is from before this), the
  coordinator is told so, and the new thread gets the old brief, result and pull request instead. It is never presented as
  a reopened one.
- **Not kept:** Antigravity threads, which have no coordinator; files a thread left uncommitted; and the side files Claude
  Code keeps for very large tool output, whose first part is in the conversation.

Off switches on the runner Worker (`infra/bot-runner/wrangler.jsonc`), on unless `off` or `0`: `HELPER_NOTES`,
`HELPER_MEMORY_LIMIT`, `THREAD_MESSAGES` and `THREAD_RESUME`. Reversing any of it: `infra/bot-runner/test/threads.test.mjs`,
`threadMessages.test.mjs`, `threadRecords.test.mjs` or `threadKeeper.test.mjs` fails.

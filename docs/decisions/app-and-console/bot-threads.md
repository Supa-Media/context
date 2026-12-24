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
- **Its own memory limit.** 4 GiB, or on a small box what is left beside 1 GiB for the box and 0.5 GiB for the
  coordinator. Past it the helper and its builds are stopped as `killed-memory`, read every 5 seconds. For anything
  faster, each helper starts with `oom_score_adj` 500, so the kernel ends a helper's process before the coordinator.
  An Antigravity helper runs as another user the pool can't stop, so it has only the second.
- **The coordinator's hand on it.** `thread-stop/<group>` stops a helper (`killed-stopped`); `thread-nudges/<group>/`
  reaches a Claude Code helper at its next tool call, said to be its coordinator's words and never a person's.
- **Threads of one bot message each other** (step 4 of the brief). `thread-message 3 t-5 "text"` (`threadMessages.mjs`)
  reaches a running thread at its next tool call, the way a nudge does, and is said to be another thread's words, which
  can't change its task or allow anything. A thread sends at most 5 in a run, of 500 characters; a longer one is refused,
  not cut. The coordinator's next wake shows a copy of each. A copy wakes nobody, because each wake is a model turn, but
  a message no thread can read (it has ended, or its harness has no hook) wakes the coordinator at once, and one its
  thread ended without reading is shown again as unread. Only a bot with `coordinator: on` has this, since only there
  does someone read the copies. Another bot's thread is never addressed: that goes through its coordinator.

Off switches on the runner Worker (`infra/bot-runner/wrangler.jsonc`), on unless `off` or `0`: `HELPER_NOTES`,
`HELPER_MEMORY_LIMIT` and `THREAD_MESSAGES`. Reversing any of it: `infra/bot-runner/test/threads.test.mjs`
or `threadMessages.test.mjs` fails.

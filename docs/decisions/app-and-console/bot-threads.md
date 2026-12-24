# Each helper is a thread with a state (SUPA-325, 2026-12-23)

Approved spec: `resources/bots/coordinator-proposal.md` in `@supa` (Seyi). The bot's coordinator, the runner's signals
and the app's panel all need to know what each helper is doing, so the pool says it in one place:

- **One file, one writer.** `helperPool.mjs` writes `/tmp/botrun/threads.json` by rename (`threads.mjs` lists the
  fields): each thread's name, state (`working`, `waiting` on a person, `review`, `done`, `failed`), checklist, pull
  request and last progress. An ended thread stays until the run ends. Nothing here is saved to a Durable Object row by
  row. `review` means it ended with a pull request it opened; a merge is a signal, not a state in the file.
- **Progress is output, a tool call or real CPU.** A long silent build counts as progress, so it never reads as quiet.
- **A checklist through one command.** `thread-steps` (`threadSteps.mjs`) works in every harness. The pool copies the
  list and status into the helper's note, at most one save every 20 seconds, so the helper spends no Context call on it.
- **A helper is all of its processes.** Claude Code starts each command in a process group of its own, so counting or
  killing only the helper's first group missed every build it ran. The pool follows the process tree and the groups it
  has seen, both to measure and to stop.
- **Its own memory limit.** 4 GiB, or on a small box what is left beside 1 GiB for the box and 0.5 GiB for the
  coordinator. Past it the helper and its builds are stopped as `killed-memory`, read every 5 seconds. For anything
  faster, each helper starts with `oom_score_adj` 500, so the kernel ends a helper's process before the coordinator.
  An Antigravity helper runs as another user the pool can't stop, so it has only the second.
- **The coordinator's hand on it.** `thread-stop/<group>` stops a helper (`killed-stopped`); `thread-nudges/<group>/`
  reaches a Claude Code helper at its next tool call, said to be its coordinator's words and never a person's.

Off switches on the runner Worker (`infra/bot-runner/wrangler.jsonc`), on unless `off` or `0`: `HELPER_NOTES` and
`HELPER_MEMORY_LIMIT`. Reversing any of it: `infra/bot-runner/test/threads.test.mjs` fails.

# A run whose model goes quiet is ended, not left for the 2-hour kill (2026-12-24)

SUPA-208. Part of the managed [bot runner](./bot-runner.md).

Three Workhorse runs on 2026-12-20 ended as exit 137. The runner log (`run_heartbeat`, read 2026-12-23) showed the
model's output stopped 16, 34 and 80 minutes in while the container stayed up, so the model never made the work call
that hands it the wrap-up note at 110 minutes, and the box and its waiting mail sat for 40 to 106 silent minutes. The
run then saved no result row and kept no workspace.

The runner now acts on the idle time it already measured: when the run's `out.jsonl` has not changed for
`RUN_IDLE_STOP_SECONDS` (default 1800, `"0"` turns it off; `wrangler.jsonc` vars), a poll stops the processes writing
that file (the `timeout` wrapper and the model under it, any harness) with SIGTERM, then SIGKILL after 10 seconds, and
logs `run_idle_stop` (idle and elapsed seconds, outcome). It stops a run once. The container is never destroyed: the
launcher reads the `idle-stop` mark as exit 124, so the run's own last steps (helper pool, `work end`, the secret
check) run, the workspace is kept, the result read reports `idleStopped`, and the bot's error says the run was ended
for going quiet. A stopped run that made progress does not add to the failure streak, as with any timeout that
worked. A coordinator sleeps between short turns, so its quiet is normal and it is never stopped this way. Helpers keep
their own idle limit (`HELPER_IDLE_TIMEOUT_SECONDS`). Code: `infra/bot-runner/src/idleStop.js`; test:
`infra/bot-runner/test/runIdleStop.test.mjs`.

Why 30 minutes: the orchestrator is told never to wait more than 2 minutes on one command, `work helpers` answers in
45 seconds, and a Claude Code tool call stops at 10 minutes, so half an hour of flat output is a stuck model, not a
slow one. Simplifying this to "wait for the wrap-up note" brings back the 137s: a silent model never asks for it.

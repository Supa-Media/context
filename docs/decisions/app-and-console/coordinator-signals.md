# The runner signals a bot's coordinator (SUPA-325, Seyi, 2026-12-23)

A bot whose card says `coordinator: on` answers people and hands work to threads. It has to learn when a thread needs
it, and on Dec 23 nothing told it: a hung thread was noticed by nobody. The runner now tells it, in code and never by
asking a model (`infra/bot-runner/src/signals.js`).

- **What a signal is.** An inbox item with a kind, a thread id and a time, never text:
  `{ "type": "signal", "signal": "quiet", "thread": "t-3", "at": "...", "unified": "1" }`. It is never a person's
  message (`fromPerson`) and opens no ask. The bot-wide `budget` signal has an empty `thread`.
- **When.** On every 30-second poll the runner reads `/tmp/botrun/threads.json`, which only the helper pool writes.
  `question`: a thread is waiting on a person. `quiet`: a working thread whose `lastProgressAt` is 10 minutes old, told
  once more at 20 minutes, then not again until it moves. `checks_red`: once per commit. `pr_merged`: once. Both come
  from GitHub, read every 2 minutes through the run's own intercept. `budget`: the bot's finished runs and this run's
  finished threads together pass its daily limit. `exited`: the run ended while the thread was still going.
- **`finished` and `failed` are the box's to tell.** A live coordinator's loop sees a thread end within a second, so the
  runner signals those two only when the run itself ended badly and the loop may be what died.
- **A burst is one wake.** All that one poll finds is moved into the inbox by one command. A burst the box refused is
  found again by the next poll.
- **Nothing is lost at the end.** What the coordinator never took, and what no poll had told yet, is queued, and the
  next run starts now. After a clean end a signal is handed on once, so one nothing reads can't start run after run.
  In a full queue signals are dropped before any mail.
- **Cost.** Heartbeats and quiet timers are never stored. The last state seen of each thread is on the run's own row
  (`run.signals`), written only when a thread changes, so a restarted object neither repeats nor forgets one.

- **An ask starts an idle coordinator now.** Bot mail that is an ask, or an answer in a thread after the bot's own ask
  (`botMail.js` `awaited`), skips the batch window for a card that says `coordinator: on`. It ranks as any mail does,
  opens no exemption from the daily limit, and a bot whose runs are failing keeps its retry time.
- **Each model's tokens at its own price.** A coordinator run spans models, so its cost is summed per model
  (`ledger.js` `runCost`); tokens with no model we know are priced at the run's own, never free. Every other run is
  priced as before.

- **All pull requests are read in one question** (SUPA-432, Dec 25, 2026). Three REST calls a pull request every 2
  minutes was a large share of the bots' GitHub allowance, so the box asks GraphQL once, which is counted apart and had
  room. Red is a failed or timed-out latest run in any of the head's check suites, or a failed commit status; GitHub's own
  rollup is not used, because it leaves out manual runs such as `Full checks`. Missing is unknown, never "not red": a
  refused or errored pull request, or one with more than 20 check suites and none of the first 20 red, is left out of that
  round. The question costs about 7 points for 30 pull requests; its cost and what is left are logged (`pulls_read`).

Known gap: pull requests are read only while the box is up. A pull request that merges or turns red after the run ended
makes no signal until a gateway webhook does it.

Off switches, both on the runner Worker (`infra/bot-runner/wrangler.jsonc`), on unless `0` or `off`:
`COORDINATOR_SIGNALS` for the signals, `COORDINATOR` for coordinator runs as a whole (`coordinatorPlan.mjs`). Reversing
it: `infra/bot-runner/test/signals.test.mjs` fails.

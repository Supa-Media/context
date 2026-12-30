# What each project's bot runs use is counted (2026-12-27)

The owner asked on 2026-12-27 to track every run started for a project, and to see over time how many tokens and how
much money each project took. Until then a run said which bot it was and not what it was for. Working it out
afterwards from the helpers' own words left about a tenth of the spending matched to nothing.

- **Whoever starts a run says what it is for.** `POST /agent/machine/assign` takes `projects`, up to five project folder
  names or ids (`SUPA-12`). A name that isn't one is dropped, and never refuses the run. The names decide nothing: they only
  say where the run is counted.
- **The gateway counts it.** The run's row keeps the names. As each model answer's tokens are counted on the bot
  (`botRunner/spend.js`), the same report counts them on the projects (`workspaceStore/projectUse.js`), in the workspace
  object's own table: one row a day for each project and part. A report sent twice counts once. A run for several
  projects is shared evenly, so the rows add up to what was used, and it counts as a run of each. Work that goes on in
  further parts is one run.
- **A project's cost is its helpers' alone** (the owner, 2026-12-27: the main chat "shouldnt count towards project cost, just
  its own bot cost"). `helper` is the work a bot started. `turn` is a bot's own turn, which reads mail and decides what to
  do: whatever it names, it is kept under the id of the bot's card, so each bot has one such row a day. A helper that names
  no project is under the empty name and never guessed.
- **A project is kept by its id.** A folder's name is turned into the id its `about.md` holds once, as the run starts, so a
  project renamed, moved or archived goes on under the same row. A folder with no id is counted as `no id`.
- **It is read in a sheet.** The hourly `source: server` sync writes `project-days.csv` beside `server-days.csv`, for a
  workspace that made that sheet. Every run names all its rows anew from the ids. It names only the projects every
  member can see; a hidden one keeps its id and its counts, and its name reads `not listed`. Whoever is given the sheet
  reads all of it. The sheet's `bot` column names the bot of a `turn` row by the same rule, and
  a hidden bot's row keeps its card's id. The object keeps 35 days and
  the sheet 400. Dollars are at list price, as in a bot's daily limit, which counts OpenAI's cached input at full price:
  work out money from the token columns when engines are compared.
- **Names stay out of the logs.** `login_out` says the part and how many projects, not which: a project's name is a
  folder's.

- **A run in the cloud box is counted as its answers pass** (2026-12-27). The runner's intercept that adds the model key also
  reads each answer's tokens (`infra/bot-runner/src/answerCount.js`) and tells the gateway (`/runner/use`), so a run stopped
  before it wrote its result still counts: one of 38 minutes had been recorded as nothing. Each helper's requests carry a
  header with its number and the folders of the rows it was given; the intercept takes it off before anything is sent on.
  The daily limit is the box's own ledger, charged once from a run's result or from these answers, whichever is more: a
  stopped run has no result, and one out of time has one without the helpers it cut off. A box run's folders become ids at
  each answer, so what follows a rename in the middle of a run counts as not said. Dollars are what OpenRouter says it
  charged, else the run's own price, else list price. `answer_use` logs the company that answered and the cached share.

Not counted here: runs in the cloud box on Codex or Antigravity, and pull requests or people's own work.

Simplifying it to one row a project would lose the overhead, which is what the owner needs to compare. The tests are
`apps/mcp/test/projectUse.test.mjs`, the project tests in `botSpend.test.mjs`, `loginOut.test.mjs` and `serverWatch.test.mjs`,
and `infra/bot-runner/test/answerCount.test.mjs`.

## Input cache reads by hour

Each counted answer contributes once to the UTC hour when the workspace records it,
including both turns and helpers. Cache writes count as new input. Outputs and run
starts do not enter the ratio. The optional server source sheet `cache-hours.csv`
receives closed hours keyed by their ISO start time, with `hour:date`,
`new_tokens:number` and `cached_tokens:number`. The object retains 35 days for
retries. No activity means no reading. A failure to record hourly telemetry is
logged and must not block payment. Daily rows cannot reconstruct earlier hours.

## Cloudflare box cache stops

A workspace can set `agent_cache_floor: 50` on its bots folder. Each box takes the setting at launch.
The computer and box checks share one rolling rule. After five measured calls to warm up, the last ten
must have at least five misses, at least 250,000 uncached input tokens and a weighted cache share below
the floor to stop the agent. Exactly 50% passes a floor of 50. This is separate from the hourly target.

Cloudflare checks new model calls before sending them. Already admitted calls can settle. Each Claude
helper has its own thread number, separate from its coordinator. Codex uses a digest of its session id.
Absent counters and unidentified helpers do not count as misses. A zero supplied by the provider counts.
Codex measurements here add no charge. A failed cache lookup leaves the budget and credential checks
in place and records a diagnostic. A stopped helper's CLI error can carry a recovery note to its coordinator.
New runs start fresh and old reports cannot stop them.

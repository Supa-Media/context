# The runner simulator

Plays whole days of the bot runner on your own machine and scores it out of 100. It is free: no model, network or
container is used. (Asked for by Dev, 2026-12-23; the plan is SUPA-325.)

```
pnpm install
pnpm sim                          a week of random 24-hour days, then the known failures
pnpm sim --seed 7                 one day again, exactly as it was, with every gap
pnpm sim --seed 7 --trace         the same, minute by minute
pnpm sim --scenario after-main    one known failure
pnpm sim --against ../main        the same days on another checkout too ("was" is that one)
pnpm sim --var HUMAN_REPLY_SLOT=0 one of the runner Worker's settings changed
pnpm sim --card coordinator=on    one line changed on every bot's card
pnpm sim --starts 0.5 --projects 12  bots that leave their helpers idle, each builder with 12 projects to go on with
pnpm sim --related 30             each builder also gets 30 small asks about 6 projects
pnpm sim --real                   four hours as busy as the real fleet's, beside its real numbers
pnpm sim --real --tokens helper.own=10000  the same, with a number of the token estimate changed
pnpm sim --orchestrator <file>    an orchestrator that runs outside the box, beside the box coordinator
```

`--against` takes a checkout with its own `pnpm install`. `--days`, `--hours`, `--calm` (no trouble) and `--json` also
work. A pull request that changes the runner gets this beside its base in the Workers job's summary.

**Bots that leave their helpers idle.** The scripted bots start everything they can, which real ones don't: about 12% of
their helpers were running on the afternoon of Dec 25, 2026. `--starts 0.5` has a coordinator start only half its work by
itself, however often it is shown the rest (it turns `coordinator: on` for every bot). `--projects 12` gives each builder 12
projects it holds, a row on its list with no mail, one change after another. Add `--var KEEP_BUSY=0` for the runner without
the rules that start the rest (`keepBusy.mjs`). `--scenario left-slots` and `next-change` play each rule alone.

**Many small asks about a few projects.** `--related 30` gives each builder 30 small asks about 6 projects, three quarters
of them open as the day starts, and a helper reads for 3 minutes before its first ask on a project (`--read-in`, a guess).
The report then says how many asks each helper did, how long it worked, how long an ask waited, and for how many hours two
helpers were on one project. The scripted bots start one ask at a time, as real ones mostly did on Dec 25, 2026, so it
shows what the runner's own batching does, not how well a model divides its list. `--var THREAD_MORE=0` turns that off. `--loose 30` gives
each builder 30 asks of a minute or two about no project instead, half of them open as the day starts.

`pnpm sim` and `pnpm sim:org` each take under a minute on 4 processors (41 and 43 seconds on Dec 25, 2026). If one
gets slower, profile a single day: `node --cpu-prof infra/bot-runner/sim/run.mjs --seed 1`. A simulated box must never
read this machine's own `/proc` or `/sys` (`stubs/fs.mjs`), or start a real process on every poll (`box.mjs`).

## The score

| Part | Points | Full marks |
|---|---|---|
| People answered | 30 | every message answered within a minute; at 30 minutes one earns nothing |
| Asks closed | 20 | every ask between bots closed |
| Tasks finished | 20 | every piece of work finished, its next steps with other bots included |
| Stalls caught | 15 | a silent process noticed within 10 minutes and a poll; a stopped bot's person told |
| Tokens per finished task | 10 | no more than the scripted work itself needs |
| Helpers busy while work waits | 5 | no work waits while a helper is free |

Above these come three scores of their own, each out of 100 with the raw numbers beside it (asked for by Dev,
2026-12-23). They are not part of the runner score, so that one can still be compared with older runs.

| Score | What the 100 means | Beside it |
|---|---|---|
| Tokens for the money | all the token money went to work that finished | dollars per finished task, and where the rest went: reading and handing out, stalls and second tries, work never finished |
| Runtime for the money | some thread was making progress in every hour a box was up | box hours and their price per finished task |
| Work done | every task and every project finished (the average of the two shares) | both counts; a project is 4 tasks given one after another |

Every report ends with the numbers it assumes: model and box prices from the runner's own lists, and the tokens per
turn, which are made up. Compare two versions with them; don't read them as a bill.

It scores the runner, never a bot's judgment: the scripted bots always do the right thing when they get the chance.
Compare two scores from the same command. The number alone depends on how much trouble the days hold.

## What is real

- **Real:** the `BotRunner` class and Worker, the box's work command, helper supervisor and reply slot, and the
  gateway's mail delivery, wake limits, start check, card lookup, work list and mail write.
- **Coordinators:** a card with `coordinator: on` runs the real loop and thread tools (`coordinator.mjs`,
  `coordinatorTools.mjs`) once the checkout has them; only each wake's turn is played. Before that the card line does
  nothing, as in production.
- **Played:** the model (`bots.mjs`, a script that reports a token count per turn), Cloudflare's container and storage
  (`world.mjs`), the mail itself (`context.mjs`) and time (`clock.mjs`). `box.mjs` follows the shell in `scripts.js`
  and `harnesses.js` by hand, so **a change to `runCommand` or `withPool` needs the same change there**.
- **Old threads:** `--scenario old-thread` deploys the runner between two runs. The copy that outlives the deploy is the
  real one (`threadKeeper.js`, `threadRecords.mjs`); the conversation in it is one line the script wrote.
- **Not covered yet:** Codex and Antigravity runs, a warm box's real snapshot, setup scripts, and what a real model
  would decide.

## Estimated tokens

Every report says how many tokens the day would use, new input, cache writes, cache reads and output apart, by helpers and
main chats, with a day's price at DeepSeek's rates (asked for by Dev, 2026-12-27). It is a report of its own: the score
still weighs turns with made-up counts, so it can be compared with older runs.

A model reads its whole conversation again on every request, so `tokens.mjs` counts request by request: a start, what
each request adds (more while a conversation reads itself in), a cache that lasts an hour, a trim, and a share of
conversations that go on with an older one. To try a change to the system, run the real pace before and after:

```
pnpm sim --real --alone --orchestrator <file>                              as things stand
pnpm sim --real --alone --orchestrator <file> --tokens helper.own=4000     helpers with a shorter start
pnpm sim --real --alone --orchestrator <file> --tokens turn.skips=0.3      three in ten main chat turns answered without a model
pnpm sim --real --alone --orchestrator <file> --together 0.9               more asks on projects a helper is already on
```

`--tokens` takes `<kind>.<number>=<value>`, with an engine in front for one engine only (`codex.turn.requests=2`); the
kinds and numbers are in `MEASURED`: `requests` makes each step take more or fewer, and `trim` is the size a
conversation is cut back at. `--load 0.5` gives half the work. A change to the orchestrator's or runner's code needs no
flag. Without `--seed`, `--real` plays seven days and adds up their tokens; the price is always one day's. Seeds differ
by up to 10% in tokens, so use more than one before believing a small difference. The real bots run on an orchestrator
kept in another repository, so `<file>` is that one; without one, the box coordinator plays the same work.

**What it was held against.**

| Real numbers | How near |
|---|---|
| Tokens the provider counted for the real bots in half an hour, Dec 27, 2026, 3:51 PM ET on (about 2,300 answers in 259 runs), given how many requests each run made | within 12% for each engine and kind, 3% on the price of all |
| The 25 minutes after it, which nothing was fitted to (about 1,840 answers) | 8% too low on the price of all; up to 26% off for one engine and kind |
| Main chat turns and helpers over four hours, Dec 27, 11 AM to 3 PM ET, given the asks that came (`load.mjs`) | within 12% on three seeds, with the real orchestrator |

- **Fitted, not predicted:** the token numbers, on that half hour; the requests in one main chat turn; and how many asks
  share a project. How many turns the bots take was not fitted: it comes from the code that runs.
- **Least sure:** a turn given several things at once takes 7% more requests for each after the first. That is how 4,455
  real turns went, but few were given many. For a change that makes turns fuller, also try `--tokens turn.more=0.8`, and look at how
  many tasks finished: work left undone saves tokens too.
- **Rough:** the box coordinator's wakes, main sessions and quick replies, which the real bots don't use now. The example
  orchestrator takes more turns than the real one.
- **Differs elsewhere:** runs on Cloudflare's boxes, Dec 25 to 27, wrote about half as much output for a request, so these
  numbers put their use too high.
- **Not modeled:** a step that is cut off midway counts nothing; a cheaper model may need more requests for the same work;
  Tex's own chats; and Haiku 5.5's higher price past 100,000 tokens. The four hours were busy ones, so a whole real day
  uses less.

## What a finished project costs (`--project-cost`)

`pnpm sim --real --project-cost --orchestrator <file> --alone` plays projects from plan to closing among the usual asks,
and says what a finished one costs by size and by kind of work (asked for by Dev, 2026-12-27). It plays seven days of 8
hours, about 30 finished projects, in a minute and a half. `--tokens`, `--var` and `--load` work as above.

- **To compare two runs, use the first line,** the price of a project of the real average length. It counts the
  work that got done, so answers a change makes needless show as a saving. `--against` and an orchestrator without `--alone` print
  the other side's beside it. A slower system leaves the
  longest projects unfinished, which makes the average of the finished ones look cheaper than it is.
- **Counted** (`PROJECTS` in `projects.mjs`): how many model answers a project's helpers take, by size, and how they fall
  over planning, building, reviewing and closing. 51 real projects opened and finished Dec 23 to 27, 2026.
- **Size is pull requests merged.** Nearly every real project was labelled large, so the label says nothing. Projects of
  one size still differ tenfold, and only 9 medium and 6 large ones were counted.
- **How a cost is put on a project:** a helper's answers go to the ask it works on; a main chat's turn is shared evenly by
  the asks it was given and the helpers it settled. What stays on no project is told apart, and so are projects still open.

| Helpers of one finished project | Middle case | Average |
|---|---|---|
| Real, 51 used to fit | 595 answers | 1,004 answers |
| Real, 23 kept back | 770 answers | 965 answers |
| Simulated, 29 on seven days | 687 answers, $0.72 | 1,153 answers, $1.43 |
| Real, all 74, priced at the older rate for each answer | 651 answers, $0.64 | 992 answers, $0.94 |

A thousand helper answers cost $1.24 here, and $1.30 by the exact counts of the real bots, Dec 26 to 27. The last row uses
an older rate, $0.95, which was partly estimated, so its dollars are too low to compare with. Compare the answers.

- **Main chats** add 49 cents to each helper dollar here. For the real bots it was 56 over the same two days, matched to
  projects only roughly, so a single project's share can be well off.
- **Assumed:** a project's asks are packed into a few hours. Real ones take about 20, most of it waiting, which costs
  nothing. The longest and shortest tenth of projects are a guess.

## An orchestrator outside the box

`--orchestrator <file>` runs every bot on a system of its own instead of the runner: a Durable Object that holds the
bot's work list and Workflows that follow its helpers (SUPA-367). The days, the trouble, the mail and the score are the
same. It is always scored beside the box coordinator, from this checkout or the one `--against` names:

```
pnpm sim --orchestrator infra/bot-runner/sim/exampleOrchestrator.mjs
pnpm sim --orchestrator ../elsewhere/orchestrator.mjs --against ../main
```

The file can live in any repository, and Node must be able to load it as it is, so bundle TypeScript first. What it
exports and what it is given is at the top of `orchestrated.mjs`; `exampleOrchestrator.mjs` is a small complete one that
no bot runs on. One module plays every bot and every day, so it must keep nothing outside its object's storage.

**The verdict** (`verdict.mjs`) is the report's first lines. An orchestrator is "NOT good enough" when its runner score is
below the box coordinator's, when it starts more helpers past any one bot's daily limit, or when its code throws, in the
mail's delivery and its alarm too. Both sides get the same card, `coordinator: on` included, so both are delivered the
same mail. It also names every part and known failure that is lower, even when the whole is not, and what no verdict
covers. The command still exits 0: a person reads the verdict.

- **Real:** the gateway's checks, notices, mail and work list, and the orchestrator's own code.
- **Played:** the main chat's model and each helper (the same scripts the runner's bots follow), the node runner on the
  box (`nodes.mjs`) and Cloudflare Workflows (`workflows.mjs`, from its documentation as read on Dec 24, 2026: finished
  steps are kept over a restart, a step is tried 6 times, early events wait, ids are used once).
- **Not covered:** a helper on a person's own computer (refused with `no_computer`), pausing, restarting or rolling back
  a Workflow, and pull request signals to the main chat.

## Projects and pull requests, with the policies (`sim:org`)

`pnpm sim:org` joins this simulator to the policy simulator (`apps/mcp/src/projects/orgSim`), for how many projects
finish and pull requests merge in a day, a week and a month, at what cost and how good they are (asked for by Dev,
2026-12-23).

```
pnpm sim:org                             as things stand
pnpm sim:org --policy three-approvals    one policy changed, side by side (--list names them)
pnpm sim:org --card coordinator=on       one line changed on every bot's card; --var and --against work too
pnpm sim:org --started 30                30 projects started a day
pnpm sim:org --grounding seats.json      each seat's own measured grounding
pnpm sim:org --fit                       fit the waits of real projects again
```

1. The policy simulator runs 12 random months through the real approval code: who is asked what, and when.
2. Four days of one month are played in full by the real runner code, with that mail, those builds and the usual trouble.
3. The answer times, build times and costs those days showed replace the policy simulator's guesses, and it runs again,
   until the number of finished projects settles (`join.mjs`).

**Quality** follows Dev's definition (`QUALITY` in `org.mjs`): a person's review counts most, then each specialist whose
comment changed the project, times how close that specialist is to a person at that moment and how well grounded it is, then every other comment. A
comment is a vote, a brief sign-off or an escalation; asking an area's owner to deploy is not a review. Which comments
change a project is a made-up rate until somebody measures it. A yes given after the code was merged changed nothing.

**Closeness** (`contact.mjs`) runs from 0 to 1. Each message from a person closes half the distance left, and half of it
fades in 3 days, so a seat nobody writes to falls to the floor and its comments add little. How often people write to
each seat (`PEOPLE_WRITE`) is counted from real mail. The report lists every specialist with its closeness and when it
last heard from a person. Two policies trade a person's time for it: `check-in-first` holds a project until its drifted
voters have heard from their person, and `regular-check-ins` asks every 2 days and holds nothing.

`org.mjs` also holds the made-up organization, the policy changes, the rates measured on a real organization
(`MEASURED`, `TIMED`) and everything assumed (`ASSUMED`). Measure the rates again when they get old.

**Grounding** (`grounding.mjs`) is how far a bot reads the notes before it writes, keeps them up, and backs its claims.
It is counted, not simulated: `pnpm sim:grounding <folder>` reads copies of session and mail notes and prints the three
rates for each bot. It cannot see helpers' own calls or whether a link backs the claim beside it, and it says "not
measured" where it saw too little. Rename the bots of its `--json` answer to this organization's seats and pass the file
to `--grounding`; a missing rate counts as 0.7. Keep real numbers out of this repository. A seat's grounding multiplies
what its comments are worth, and a builder's sets how many pull requests are done again, which costs time and money.
`--policy well-grounded` and `--policy badly-grounded` show what it is worth.

**Waits** (`closing.mjs`). Real projects wait after the work is done, not before it: most briefs are approved after the
first merge, and two thirds of a project's life comes after its last one, waiting for the last check and closing. The
policy simulator has no such steps, so each of its projects is laid out again with those waits (`PRACTICE`), fitted to 44
timed projects with a few that take days. Since context#1457 the bot that merges a project's last change closes it within
2 hours, so that is the normal case here, assuming every bot does it in time; `--policy close-by-owner` is how it was
when those projects were timed. The rule was left out of the fit, to check it: for the real projects it works out at 11.1
hours on average, for the simulated ones about 12. `--policy briefs-first` runs the policies as written, with no brief approved late. Not modeled: CI waits, merge conflicts, and work whose size depends on its quality.

**Baseline**, seed 1, Dec 24, 2026, with the 2-hour closing rule and no grounding file. Run it again after a change to the
rates in `org.mjs` or to the runner, and update this.

| | A day | A week | A month | A month, `--card coordinator=on` |
| --- | --- | --- | --- | --- |
| Projects finished | 10 | 67 | 286 | 285 |
| Pull requests merged | 94 | 657 | 2,813 | 2,812 |
| Cost at list price | $160 | $1,122 | $4,808 | $1,884 |

Quality 11 of 100, and 10 with coordinators. Start to finish 11.9 hours on average and 4.3 in the middle case; with
`close-by-owner`, 23.9 and 15.9. The real organization finished 7 a day when it was measured, so the simulator is somewhat
optimistic. `pnpm sim` scores 86.1 on the same code and $1.53 a finished task; with coordinators, 94.9 and $0.76.

## How much of the helpers is used

`pnpm sim` prints the share of all the helpers the fleet may run that were at work, over every minute and by hour
(`score.mjs` `utilizationOf`). The rest is split by why: work was open and nobody had started it, the bot was stopped at
its limit or failing, or there was no work. It is not part of the score out of 100. The random days hand out about 8
tasks an hour, so a low share there is mostly a lack of work.

`--backlog <file>` gives the days a list of open projects instead, with the bots that hold them (`backlog.mjs` has the
file's shape; a real list is never committed here). `--rule today` moves only what a bot has started, with the estimated
wait between a project's pull requests. `--rule pull` has a bot go straight on, and take the next project nobody holds
when it has a free helper. `--rule assign` is the same, but the project's owner hands it out, after a wait that is guessed and
printed with the result (`backlog.mjs` `GUESSED`). All three take it that a bot starts a helper for every piece it can, which real bots don't yet
always do. One such day takes a few minutes: `--hours 4` is the quick look.

## Who has the ball (`sim:handoffs`)

`pnpm sim:handoffs` follows projects through drafts, reviews and merge turns, and compares ways of handing work from one
bot to the next (asked for by Dev, 2026-12-25). It takes about 2 seconds. `--fit` fits it to real pull requests again.

- **Real:** whether a bot sees a project it holds, marked blocked or passed on. The gateway's own work list answers that,
  so a change there changes the result.
- **Fitted:** how many pull requests wait for a review or a merge turn, and how often a bot misses the answer to one,
  from how long 642 real pull requests stayed open (`LIVE`). Several sets fit nearly as well, and `--fit` prints them.
- **Checked against numbers it was not fitted to:** the share of open drafts that were already approved, and for how long.
- **Assumed:** 7 in 10 reviews approve, and a project's pull requests come one after another.
- **Not modeled:** helper slots running out (12 of 100 were busy that evening), and a pass that names the wrong bot.

| Dec 25, 2026 | Average project, start to last merge | Middle case |
| --- | --- | --- |
| As things stand | 26 hours | 16 hours |
| No merge turns | 20 hours | 12 hours |
| Hand-offs, no merge turns | 13 hours | 8 hours |
| Hand-offs, merge turns kept | 15 hours | 9 hours |

A hand-off can also be sat on. With 1 in 10 sat on (assumed) and found by a person a day later, the last lines of the
report compare time limits after which the project goes to the manager:

| Limit | Average project | Handed to the manager too early |
| --- | --- | --- |
| 1 hour | 10.8 hours | 14.3% of hand-offs |
| 2 hours, in use | 11.6 hours | 7.3% |
| 4 hours | 12.8 hours | 3.5% |
| 8 hours | 14.9 hours | 1.6% |
| None | 22.5 hours | none |

## Adding to it

A new failure from production goes in `SCENARIOS` in `days.mjs`; a new kind of trouble goes in `TROUBLE` there and
`#happen` in `world.mjs`. `world.items` holds every item that reached a box, for checking that a signal arrived.
Names and mail are made up, always.

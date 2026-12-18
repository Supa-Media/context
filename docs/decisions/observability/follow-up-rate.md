# The follow-up fix rate: every pull request says what it follows up (2026-11-27)

Dev2 asked (2026-11-27) how to bring down the bug rate after new features and fixes, and whether it was measured
anywhere. It was not. Tex's stats count people, texts, cost and notes, and tool failures count failed calls, but
nothing counted the pull requests that fix something an earlier one broke or missed. An audit of a week's follow-up
fixes (Nov 20 to 27) found that most of them were one part changed while a part that depended on it was not: a rule
enforced in one place and retold by hand in a prompt, a decision coded twice, a message between two Workers whose
other side was left behind. To tell which fix lowers that rate, the rate has to be counted, split by that kind.

## The rule

- **Every pull request's description carries one `Follows:` line** (`scripts/pr-follows.mjs`):
  `Follows: none`, or `Follows: #N (kind)` when it fixes something pull request #N broke or missed. Several numbers
  may share one kind. The kinds name the hidden link the earlier change did not see: `retold-rule`, `copied-logic`,
  `service-contract`, `shape-assumption`, `lab-vs-live`, `incomplete` and `other` (meanings in the script).
- **Fast repository guards fails a pull request without a readable line.** Editing the description re-runs only the
  guards (`scripts/pr-description.mjs`). Locally, an
  empty description passes, because precheck runs before the pull request exists.
- **After the merge, `pr-follows-label.yml` labels the pull request** `follow-up:none`, `follow-up:<kind>`, or
  `follow-up:unstated` when the line was missing (a pull request merged before this rule, or a bypass).
- **The GitHub data source keeps the label as `follow_up`** in `pull-requests.csv` (`apps/mcp/src/data/connect/github.js`).
  It reads the label, which is metadata, and still never a body (data-and-metrics.md). Any team's repository can use
  the same `follow-up:<kind>` convention.
  A pull request merged before the labeller began (2026-11-27) has no label on GitHub, so its
  `follow_up` stays blank by design: the sync has nothing to read for it, and it is in neither count below.
- **The metric lives in the workspace's DevOps area beside Open to live:** follow-ups of all pull requests that
  state one, over a rolling 7 days,
  `count(github/pull-requests.follow_up where follow_up != none and follow_up != unstated) ÷
  count(github/pull-requests.follow_up where follow_up != unstated)`, with a chart by kind. A pull request with no
  label (empty `follow_up`) or an `unstated` one is in neither count; the count of `unstated` is shown beside it,
  so a rule nobody follows is visible.

## What a simplification would cost

- Inferring follow-ups from titles or "since #" in bodies: in the week measured, 85 of 676 bodies said "since #",
  most of them automated promotions naming the main they were made from. A guess would move with wording, not bugs.
- Making the line optional: the rate would measure who remembered, not what broke.
- Reading the body in the data source: the source's promise is that no body is read; a label keeps it.

`node scripts/pr-follows.mjs --self-test` and the `follow_up` case in `apps/mcp/test/dataSyncGithub.test.mjs` fail
when the line stops being read or the label stops being kept.

## The most repeated kind, and its first guard: workflow steps get a test or a stated run (2026-12-05)

Bug Basher as DevOps lead, on Hermes's ask t_auyt (the rate stood at 30% against a target under 5%). From Nov 28 to
Dec 5, `incomplete` was 136 of the 162 follow-ups merged into Context and Tex. Half of those were opened within an
hour of the pull request they followed, and 55 of 138 followed a pull request that was itself an `incomplete`
follow-up: chains, each fix finding the next missed case on main.

The shape that repeats most in those chains is inline workflow shell. A `run:` step is the one code here that
nothing runs before main does: its first run is a schedule, a dispatch from main or a deploy. 27 of the 69 Context
pull requests an `incomplete` follow-up named had changed a workflow, against 11 of 60 that needed none. Run over
the same week, the guard below flags 17 Context pull requests, and 15 of them were followed by a fix (the splice
scan chain #164 to #175, the auto-merge sweep #253 to #277, the tex-folder sweep #23 to #77).

- **`scripts/check-workflow-step-tests.mjs`, in Fast repository guards:** a pull request that adds 6 or more lines
  of shell logic to one workflow's `run:` steps (not blank, not a comment, not one plain call of a script, which
  has its own tests) must change a test file that names that workflow's file, or carry a description line
  `Workflow step tested: <the branch run's link, or how it ran>`.
- **The test's shape** is `scripts/auto-merge-sweep.test.mjs`: extract the step's own shell from the workflow and
  run it with a stub `gh` on PATH, so the test reads the workflow's text rather than a copy. Moving the logic into a
  script with its own test also passes, and is usually better.
- **Why a line and not only a test:** a step that talks to a live deployment cannot always be stubbed. A run on the
  branch (`workflow_dispatch` with `ref`) is a real run before main; saying so is the cost, and the reviewer and the
  rate can both see it.

What a simplification would cost: dropping the line makes a live-only step unmergeable; dropping the guard returns
workflow steps to being tried on main. `node scripts/check-workflow-step-tests.mjs --self-test` fails when the run
blocks, the added lines or the exemption stop being read.

## The second guard: an `incomplete` follow-up proves its case (2026-12-05)

Bug Basher as DevOps lead, the fix-rate step committed to Hermes. From the workflow-step guard's merge (05:34 UTC)
to 16:00 UTC on Dec 5, 26 of the 57 pull requests merged into Context and Tex were follow-ups, 23 of them
`incomplete`, and only one touched a workflow. Most came in chains (context#307, #310, #312; tex#508, #523, #526,
#549; tex#492, #536, #543), each fix finding the next missed case on main.

- **`scripts/pr-follows.mjs`, in Fast repository guards (and Tex's Typecheck and test):** a pull request whose
  `Follows:` kind is `incomplete` must add or change a test, or carry a description line
  `Missed case tested: <the run's link, or how it ran>` (`Workflow step tested:` counts too). A test is a test file
  (`*.test.*`, `*.spec.*`, a `test/`, `tests/` or `__tests__/` folder), a case a test reads (a `cases/` folder, a
  bench `cases.json`), or a case added inside a script's own `function selfTest(`. A deleted test does not count.
- **A revert needs neither:** a line of its own `Reverts #N` says the pull request removes the change rather than
  finishing it.
- **Editing the line re-runs the guards** (`scripts/pr-description.mjs`), like the `Follows:` line.

Backtest, over every `incomplete` follow-up merged Nov 28 to Dec 5 (93 in Context, 70 in Tex): it flags 16 (context#129,
#138, #142, #165, #167, #173, #175, #180, #272; tex#433, #436, #459, #472, #476, #480, #490), and four of them were
themselves followed by another fix within the chain (#165, #173, tex#433, tex#472). Dec 5's 24 after 05:34 UTC all
pass: each changed a test or was a revert. So this holds the floor (a fix with nothing that runs its case cannot
merge); it does not make the test catch the next case, and today's chains had tests and still grew.

What a simplification would cost: dropping the line makes a fix whose case only a live run can show unmergeable;
dropping the revert exemption slows the 15-minute revert. `node scripts/pr-follows.mjs --self-test` fails when the
kind, the test paths, the selfTest range, the line or the revert exemption stop being read.

## The third guard: every follow-up runs its fix for real before it merges (2026-12-05)

Bug Basher as DevOps lead, the step committed to Hermes in t_auyt at 3:43 PM ET, when the rate stood at 31% and was
still rising after the two guards above. On Dec 5, 45 of the 121 pull requests opened in Context and Tex were
follow-ups (Context 27, Tex 18; 37 `incomplete`). 17 of the 45 fixed a pull request that was itself a follow-up, and
24 were opened within an hour of the merge they followed (median about 15 minutes). The tests were there: what found
the next case was the first real run, on staging, in production or in a workflow run (context#282, #292, #297, #298
ran out of memory in production; tex#561, #568, #570 waited on the staging runner; context#267, #284, #286, #288 were
read off production screenshots).

- **`scripts/pr-follows.mjs`, in Fast repository guards:** a pull request whose `Follows:` line names a pull request,
  of any kind, carries `Ran for real: <link>`. The link is a run of this repository's Actions on this branch (a
  `workflow_dispatch` with `ref`, a staging or preview deploy) or this pull request's own preview
  (`https://pr<N>.preview.context.lc`). CI reads the run with the workflow's token (`actions: read`) and refuses one
  on another branch, one that does not exist, or a run of Fast repository guards itself. A test change does not
  replace it: a follow-up needs both what the second guard asks and this.
- **A revert needs none:** a line of its own `Reverts #N`.
- **Main only (Bug Basher, 2026-12-07):** a follow-up that changes only `.github/` and `scripts/`, whose run can only
  start from main (a harness that needs a deploy key branch code never meets, context#448), may say
  `Ran for real: main only, <why>` with a reason of 20 characters or more. A change to anything the product ships
  still needs a run before the merge.
- **The bot runner (Dev2, 2026-12-17):** `infra/bot-runner/` joins that list. Its containers run only in production,
  and no preview or staging deploy starts one, so there is no run to link before the merge. Its tests (fake CLIs on a
  real shell and helper pool) are the check, and the line still gives the reason.
- **Editing the line re-runs the guards** (`scripts/pr-description.mjs`).
- **Reach:** from Dec 1 to Dec 5, 111 of 288 merged Context pull requests and 71 of 308 Tex ones were follow-ups; each
  would have needed the line. Whether it turns the rate is measured by the share of follow-ups that follow a
  follow-up, which stood at 17 of 45 on Dec 5.

What a simplification would cost: accepting words without a link, or a run on another branch, lets a fix merge with
nothing having run it outside tests, which is the chain's link. `node scripts/pr-follows.mjs --self-test` fails when
the line, the link forms, the branch check or the revert exemption stop being read.

## A refusal is not dodged by calling the change new (2026-12-06)

Steve Jobs, t_3kpl ("A: yes, PRIORITY"), on Bug Basher's count for Hermes (t_bfqi). Both guards above fired
(context runs 47618840562 and 47592472189; tex runs 47591318187, 47572237508, 47571009834 and 47627854474), but follow-ups
of follow-ups rose to 6 of 14 since Dec 6 00:00 ET (43%, against 38% on Dec 5). context#348 was refused for having
no `Ran for real:` line, switched to `Follows: none`, and merged. It then rooted 9 follow-ups (#357, #363, #364, #376,
#378, #380, #382, #384 and their chain). tex#583 did the same.

- **`scripts/pr-follows.mjs`:** when the description says `Follows: none`, the guard reads the annotations of this
  workflow's failed runs on the same branch. If one of them is a follow-up refusal ("This follow-up shows no run of its
  fix", "This pull request is an incomplete follow-up"), the description needs `Not a follow-up because: <why>`.
- **That line labels the pull request `follow-up:other`**, so a change that was refused as a follow-up still counts
  in the rate whatever it is called.
- **Backtest:** run against context#348's branch, it reads 4 refusal annotations and refuses #348's merged description.
- **Fails open on a read error** (a warning, not a refusal): this is a guard against a dodge, and a GitHub outage
  should not block every `Follows: none` pull request. It needs `checks: read` for the annotations.

What a simplification would cost: dropping the branch read lets a refused follow-up pass as new work, and dropping the
label lets the reason line hide it from the rate. `node scripts/pr-follows.mjs --self-test` fails when the refusal
messages, the reason line or the label stop being read.

## The next planned piece of a project is not a follow-up: `Part of: #N` (2026-12-08)

Steve Jobs, t_yg16 (Option A, low priority), on Bug Basher's read of Dec 5 to 8: 354 merged pull requests, 124
follow-ups, 101 of them `incomplete`, and about 35 of those 101 were the planned next part of a series, not a fix of
something missed. The rate counted planned work as misses.

- **`Part of: #N`** goes with `Follows: none` and names the one earlier piece this pull request continues. It labels
  the pull request `follow-up:part-of`.
- **The guard against gaming (Steve's condition):** it counts only when this pull request's `Project:` line and #N's
  name a project id in common. Fast repository guards reads #N's description through the API
  (`pull-requests: read`) and refuses the line otherwise, or when #N cannot be read: unlike the refusal read
  above, it fails closed, because the line is an exemption. A `Part of:` line beside `Follows: #N (kind)` is refused.
- **The timeline half** ("the piece is in that project's timeline") cannot be checked in CI, which cannot read the
  workspace. It is checked at the metric read: a `part-of` pull request whose project's timeline does not list the
  piece is counted back as a follow-up.
- **A refusal still wins.** After a follow-up refusal on the branch, `Follows: none` still needs `Not a follow-up
  because:`, and that line keeps the label `follow-up:other`, so a refused follow-up cannot become `part-of`.
- **Two rates, side by side.** The raw rate is the one above, with `part-of` counted as a follow-up, so it stays
  comparable with every week before this line. The reclassified rate leaves `part-of` out of the numerator:
  `count(follow_up not in (none, unstated, part-of)) ÷ count(follow_up != unstated)`. Both are reported, never the
  reclassified one alone.

What a simplification would cost: dropping the project check lets any follow-up call itself the next piece; reporting
only the reclassified rate hides the change in the definition. `node scripts/pr-follows.mjs --self-test` fails when
the line, the shared-id check or the label stop being read.

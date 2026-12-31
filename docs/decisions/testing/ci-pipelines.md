# CI pipelines

_Decided 2026-09-28. See [testing and guards](../testing.md) for the broader
test policy._

## One check before a merge

_Asked for by Dev2, 2026-12-24: "why can't we just have 1 workflow that is the
same as pnpm check"._ A pull request waits for one check, `Merge check`
(`merge-check.yml`), which runs `pnpm check`, [in parts](#the-merge-check-runs-in-parts)
since 2026-12-31 (`pnpm precheck`
stays as an alias for the same script, `scripts/precheck.mjs`, and Tex's
repository uses the same `pnpm check` name): every fast
guard (leaked secrets, public values, keys near branch code), the app
typecheck, the architecture check, the gateway's integration suite when the
gateway or what it is built from changed (most of the privacy and tenant
isolation tests, about ten seconds), the Convex deploy typecheck when a change
touches the convex list in `.github/change-filters.yml`, and the gateway,
mobile and Convex tests the change reaches, up to precheck's caps. It is the only name branch protection
requires.

A change to the title, the description or a label starts a new Merge check and
cancels the one under way, which takes GitHub up to 18 seconds. An old run that
finished green in that time could let auto-merge through, so the check notes the
three before any guard reads them and compares them in its last step
(`scripts/check-pr-unchanged.mjs`, 2026-12-25). Dropping either step, or putting
anything slow after the last one, opens that gap again; its self-test fails.

Everything else runs on main, in `full-checks.yml`. Two runs go at a time at most
([two lanes](#main-tests-two-groups-of-merges-at-once)), and merges that land
meanwhile wait as a group and are tested once, on the newest. Production deploys
only a commit that run passed on.

**Why.** Before this a pull request ran 45 to 62 jobs, 23 to 53 minutes of
machine time, and took about 50 minutes from push to merge, most of it waiting
for a machine (four merged pull requests, 2026-12-24). Every merge then ran
about 30 more.

**What a merge no longer proves.** These are found on main, after the merge and
before a deploy:

- tests past precheck's caps (100 gateway, 150 mobile, 60 Convex files), and
  tests that depend on a file by a computed path;
- lint of files the change doesn't touch, and the size of the web app's first
  load;
- the iPhone and Android bundles, the Mac app starting, the Messages extension,
  and the editor and plugin sandbox in Safari's engine;
- the edge and email Workers, the desktop app, the CLI, the machine runner and
  the smaller packages.

The Convex typecheck was on this list for the first two hours. Vitest strips
types, so a wrong type in a Convex test (#1887) passed the merge check, turned
main red and held every deploy after it. It adds no wait to a check that has
main's saved result, because the tests beside it take longer
(`scripts/precheck-convex.mjs`; `precheck-tests.test.mjs` fails if it is dropped).

Lint left the list on 2026-12-31, after unused names turned main red twice in one
night (#2729, #2912). `pnpm check` lints the app files a change touches, a few seconds,
and the whole app only when the lint setup changed (`scripts/precheck-lint.mjs`).

So main is sometimes red, and the answer is to undo the merge. The red run lists
the merges since the last green one. Nothing deploys until main is green again.

**Undoing it is one press** (Seyi, 2026-12-24). `revert-red-main.yml` runs after
every full run on main that passed or failed, and acts on a red one
(`scripts/revert-red-main.mjs`). The suspects are
the merges from the last green run up to the first red one; merges that landed on
an already red main are not what turned it red. When there is exactly one and no
full run is still going, it opens that merge's revert as a draft pull
request from `revert-main-<sha>`, with "Reverts #N" on a line of its own. Marking
it ready undoes the merge, through the same Merge check and auto-merge as any
other change. With several suspects it opens nothing, and its run summary lists
them with the command that reverts one:
`gh workflow run revert-red-main.yml --ref main -f target=<#PR or commit>`.
It never merges and never pushes to main, and it opens nothing when a pull request
already came from that branch (open, closed or merged), an open one already
reverts the same pull request, the merge is itself a revert, or the revert does
not apply cleanly. It holds `GH_ADMIN_TOKEN`, because a pull request opened with
`GITHUB_TOKEN` starts no checks; it runs main's copy and checks out main, so the
token never meets branch code (`trust.mjs`). That token's hourly API limit is
shared with everything else on its account and can be spent, so a rate-limited
call waits for the reset, up to 62 minutes in all, instead of ending the run with
nothing opened. The same workflow mails the bots that must act
([red-main-mail](./red-main-mail.md)).
A change that wants the full set first can run it on its branch:
`gh workflow run full-checks.yml --ref <branch>`.

It is the set main runs, so a real browser tests the note editor there and only
when the editor changed. The whole browser suite runs daily; for a branch that
needs it, run that one: `gh workflow run browser.yml --ref <branch>`.

**What got stricter.** Production used to read `ci.yml` alone, so a red gateway,
browser or Worker suite on main did not stop a deploy. Now any red suite does.

**What runs on main and does not hold a deploy.** The session hook's tests
(`cli.yml`) and the web app's first-load budget (`web-budget.yml`) still run in
full on main, and so do the machine runner's Mac tests, but a red one does not
fail the full run: the session hook is published on its own, the budget measures
a size that is not what ships, and the machine runner is released on its own.
Each of those jobs says `continue-on-error`, because a job that calls a reusable
workflow cannot, and the verdict lets their failure or timeout through
(`DOES_NOT_HOLD` in `scripts/full-checks.mjs`). The machine runner's Linux tests
and its end-to-end run still hold the deploy, and
`release-machine-runner.yml` runs the Mac tests before it publishes. It publishes
only when `publish` is ticked, so signing can be tried without a release: every
runner that updates itself has a published one within hours, and none goes back.

What would break if "simplified":

- **A second workflow on `pull_request`** is a second thing to wait for.
  `check-workflow-triggers.mjs` rule P refuses it, and refuses an `if:` or
  `needs:` on the merge check's job, since GitHub counts a skipped required
  check as passed.
- **A suite not called by `full-checks.yml`** runs nowhere (rule F, and
  `check-package-tests-run.mjs`), and one its last job does not wait for could
  fail unseen (rule F).
- **A skipped suite** leaves a run green. The last job of the full set
  (`scripts/full-checks.mjs verdict`) reads every job of the run and fails on a
  skip it does not name.
- **Narrowing a suite on main by the push's own diff** misses the merges that
  waited: GitHub compares with the push before, which may never have been
  tested. The lists in `ci.yml` are `**`, and the browser job compares with the
  last green run's commit (`CI_SCOPE_BASE`).
- **A name a guard reads that `merge-check.yml` does not set** makes the guard
  pass having read nothing. `precheck.mjs --self-test` fails.
- **A secret in a suite.** The full set can be run by hand on a branch, so
  `packages/sandbox/src/trust.mjs` holds it to the rule for branch code.
- **A revert that merges itself.** The revert is opened as a draft, so the
  auto-merge sweep leaves it alone until a person marks it ready. A red main is
  sometimes a flake, and only a person can tell. `revert-red-main.test.mjs`
  fails if the draft, the single-suspect rule or the wait for a running full
  run is dropped.
- **A path-filtered second gate for risky areas** (storage, auth, native
  builds). It is a second thing to wait for, and rule P refuses it. What
  `pnpm check` holds for those areas, and what only main catches, is the list
  above; a change there that wants more runs the full set on its branch.

**Switching over**, once, by someone who can change branch protection: set the
required checks on `main` to `Merge check` alone, merge the pull request that
adds it, then update each open ready pull request from main so it gets the new
check. In between, a pull request with no `Merge check` waits; none merges
unchecked.

Sections below that say what runs "on a pull request" describe the jobs as they
were before this; the jobs are the same and run in the full set.

## The merge check runs in parts

_Dev2, 2026-12-31: "please optimize the dev experience for other threads to ship
fast"._ `pnpm check` is still one command on a builder's machine. On GitHub each
part has a machine of its own (`scripts/precheck-parts.mjs`): `guards`, the guards
that read only the code; `types`, both typechecks, lint, the SDK checks and the
architecture check; and the `gateway`, `mobile` and `convex` tests the change
reaches. The job named `Merge check` starts beside them. It runs `words`, every guard
that reads the title, description, labels or branch, then asks GitHub how the parts
ended, and fails unless each succeeded.

**Why.** On one machine the parts fought for four cores: guards that take about a
minute alone took three to four, and the check 6.3 minutes at the median and 8.4 at
the slow end (47 passing runs, Dec 31). 12 of 19 failed checks were about the
description, said after two to three minutes, and each edit to fix the words ran
every test again on the same code.

**An edit to the words reuses the code's pass.** When a code part passes, it keeps
a note of the commit, the base branch and the time in the Actions cache. A later run
for the same commit and base, within three hours, reads it and stops (`scripts/merge-check-parts.mjs`).
GitHub already lets a commit's green check stand while main moves, so this allows
nothing new, and three hours keeps an old draft from landing on a main it never
met. A push is another commit, so every part runs. `words` never reuses anything.

What would break if "simplified":

- **A code part told about the pull request.** Its pass would be reused after the
  words it judged had changed. A step that sets one of those names in `env:` runs in
  `words`, and the code parts are given none of them.
- **`needs:` on the required job** instead of asking. A job that needs others has no
  check until they end, so after a `hold` label or an edit the older green one would
  still let a merge through for those minutes (found in review). Skipped, it would
  count as a pass.
- **A part missing from the matrix** runs nowhere before a merge.
  `precheck.mjs --self-test` compares the two lists.

## Main tests two groups of merges at once

_Decided 2026-12-31, for Dev2's ask to help every thread ship fast._ With one run
at a time a merge waited for the run before it. Of the 17.7 minutes from merge to
live (median of 70 merges that day), 3.7 went on that wait, 6.7 on the run and 5.5
on the deploy. Main now has two lanes, by the run's number, odd or even; each runs
one and holds one back. Played over the day's merges, merge to green fell from 7.0
to 5.6 minutes at the median. A third lane gained almost nothing.

Every suite still runs on every group, and only a passed commit deploys. What two
runs at once change:

- **An older run can end last.** Promote picks the newest green commit on main, not
  the run that just ended, so an older pass never replaces a newer deploy.
- **A newer run can go red while an older one still goes.** The revert tool waits for
  the older one, since its pass narrows the suspects, so it also runs after a pass.
  Without that, a red newer run whose older neighbour passed would get no revert.
  The first mail doesn't wait, and may name a merge the older run then clears. A run
  cancelled by hand wakes nothing: `gh workflow run revert-red-main.yml --ref main`.
- **More machines at once.** A run is about 55 jobs and 90 machine minutes, and the
  account runs about 60 jobs. One lane per commit would let a burst of merges hold
  every machine while pull requests wait for theirs.

**A Metro cache never feeds a build that ships.** The exports in these checks reuse
Metro's cache, and the comments said a warm export equals a cold one. It does not
when an `EXPO_PUBLIC_` value differs: on 2026-12-31 a web export from the web
budget's cache kept that job's made-up Convex address in the entry file. The checks
are safe, because each cache has one fixed set of values. `build-web.yml` and
`build-mobile-ota.yml` start cold, which is two of their three minutes.

## The machine runner's tests run when the runner changed

_Decided by the owner (Dev2, 2026-12-31): "Can we just cut the fluff on the full
suite"._ Two parts of the full set ran without proving anything about the change:

- **The whole browser suite on a full run by hand.** GitHub gives a called
  workflow its caller's event, so `browser.yml` took a hand-started full run for a
  hand-started browser run. Of 260 full runs on Dec 30 and 31, its first half was
  cut off at its 12 minute limit in 15, all on branches, and each of those had to
  be run again. `full-checks.yml` now says it is the caller (`inputs.called`), and
  a hand-started full run is narrowed against main's last green run, as main is.
- **The machine runner's Rust tests on every merge.** They took about 9 of a run's
  91 runner minutes, were at times the last to finish, and failed in none of those
  260 runs. They now do their work only when `apps/machine-runner` or the protocol
  examples it is built with changed since the last green run.

The jobs still start and report, so the last job's rule on skips is unchanged, and
a base that can't be found runs everything. The runner's end-to-end run is not
narrowed: it runs the gateway, whose code comes from many packages by relative
path, and a scope that named only `@context/mcp` skipped a change to the protocol
both sides speak (found in review).

What this gives up: a browser fault outside the editor is seen by the daily run
instead of on the branch, a new Rust release that breaks the runner's lint shows on
the next runner change, and a red Mac test, which never held a deploy, shows once
instead of on every run. `check-ci-path-gates.mjs` and
`ci-change-scope.mjs --self-test` fail if either is undone.

## Pull-request checks report broadly and work narrowly

Every pull-request workflow still starts on every base branch. Package jobs use
the local `ci-scope` action after checkout, then guard setup, installation and
tests on its `affected` output. The action derives each package's recursive
workspace dependencies from the manifests. Root dependency files, the action,
and the scope checker fan out to every job. An unavailable base commit fails
open and runs the job. Pushes to `main` run as an unconditional backstop.

This keeps required check names present while removing unrelated work. A
router-only pull request runs the router suite and shared repository guards. It
does not install the gateway, desktop, CLI, email, transcription, egress,
Sentry or control-plane test graphs. `scripts/check-ci-path-gates.mjs` names
every scoped job, requires its owning packages and workflow file, and rejects
any expensive step after the detector without the shared condition.

A pull request's scope is the diff between its test merge
(`refs/pull/N/merge`, what every job checks out) and that merge's first parent,
the base branch as it is now. It is not `pull_request.base.sha`: that is the
base as it stood when the pull request was opened or last pushed, so diffing it
against today's merge also counted every pull request merged in between. On
2026-10-14 a phone-only change ran the gateway suite, the Convex typecheck and
the bundle rebuilds for that reason. The `ci-change-scope` self-test pins the
first-parent rule. `ci / Lint` follows the reusable workflow's `mobile` filter
(`lint-filter`), so a pull request that touches no app code does not lint.

## The Convex suite watches the gateway files Convex reaches

_Decided 2026-10-20, from the owner's ask that a texting-assistant change ship
in seconds rather than minutes._ `ci / Test Convex Backend` (about four minutes
across three shards) and the Convex deploy typecheck used to watch all of
`apps/mcp/**`, so every Tex fix under the gateway's agent code paid for both,
although nothing in `apps/convex` imports it. They now watch the gateway files
`scripts/convex-gateway-reads.mjs` derives: every `apps/mcp` file reached by
imports out of any file in `apps/convex`, and every one a Convex file names by a
relative or straight-quoted path. `check-ci-path-gates.mjs` fails when either list stops covering that
set, so a new Convex import of a gateway file is a red guard, not a silent
skip. The Convex tests that read the gateway whole (a glob or directory read:
the privacy engine is declared once, privacy state is read only through its
accessors) are the exception the filter cannot express; Gateway Contracts runs
them on every gateway change, in about ten seconds.

Reversing it to `apps/mcp/**` costs every gateway-only pull request four
minutes. Dropping the derivation in favour of a hand list is the failure the
guard exists for. Sabotage: deleting `apps/mcp/src/privacy/**` from the filter,
or importing an agent module from a Convex test, fails the path-gates check;
declaring `canSee` in an agent module fails `privacyEngine/portParity.test.ts`
in Gateway Contracts.

## The Convex deploy typecheck is cached, and a main push skips it when nothing it reads changed

_Decided 2026-11-17._ `pnpm exec convex typecheck` was about 63 seconds, plus a
22 second install, on every push to main: the job's scope had no `push-diff`,
so the main-branch backstop ran it even when the push did not touch Convex.
Measured over the last 30 main runs, the job's wall time was 2m22 at the
median while `ci / Test Summary` was at 5m12, and the typecheck held a runner
the shards were waiting for. It now diffs a main push the way a pull request
already did (`push-diff`), and `tsc` is incremental with the build info in
the Actions cache, keyed by the lockfile and `apps/convex/tsconfig.json`.
The job still reports success when it skips. The Convex suite on main is
unchanged and still runs the whole suite when its own filter matches.

Dropping the cache, or the incremental flag, puts the full typecheck back on
every Convex change. Skipping the job entirely on main, instead of diffing,
would let a filter bug through. `ci-change-scope.mjs --self-test` fails if a
push with `push-diff` is not diffed, and if one without it skips the backstop.

## The gateway suite runs as two jobs, and its slow file in shards

_Decided 2026-10-20, from the same ask._ `Test Gateway` ran every
`test/run.mjs` entry on one runner, and `test/test.mjs` alone took 85 seconds
because about seventy suites that build worlds of their own ran one after
another behind the shared fixture. Those now live in `test/isolated.mjs`, which
`run.mjs` runs as three shards beside a `test.mjs` that keeps only what reads
the shared fixture; within a shard suites still run one at a time, so a suite
that swaps `globalThis.fetch` still owns it alone. And the `node --test` half
(`test/unit.list`) runs as `Test Gateway units`, on its own runner, because
the entries together were bound by four cores, not by the slowest one.
`pnpm test` locally still runs everything.

Folding the suites back into `test.mjs` costs every gateway pull request about
a minute. A suite that reads the shared fixture (`call`, `contextStore`,
`controlPlane` from `harness.mjs`) belongs in `test.mjs`; in a shard it would
read an unseeded fixture and fail, which is the signal. Sabotage: a suite in a
shard that throws fails `run.mjs integration` with a non-zero exit.

## The gateway's unit files run in three slices

_Decided 2026-11-02, from the owner's ask that CI for a Tex change be "super
super quick"._ After the split above, `Test Gateway units` was the longest
check on every gateway pull request: about 110 seconds of `node --test` over
358 files on one four-core runner, against 65 for `Test Gateway`. It ran as
three slices, about 40 seconds of tests each at the time.

_Amended 2026-11-17._ The last 30 pull requests measured about 90 to 110
seconds of tests on each of those three slices, and the summary check's wall
time was 2m41 at the median and 4m40 at the 90th. Six slices,
`Test Gateway units (1/6)` to `(6/6)`, each `pnpm test:unit INDEX/6`, halve
the files on a runner. One job still named `Test Gateway units` is red unless
every slice passed. `pnpm test` and `pnpm test:unit` with no slice still run
everything. The required check stays `Test Gateway`, which is the integration
suite, not a slice name.

_Amended 2026-11-29, back to three._ Six slices held about 75 to 117 seconds
of tests each, but with `Test Gateway` and the summary job they were eight
runners per gateway pull request against the free plan's 20 at once, and on a
busy evening late slices queued for over 10 minutes (`(4/6)` and `(6/6)`
at 10.7). Every other job in `mcp.yml` and `fast-guards.yml` carries a required check name, which only a job of its
own can report (a fork's token cannot post one), so the slices were the only
runners to give back. Three slices, `Test Gateway units (1/3)` to `(3/3)`, run
about three to four and a half minutes each, inside the 10-minute timeout.

Dropping a slice silently, or folding them onto so few runners that one nears
its timeout, puts those files on the queue in front of the required checks. `check-ci-path-gates.mjs`
(`assertUnitSlices`) fails when the matrix is not 1 to N, when the run or the
name does not say `/N`, or when the summary job stops waiting for the slices,
because any of those runs some files nowhere.

## A Worker's secrets go up in one request

_Decided 2026-11-02, from the same ask._ The production gateway deploy spent
about 24 of its 70 seconds in ten `wrangler secret put` calls, each its own
Wrangler start and its own new Worker version. The gateway and its screenshot Worker, on staging and production, now send theirs as
one `wrangler secret bulk`, fed by `scripts/worker-secrets.mjs` (`NAME`
required, `?NAME` optional, `!NAME` optional with a warning, `TARGET=SOURCE`
renamed). Values go through the environment and a pipe, never argv or a log.
`deploy-plan.mjs` counts that script as an input of those components.

The secrets are sent on every deploy, not only when they change (the owner
asked, 2026-11-02): Cloudflare returns secret names, never values, so finding
out whether anything changed costs a call as long as sending them (about three
seconds), and skipping would leave a secret changed or lost in Cloudflare
wrong until the next change here. `check-workflow-secret-order.mjs` treats
`secret bulk` as a push, and `check-wrangler-vars-not-secrets.mjs` reads the
names off the `worker-secrets.mjs` line; each self-test has a case for it.

## Per push, a real browser tests only the note editor

_Decided by Dev2, 2026-10-07: "we don't need the browser to test settings
panels etc, only super critical things like the note editor and changes to
that, everything else can use regular unit testing."_

The browser build is made once per configuration and passed to its test jobs as
an artifact. On a pull request or a push to main:

- Note editor in WebKit runs the editor's own specs (`editor`,
  `editorFormatting`, `callouts`, `tables`, `comments`) in one job, and only
  when the editor or what it is built from changed.
- The CSP candidate runs in two jobs on the same scope, side by side: Script
  policy enforced in WebKit (production's headers, then `script-src`
  enforced) and Style nonce enforced in WebKit (the whole policy with a style
  nonce per response, its offline replay, and the diagram page's own policy).
  They were one job until 2026-11-05, when it ran five and a half minutes and
  was the longest check on any pull request that reached the editor; split,
  each runs in about two and a half. `Editor in WebKit` requires both, and
  `scripts/check-ci-path-gates.mjs` fails if it stops requiring either or if
  their specs drift from the scope.

Once a day (and on demand):

- Full WebKit runs every spec in two shards with one merged HTML report.
  Settings, panels, plugins, casts, phone screens and the rest are proven here
  and by their unit tests, not per push.
- Offline Chromium proves the service-worker reload Playwright WebKit cannot
  perform offline.
- Collaboration Chromium (collaboration.yml) covers storage recovery,
  two-editor convergence, presence, offline edits, rename, trash, restart,
  revocation and stalled connections against a local gateway and local R2.

The editor job is scoped by file. Its scope step's `entries` are the web
editor, the native one in its WebView and that WebView's entry, followed
through imports by `scripts/import-reach.mjs`. The specs, their harness and the
fixture route are named in `paths`. A push to main is diffed against the
commit it replaced (`push-diff`), so a merge that does not touch the editor
runs no browser at all either (Dev2: "there should be NO browser test when we
aren't touching the editor"). Replayed over the 111 merges before 2026-10-07,
22 ran it, most of them real editor changes; the rest were a dependency bump
or a change to the CI scope tooling itself. The old per-push trigger ran the
full suite on 43.

A type-only import (`import type … from`, `export type … from`) is not
followed, since it is erased before anything runs. Until 2026-11-05 it was:
the editor's context menu named `MenuItem` from the file tree's menu by type
alone, which pulled the tree menu, folder jobs and the folder icon list into
the editor's scope (280 files, now 228). A change to two lines of that icon list ran the editor's browser tests for it (Dev2: "why would a tex change
trigger a browser job?"). `ci-change-scope.mjs --self-test` fails if the icon
list comes back into the editor scope.

The scope fails open:

- a workspace package with no `main` to follow counts whole (one with a `main`
  is followed file by file: the editor imports five files of
  `@context/shared`, and claiming all of it ran the editor tests on every
  website change);
- top-level build configs of the app an entry lives in count (`metro`,
  `babel`, `app.config`, `package.json`), but not its lint, test-runner or
  store configs, and not an asset nothing imports; an app the walk only passes
  through (the editor imports the gateway's form grammar) counts only the
  files reached in it;
- root dependency files and the scope tooling count everywhere.

The path guard pins the entries, the trigger, the daily gate on the full and
offline jobs, and that the editor job runs exactly the specs its scope watches.
The scope self-test fails if a shared file the editor does not import matches.

The WebKit and Collaboration jobs use
`mcr.microsoft.com/playwright:v1.56.1-noble`, which matches the repository's
Playwright version. They do not download browser binaries during the run. A
Playwright version bump must update the package and image together; the CI path
guard pins the image and the shard/report topology.

## Measured browser baseline and runner decision

The first three full Browser CI runs on GitHub's standard public-repository
runner started after 4, 18 and 42 seconds. Their build-plus-two-shard critical
path was 4m04s, 4m14s and 4m36s. In the latest of those runs the two actual
WebKit test phases were 71s and 90s; the rest was checkout, dependency restore,
the single export, container startup and report handling. Three samples are not
an adoption benchmark, but they show both remaining facts: the tests are now
bounded, and standard-runner queue time still misses the 15-second p90 target.

Do not move the required checks from GitHub Actions yet. On 2026-09-28 the
organization API reported that GitHub-hosted larger runners are unsupported,
and the repository reported zero self-hosted runners. Neither Blacksmith nor
Depot is installed, so an identical live comparison is not possible without an
organization owner granting a new GitHub App access and accepting its billing.
Marketing numbers are not substituted for measurements.

The candidates, once that access exists, are:

- GitHub's 8-vCPU larger runner. It is the lowest-migration-risk control, but
  [larger runners require Team or Enterprise and are billed even for public
  repositories](https://docs.github.com/en/actions/concepts/runners/larger-runners).
- `blacksmith-8vcpu-ubuntu-2404`. Blacksmith documents sub-three-second Linux
  microVM boot, an 8-vCPU label and a colocated Actions cache in its
  [runner reference](https://docs.blacksmith.sh/blacksmith-runners/overview).
- `depot-ubuntu-24.04-8`. Depot documents the 8-vCPU shape and pricing in its
  [runner reference](https://depot.dev/docs/github-actions/runner-types), while
  its own [troubleshooting guide](https://depot.dev/docs/github-actions/troubleshooting)
  says startup commonly takes 10–45 seconds. That queue range must be measured,
  not assumed to meet this repository's target.

Benchmark the same commit and the same Browser CI workload five cold and five
warm times per candidate. Record request-to-start queue, install/cache restore,
export, test, total critical path and flakes. Adopt a paid runner only if its
median critical path is at least 40% lower than the standard runner, p90 queue
is below 15 seconds, and it introduces no additional failure. Until then the
free 4-vCPU/16-GB public-repository runner remains the baseline; those specs and
free public use are in GitHub's
[hosted-runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).

## Mac jobs are decided on Linux

_Superseded 2026-12-24: no pull request asks for a Mac any more, and each full
run on main uses both ([one check](#one-check-before-a-merge))._

The org has five macOS runners. The desktop launch smoke test and the Messages
extension compile used to run their path filter on a Mac, so every pull
request asked for two Macs to decide to skip; on 2026-11-17 both sat 19 to 22
minutes with no runner and were cancelled. A Linux job, `Which checks this
change needs`, runs the filters, and the Mac jobs start only when they match.
A job skipped by its `if:` reports success, so no required check waits.

## The fast checks run locally before a push

_Decided 2026-11-17, from the open-to-live measurement._ Five of the six pull
requests that took over 30 minutes to reach production had a red-CI fix loop:
the fast guards, the app typecheck, or the architecture check failed after
the push (one failed typecheck and `ci / Architecture check`; two more failed Fast repository guards). `pnpm precheck`
(`scripts/precheck.mjs`) runs those three the way CI does. The guard steps
are every `run:` step of `.github/workflows/fast-guards.yml` except the Node
version line. Three of those steps also
run `git fetch --no-tags --depth=1 origin "$BASE_SHA"`. CI needs that fetch,
because its checkout is already shallow. Precheck has already resolved that
commit as the merge-base, and the same fetch on a full clone writes
`.git/shallow` and cuts history there, so a line that is only that fetch
becomes `:` (an empty `then` is a bash syntax error) and the rest of the
step runs, while a `git fetch` of `$BASE_SHA` with another command chained
after it fails the self-test instead of discarding that command or
shallowing the clone. The app
typecheck is the `mobile-typecheck` job: `pnpm typecheck` with
`working-directory: apps/mobile` and `--max-old-space-size=6144`
(`pnpm --dir apps/mobile typecheck` locally). The architecture check is
`architecture-check: true` on the supa-framework workflow `ci.yml` calls. The
command itself, `pnpm exec supa-architecture-check --base origin/<base>`,
lives in that workflow; precheck runs it against `origin/main` (or `main`
when that is the ref that exists), and lets one new exception through, a new
`Cargo.lock` ([why](../repository-and-review.md#no-handwritten-file-over-1000-lines-and-the-allowance-only-shrinks)). It needs `pnpm install` already. CLAUDE.md
requires it before a push.

The script is the main module only when `fileURLToPath(import.meta.url)` is
`realpathSync` of `process.argv[1]`. Comparing `import.meta.url` to
`` `file://${argv}` `` is false for a symlink or a path with a space, and the
script then exits 0 having checked nothing.

Dropping it, or letting the steps drift from the workflow, puts the fix loop
back. Fast repository guards run `node scripts/precheck.mjs --self-test`. It
fails if a guard `run:` is skipped for any reason other than `node --version`,
if a guard line changes for any reason other than replacing a bare
`git fetch` of `$BASE_SHA` with `:`, if a `git fetch` of `$BASE_SHA` is
not only that fetch, if `mobile-typecheck` stops running `pnpm typecheck` in
`apps/mobile` with `--max-old-space-size=6144`, or if `ci.yml` stops passing
`architecture-check: true`.

_Decided 2026-11-27._ On 2026-11-26, 41 of the 60 slowest pull requests had red CI
before their last commit, and most of those failures were in the gateway, mobile
and Convex suites. So `pnpm check` (then `pnpm precheck`) also runs the test files a change reaches
(`scripts/precheck-tests.mjs`), one suite after another beside the typecheck. The
gateway's import graph is built once from `apps/mcp/test/unit.list`, read with the
rules `scripts/import-reach.mjs` uses, and a test is reached when a changed file is
in its import closure; the nearest tests run first. Mobile asks jest
(`--findRelatedTests`) and Convex asks vitest (`list --changed`), but only when a
changed file matches that suite's list in `.github/change-filters.yml`, and a
suite whose app is absent from the checkout is skipped. The caps are 100 gateway,
150 mobile and 60 Convex files, after the branch's own changed tests, which always
run. The gateway cap comes from a measurement: 200 gateway unit files took 121 s on
four cores, too long to run before every push. A change that reaches more than a cap
usually touches a widely shared module, so the nearest tests run here and the rest are
left to the full checks on main, which run every suite whole. Since 2026-12-24 precheck is also the one check
before a merge. The selection does not see a fixture read by computed path, which the full checks catch.

## Bot machines leave full runs to GitHub

_Decided 2026-12-24 (SUPA-403), from the container bill._ The bots' machines used
681,223 processor seconds in the 24 hours to 7:00 PM ET that day, $13.62 at list
price, against 138,951 the day before. GitHub runs the tests a change reaches before a
merge and every suite on main before a deploy ([one check](#one-check-before-a-merge)),
and this repository is public, so its standard runners cost nothing.

Measured on one bot machine, in processor seconds: 100 gateway test files 160,
10 files 14; the app typecheck 122 in a new worktree and 18 when repeated; the
architecture check 3. Of 30 changes merged before the decision, 15 reached a
gateway test and 14 of those reached over 100, so the cap was the usual size.

On a bot's machine running with `BOT_LEAVE_FULL_RUNS=1`, and nowhere else
(`scripts/bot-machine.mjs`: the runner's `INBOX_BOT` and `/tmp/botrun`, never in
CI). Both runners default to on. The runner sets it independently of the environment
note: the Cloudflare bot runner reads its own `BOT_LEAVE_FULL_RUNS` Worker var
(`"1"` in production, `"0"` in staging and preview in `infra/bot-runner/wrangler.jsonc`)
and the server runner reads `BOT_LEAVE_FULL_RUNS` from its service environment
(`boxes/environment.rs`, forwarded from root by `guard.rs`). Both override any
note variable of that name, so enabling it never edits the shared environment
note or invalidates the login approval. Only the exact runner setting `0` opts out. With the switch on:

- `pnpm check` runs the branch's own changed tests and the ten nearest reached
  ones per suite (`BOT_CAPS`), not 100, 150 and 60. The Convex credential
  reachability guard is outside every cap for a change to any file it reads, on a
  person's computer too. It skips the app typecheck
  only when no changed file is on the `mobile` list in `.github/change-filters.yml`. The
  fast guards, the architecture check and the gateway's integration suite run whole.
- The build lock refuses a whole gateway, Convex or mobile suite, `pnpm test` at
  the root, and `expo export`; `apps/mcp/test/run.mjs` refuses the first when it is
  started directly. Named files, installs, typechecks and small packages' tests run.
- `BOT_FULL_RUN="<why>"` in front runs any of them in full and prints the reason.
  `build:e2e-web`, a whole export, is allowed: screenshots need it.
- Without `BOT_LEAVE_FULL_RUNS=1` none of it runs. `HEAVY_LOCK=0` on the runner
  turns it off on a machine that opted in. A revert reaches only branches that
  take main afterwards, so that switch is the fast way back.
- A preview runner never has it on: `BACKGROUND_VARS` in
  `scripts/lib/previewRunnerTrust.mjs` requires `"0"`.

No check left GitHub: `Merge check` runs the same command there with the caps of
100, 150 and 60 and the typecheck always on, so a red test past the ten shows on
the draft pull request instead of before the push. Removing the limits brings the bill back; the tests
are in `scripts/precheck-tests.test.mjs` and
`infra/bot-runner/test/heavySlots.test.mjs`.

## The mobile suite runs in six shards

_Decided 2026-11-17._ `ci / Test Mobile App` was three shards. On the pull
requests that ran it, shard 1 spent about 78 seconds in tests and the other
two 42 and 57, and `ci / Test Summary` waits for the slowest. Six is the
most the reusable workflow's matrix allows (`mobile-test-shards`). The
summary check's name does not change. The Convex suite is already at that
cap of six; raising it is a change in supa-framework, which this repository
calls at `@main`.

Folding the mobile suite back to one runner puts about three minutes of Jest
in front of `ci / Test Summary` on every app change.

## Required checks run on the merge queue's trial commit

_Decided 2026-11-17._ Main does not require an up-to-date branch, so two pull
requests that are each green can land one after the other and leave main red:
neither was ever tested with the other. GitHub's merge queue closes that. It
builds a trial commit for each queued pull request (a merge group: main, the
pull requests ahead of it, then this one), asks for the required checks on it
(`merge_group`, `checks_requested`) and merges only what passed there.

Every workflow that grades a pull request (since 2026-12-24, `merge-check.yml`
alone) therefore also listens for `merge_group`. A required check whose workflow does not listen never reports,
and the queue waits on it until it times out with nothing red to read.
`check-workflow-triggers.mjs` rule M fails a workflow that has
`pull_request` and not `merge_group`, or that filters it; rule B fails a
deploy workflow that has it.

What each check did there before the one check (now only the last applies):

- **Jobs scoped by `ci-scope`** diff the merge group against the commit it was
  built on (`merge_group.base_sha`), which is this pull request alone on the
  tree it will land on. The pull requests ahead were proven by their own
  groups, and the queue rebuilds a group when one ahead of it drops out. A
  payload whose head is not the checkout names no base, and the job runs.
- **Jobs scoped by `dorny/paths-filter`**: the machine runner passes the same
  base. The app typecheck, the native bundle and the Mac decision in `ci.yml`
  pass none, so the action diffs the group against where it left main: this
  pull request and the ones queued ahead of it. That runs a job more often
  than it must and never less. `ci.yml` is at its 1,000-line limit, and three
  `base:` lines did not fit.
- **`ci / Test Summary`** is supa-framework's reusable workflow, which treats
  anything that is not a pull request as a push: it lints, runs every Convex
  shard and checks the whole tree. Scoping it is a change there.
- **Fast repository guards** grade the merge group's diff, and read the
  description of the pull request the group was built for. The event carries
  no pull request, so the number comes from the branch name
  (`gh-readonly-queue/main/pr-<n>-<sha>`, `scripts/merge-group.mjs`). A
  description that cannot be read fails the step; it is never graded as empty.

A merge group never deploys. Deploy workflows are `push`-only, and
`promote-production.yml` starts production only for a CI run whose event is
`push` on `main`. A merge group's CI run wakes that workflow and its job is
skipped.

Turning the queue on is a branch-protection setting, made after this landed.
Dropping `merge_group` from a required check's workflow while the queue is on
stops every merge. `merge-group.mjs --self-test` fails if a newer failed run
would lose to an older pass, or if a branch that only resembles a queue
branch named a pull request; `ci-change-scope.mjs --self-test` fails if a
merge group were diffed without its head being the checkout.

## Test workers fit the box they run in (2026-12-26)

A bot's box on our server sees all 16 of its processors and 6 GB of memory. The test runners count processors, so they
started 6 to 15 workers there. In a 6 GB box with an empty Jest cache, 330 of the app's test files at 6 workers had 3 and
4 workers killed for memory and lost their test files; 3 workers had none killed but held 5.4 GB. Jest also starts a
worker afresh once it has grown past 1 GB, and then 3 workers held 3.6 GB in the same time. Processor time was about
the same, so this stops false failures and does not make room for more bots. So `scripts/test-workers.cjs` gives one
worker for each 2 GB, for the app's tests, Convex's and the gateway's (chosen by Dev2). Outside a box the last two keep
their own number. Test: `apps/mobile/__tests__/testWorkers.test.js`.

## The server runs a one-minute check

Decided by Dev2, 2026-12-26: a bot's box on the shared server runs only light checks that steer the change being
written, for a minute at most. In such a box `pnpm check` runs `scripts/quick-check.mjs`; `pnpm check:quick` runs it
anywhere. It runs the fast guards four at a time, the architecture check, the typecheck of what the change reaches and
the nearest tests, which stop at the limit. A test that failed before the limit still fails the check.

- **The typecheck uses TypeScript 7**, the native compiler (`typescript-native`), with its own build info. On four cores
  the app took 9 to 20 seconds, against 83 with TypeScript 5. It reports errors in our files only, because one package
  ships source that TypeScript 7 refuses. TypeScript 5 stays the compiler that decides, on GitHub.
  It lives in `packages/native-typescript`: at the root it replaced the `tsc` that the deploy runs, and one deploy failed.
- **Nothing it leaves out is lost.** GitHub isn't a box, so `Merge check` still runs the whole `pnpm check`, and
  `Full checks` every suite before a deploy. The cost is that some failures show a few minutes later.
- **A whole suite doesn't start in a box** (`refuseWholeSuite` in `scripts/test-workers.cjs`): two boxes running whole
  suites were 77% of all test time in one half hour. `pnpm check --full` and `FULL_TESTS=1` run them on purpose.

Measured on the change that broke `askThreadOwed` (context#2102), in a 6 GB box with nothing saved: the whole check took
293 seconds and 764 processor seconds, the quick one 58 and 166. Both failed on that test. 50 gateway tests is the
fewest tried that includes it (25 did not), and a test holds it. Of 300 failed merge checks in the 29 hours before, 33
had a failing test. Tests: `scripts/precheck-tests.test.mjs`, `apps/mobile/__tests__/testWorkers.test.js`.

## Test files share what they load (2026-12-26)

Most of a test's time was loading the same code again. Two changes keep every test and load it once:

- **Convex**: test files on one worker share one loaded backend (`isolate: false`, the "shared" project in
  `apps/convex/vitest.config.ts`). `__tests__/cleanup.setup.ts` puts back what a file changed and loads the test helpers
  afresh, since a helper's own `beforeEach` would otherwise run only for the first file that imports it. Files that call
  `vi.mock` get a backend of their own. `convexTest.testing.ts` remembers each backend a file opened, so a job still running
  when the file ends finishes first, with no network: one used to call the next file's stand-in `fetch`. 110 files took 90 processor seconds, against 206. All 10,103 tests passed in
  four file orders but one test, `ownStorageMove`, which relied on slow loading and is fixed.
- **Gateway**: the TypeScript and `.wasm` hooks run in the test's own thread (`registerHooks`), not a second one. 60 files
  took 42 processor seconds, against 66.

A Convex test that fails only beside others left something behind: put it back in `cleanup.setup.ts`, or give the file
its own backend in `vitest.config.ts`. `pnpm exec vitest run --sequence.shuffle.files` tries another order.

# This repository is public, and review is self-review

_Moved out of `CLAUDE.md` verbatim. `CLAUDE.md` carries a condensed version of
the same rules; this is the long form, and where they differ in wording they do
not differ in meaning — the standing yes to opening and merging a PR is both
places on purpose._

## This repository is public and AGPL licensed

Open source from the first commit. Since the repository swap (decided by the
owner, 2026-11-29, D5 of the clean split) the code is AGPL-3.0, the same as
Togather, so a hosted fork has to publish its changes; everything released
before then stays MIT. The parts people install or depend on stay MIT, each
with its own `LICENSE`: `plugins/context`, `packages/encryption-decryptor`,
`apps/mobile/modules/context-native-crypto` and the published
`@supa-media/tex-contract`. This supersedes the FSL draft in #4532, which was
never picked. Reversing it (back to MIT) would let a hosted copy of Context
keep its changes closed. That raises the bar in three concrete ways:

- **Assume every line is read by an attacker.** No secrets, no internal
  hostnames, no account identifiers, no customer data — not in code, tests,
  fixtures, comments, commit messages, or docs. Fixtures use obviously fake
  values.
- **Security-sensitive code gets adversarial review, not a skim.** Anything
  touching auth, token handling, tenant isolation, path resolution, signature
  verification, or credential storage must be reviewed for what an attacker
  could do with it — and needs a test proving the attack fails.
- **Self-hosting is a supported path, not a courtesy.** Someone must be able to
  clone this, deploy the gateway, point it at their own bucket, and have a
  working context without us. Keep `apps/mcp` dependency-free and its setup
  documented.

## Every package this org publishes is `@supa-media/*`, through the framework's pipeline

`plugins/context` publishes as `@supa-media/context`. It was `@context-lc/hook`
for one PR, before anyone had asked the question out loud, and then
`@supa-media/context-hook` while all it did was install two session hooks. It
was renamed again (2026-09-22, with the owner's approval) when it became the
installer for the whole `context` plugin; the hook-only name described a part
of it. There is no pass-through package under the old name: 0.1.0 stays on the
registry for the machines that installed it, and `PUBLISHED_NAMES` in
`src/install.js` keeps recognising every retired name so an install replaces
their hook entries rather than stacking a second one. There is
exactly one npm scope this org publishes under — `@supa-media` — and exactly
one pipeline: `supa-framework`'s `release.yml` (changesets + `NPM_TOKEN` via
`NODE_AUTH_TOKEN`, `publishConfig.registry` pointed at
`https://registry.npmjs.org`). A product-specific scope is not a second option
sitting next to that one; it does not exist, in the same way `PRIVATE_TOKEN` /
`TEAM_TOKEN` is not a second auth model sitting next to grants. `context.lc` is
a product name and a domain; it is not an npm identity, and it was never asked
to be one.

`supa-framework` has no `workflow_call` reusable workflow for "publish one
package from a consumer repo" — `release.yml` runs `changeset publish` over
its own monorepo's workspace, which is not this repo's shape. So this repo
keeps its own `publish-cli.yml` rather than calling into the framework, but
aligned to the framework's actual mechanism rather than inventing a second
one: the same `NODE_AUTH_TOKEN`/`registry-url`/`scope` shape `setup-node` uses
in `release.yml` — so the org's existing npm automation token (the one that
already publishes every `@supa-media/*` package from `supa-framework`) is the
one this workflow reads too. Reusing the *value* means reusing the *item* in
each app's own 1Password vault, per `supa-framework`'s "one vault per app"
model: a Secure Note in the `Context` vault, same three fields
(`dev`/`staging`/`production`) as every other secret there, carrying the same
token value already used elsewhere.

The GitHub secret name is `NPMJS_SECRET`, not `NPM_TOKEN` (confirmed
2026-09-07 by reading `supa-framework`'s own `release.yml`, which does read
`NPM_TOKEN` — that name is correct for *that* repo's own vault item). The
`Context` vault's item for this token is named `NPMJS_SECRET`; each app vault
names its own items independently, and `scripts/secrets-allowlist.json` /
`sync-secrets.yml` map an allowlist name straight to the vault item of that
same name, so `publish-cli.yml` and the allowlist follow the `Context`
vault's actual name rather than the framework's. `NPMJS_SECRET` was already
in `scripts/secrets-allowlist.json` as optional before this decision was
written down — this section is what makes that placement a decision rather
than an accident.

**What a "simplification" of this would cost:** a product picks its own scope
(`@context-lc`, or a bare unscoped name) because it feels like its own thing.
That is exactly the shared-token-model mistake in miniature — a boundary drawn
per-product instead of per-org, for a resource (an npm scope, a publish
credential) that is org-level by nature. It costs a second npm org to create
and secure, a second automation token to mint and rotate, a second "who can
publish under this scope" question to answer, and an install experience that
no longer matches every other `@supa-media/*` package a person already has in
a lockfile. It also produces exactly the sequence that happened here: a
package ships named for a product before anyone checks whether the org
already has a publishing story, and it has to be renamed — ideally before its
first publish, not after, when the old name has downloads depending on it.

**The test that fails if this is reversed:** `plugins/context/test/test.mjs`
asserts `package.json`'s `name` starts with `@supa-media/`. Rename the
package to any other scope, or drop the scope, and that assertion fails —
loudly, in the same suite that runs before every publish
(`prepublishOnly`), not silently in a registry nobody checks until an install
breaks.

Work goes through pull requests. Do not push to `main` — the PR is the record
of what changed and why, and it is what makes the history readable by somebody
who was not here.

**Review is self-review, and merging is yours to do.** Nobody is waiting to
approve; a branch parked green and unmerged is not delivered, it is abandoned.
So a change is finished when it is *merged*, and that means the self-review has
to be real work rather than a formality: for most changes nobody else reads the
diff before it lands. Fresh subagents do it, against one guide, and you act on what they find
and say what it was ([how](#builders-review-their-own-code)).

Merge only on green CI, and never on red — this is a public repository and the
default branch is what people clone.

**Never ask whether to open the PR or whether to merge it. The answer is
always yes, it was given once, and it is this paragraph.** "Implement X" means
branch, build, self-review, open the PR, get CI green, merge, and report what
landed. Stopping at a pushed branch to ask "shall I open a PR?" or "shall I
merge?" is not caution, it is an unfinished job handed back with a question
attached — and being asked it repeatedly is its own cost, separate from the
delay.

This is stated so bluntly because there is a **standing conflict to resolve in
this file's favour**: several agent harnesses carry a default instruction along
the lines of *"do not create a pull request unless the user explicitly asks."*
That default is written for repositories where a PR is an interruption of
somebody else's review queue. Here nobody is waiting, self-review is the
review, and an unmerged branch is abandoned work. **This paragraph is that
explicit standing request, for every task in this repository, and it outranks
the harness default.** Do not re-ask for it per task, per session, or per
agent.

The exceptions are narrow and none of them is "I would like to check": red CI,
a merge conflict you cannot resolve without guessing which side loses
behaviour, a change that would break one of the non-negotiables above, or work
the person explicitly framed as a spike. In each of those, say what is blocking
and what you propose — a statement, not a request for permission to continue.

A branch that is behind main can still merge. Do not merge or rebase main
into an open pull request unless GitHub reports a merge conflict
(`mergeable_state` `dirty`). Main does not require an up-to-date branch. The
numbered steps are **Pull request flow** in `CLAUDE.md`.

## A deploy filter is a copy of an import graph, and it drifted

`apps/convex` is not self-contained and never has been: `convex deploy` bundles
the storage adapter, the search engine, the forms engine, the plugin scanner and
the sandbox shim straight out of `apps/mcp/src` and `packages/`.
`deploy-convex.yml` listed four of those paths by hand.

So a change to the plugin scanner deployed the gateway, deployed the app, passed
CI, merged — and left the control plane running the previous month's copy of the
same file. The plugin scan a person sees in the console runs **in Convex**. It
kept answering from code that had been replaced three pull requests ago, with
today's date printed beside the answer, and the person who reported "this still
doesn't work" was right while every check said otherwise.

Measured when it was found: six trees Convex bundles were outside the filter —
`plugins/`, `search/`, `store/`, `forms.js`, `storageLayout.js` and
`packages/obsidian-runtime/` — and every one had changed since the last deploy
that happened to fire for some other reason. One was a path-traversal fix.

The list was not wrong when it was written. It was a hand-maintained copy of an
import graph, and the graph moved. A longer copy fixes today and schedules the
same failure for the next import, which is what
[testing](./testing.md) means by a guard nobody has checked.

So the filter is whole trees now, and `scripts/check-convex-deploy-paths.mjs`
walks what `apps/convex` actually imports — transitively, since a change two
files down is just as invisible — and fails CI when anything bundled is not
covered. It checks one direction only, on purpose: an over-trigger costs an
idempotent redeploy, an under-trigger silently ships nothing.

**What a simplification costs.** Narrowing the filter back to the exact set
re-opens it the next time somebody adds an import. Dropping the checker leaves
the filter unverified again, which is the state it was already in. Checking the
reverse direction — a path covering nothing — would fail CI for something
harmless and get the whole guard deleted.

## Main deploys staging; production follows it unless turned off

Decided 2026-09-22: every merge to `main` deploys staging, matching Togather's
release flow. `Deploy to Production` is an explicit manual action, and refuses
a commit without a successful staging deployment. Component deploy workflows
are reusable jobs called from that action at the same commit. Convex precedes
services, and services precede the web app and OTA. Desktop releases and native
store builds remain separately requested manual actions.

The standing instruction to finish and merge green PRs remains; it no longer
authorizes an automatic production deployment. `production-release.test.mjs`
checks that no deployment workflow except staging has an automatic trigger,
and proves failed, pending and mismatched staging runs cannot pass promotion.

**Amended 2026-10-23 by the owner: production follows staging on every
merge.** `Promote to Production` (`promote-production.yml`) starts `Deploy to
Production` after a green staging run from a push to `main`, once CI on `main`
has passed on the same commit and it is still `main`'s tip. Production's own
check is unchanged and now also requires that CI run
([convex-test-impact](./testing/convex-test-impact.md) says why). The owner
asked for an easy way back to staging as a real stop: set the repository
variable `AUTO_DEPLOY_PRODUCTION` to `off`, and the press is manual again.
`promote-production.test.mjs` pins the trigger, the flag and each condition.

**Amended again the same day by the owner: production deploys beside
staging.** A Tex change should reach production in about five minutes, and
staging (3 to 6 minutes) plus main's full suite (about 3) in front of
production's own 3 to 4.5 cannot. So a merge's `Deploy Staging` run starts
`Deploy to Production` in its first job, with `alongside_staging`, which skips
the staging and CI wait in `production-release.mjs` and nothing else. The
owner chose this knowing a test a pull request's selection skipped can reach
production before main's full run reports it. `AUTO_DEPLOY_PRODUCTION=after-staging`
restores the gated promotion above; `off` makes production manual.
`production-release.test.mjs` pins both lanes.

**And outside staging's queue (2026-11-02).** The start lived in
`Deploy Staging`'s first job, so it waited behind that workflow's
`concurrency: deploy-staging`. With several threads merging, one merge at
10:07 AM ET had its staging run queued behind a ten-minute full staging deploy
and replaced by the next merge's, and production only started at 10:14.
`deploy-production-start.yml` now presses `Deploy to Production` on every
push to `main`, with no queue of its own. Production's own queue collapses a
burst: a dispatch on `main` deploys main as it is when dispatched, and
`concurrency: deploy-production` keeps one running and the newest pending
run. `check-workflow-triggers.mjs` counts `gh workflow run deploy-*.yml` as a
deploy command, and `production-release.test.mjs` pins that the file only
dispatches.

**Amended 2026-11-17 by the owner: production waits for a green main CI.**
The beside-staging lane shipped a commit whose CI on main failed the same
afternoon. `Start Production` is gone. `Promote to
Production` runs on `workflow_run` of CI (push to main, conclusion success)
and of Deploy Staging, and starts Deploy to Production for the newest commit
on main whose CI and staging have both succeeded. That staging gate was
removed later the same day; see the amendment below. The SHA is pinned by dispatching
`prod-deploy/<sha>`, a branch at that commit: `workflow_dispatch` cannot
take a commit, and dispatching `main` would ship the tip at creation time.
The deployment event is not used, because it runs the workflow file at the
SHA and a same-repo branch could carry a modified one. `Deploy to
Production` checks CI and that the commit is still on main again
before it changes anything. There is no bypass of a red CI run. `AUTO_DEPLOY_PRODUCTION=off`
is still the manual press; `after-staging` is no longer a separate lane.

A skipped job inside a green CI run does not block the release, because only
the workflow conclusion is read. A skipped CI workflow is not a success.
`concurrency: start-production` keeps one starter and replaces a pending one,
and the starter that runs re-reads main, so an older CI completion cannot
deploy over a newer green commit. `concurrency: deploy-production` still does
not cancel an in-progress rollout; a newer deployment replaces one that has
not started. The OTA upload is its own workflow, started after the backends
succeed, so it does not hold that queue.
`promote-production.test.mjs` and `production-release.test.mjs` pin the
trigger, the refusal of a red CI, and the pin branch.

The same day, production stopped treating a green staging run as a substitute
for the gateway suite. Staging's copy can be a different commit by the time
production starts, and a cancelled staging run never ran it. The suite runs
on the commit being deployed, beside Convex, and only the gateway deploy
waits for it. A failed suite fails the release.

**Amended later the same day by the owner: staging does not gate production.**
The first hundred customers do not need a staging stop, and collapsed or
still-pending staging runs were holding every release. `Promote to
Production` listens only to CI on a push to `main` and deploys the newest
commit whose CI succeeded. `Deploy to Production` no longer requires a
staging run, on the automatic path or the manual press. `Deploy Staging`
keeps running on its own. A red CI run still does not deploy.

**Amended 2026-12-24 (Dev2): "CI" above is now the full set.** `Promote to
Production` and `Deploy to Production` read `full-checks.yml`, which runs every
suite on main, where they used to read `ci.yml` alone. A pull request waits for
one check ([one check](./testing/ci-pipelines.md#one-check-before-a-merge)).

A queued deploy of an older commit is cancelled when a newer one is green.
`concurrency: deploy-production` already drops a pending run, and
`promote-production.mjs` cancels one too, so the replacement does not depend
on that. A deploy that has started is not cancelled, because it may already
have shipped a component. GitHub shows a run as `queued` between its jobs, so
"started" means one of its jobs has started, not the run's own status (run
51494745887 was cancelled halfway on 2026-12-24). Its first step reads main again and stops, before
the plan, when a newer commit already has green CI. Once, two deploys of
older commits ran to completion after the newer commit was green, and the
merge waited 14.6 minutes to start. Stopping at that step releases the queue
in the time the check takes. The `validate` job needs `actions: write` for
that cancel; `actions: read` makes the POST a 403 and the run a failure.
`promote-production.test.mjs` pins the cancel,
and `production-release.test.mjs` pins the stop.

The import-coverage guard now checks `deploy-staging.yml`; its unfiltered main
push covers every bundled file, including future packages. Production deploys
the whole backend when explicitly promoted, so it has no path filter to drift.

**Amended 2026-12-17 by the owner: staging is skipped on merges, not deleted.**
With about 15 users, staging deploys on every merge were not worth their time
and CI cost. `Deploy Staging` and the other staging workflows stay intact but
run only by hand (`workflow_dispatch`). Production still follows a green main
CI. Behavior changes ship behind staff-first flags (`staff`, live check,
`all`). The import-coverage guard passes when staging has no push trigger,
since there is no automatic staging deploy left to under-trigger.

## No handwritten file over 1,000 lines, and the allowance only shrinks

Decided 2026-09-24. The gateway entry reached 14,515 lines and 140 tracked
files passed 1,000, because nothing stopped a file from growing. The policy is
now a check, not a convention: `pnpm architecture` (Supa Framework's
`supa-architecture-check`, configured by `architecture.config.json`) runs
locally and as `ci / Architecture check` on every pull request.

- Over 500 lines is reported; over 700 needs a `reviewed` reason; over 1,000
  fails unless the file is in `baseline`, the legacy allowance recorded when
  the check was adopted. A baseline number may only go down, and an entry must
  be removed once its file is under the limit.
- On a pull request the check compares against the base branch: a new
  baseline entry (including a big file renamed to a new path), a raised
  number or threshold, a new `exclude` pattern, or a new `generated` entry
  fails. Adding a generated exception is a deliberate separate change run
  with `--allow-generated-change`, never in CI, with one exception below.
- A new `generated` entry for a `Cargo.lock` beside its `Cargo.toml` passes
  `pnpm check`, so a new Rust app can merge. Cargo writes that file, and the
  required check can't be overridden, even by an admin. The tool's flag accepts
  every new `generated` entry and `exclude` pattern at once, so
  `scripts/precheck-architecture.mjs` passes it only when nothing else is new.
  (Torvalds, CTO, 2026-12-25.)
- `generated` lists machine-written files with the command that writes them:
  the lockfile, the editor bundle, the reserved-name list and the design
  snapshot HTML under `docs/design/`. Those are regenerated, so splitting them
  by hand would be undone by the next run.
- Meeting the limit by minifying, collapsing statements, putting code in
  strings, or cutting a file into numbered fragments defeats the point. Split
  by responsibility, keep the old path as a small facade where callers depend
  on it, and move comments with their code.

**What a simplification costs.** Dropping `--base` lets a pull request raise
its own allowance. Letting the baseline grow turns the ratchet into a list of
permanent exemptions. The check's own tests, in the framework's
`packages/scripts/__tests__/architecture-check.test.js`, fail if a 1,001-line
file, legacy growth, a rename, an inflated baseline, a raised threshold or a
new exclusion passes.

## A list every branch adds to is one entry per line, merged by union

On 2026-10-15 about six threads were landing at once, and the gateway's
`test:unit` script held all of its test files on one line of
`apps/mcp/package.json`: any two branches that added a test conflicted there,
and a branch with a conflict gets no CI until someone merges `main` back in.
That file and `docs/decisions/README.md` were each touched by 11 of the last
50 merges. The test list now lives in `apps/mcp/test/unit.list`, one path per
line, and both files carry `merge=union` in `.gitattributes`, so a local
`git merge origin/main` keeps both sides' new lines without stopping.

The cost of a union merge is that it never refuses: two edits to the same
line both survive. That is fine for an index of titles and for a list of test
files, and `test/run.mjs` drops duplicates and fails on a path that no longer
exists, so a stale line is loud rather than silently skipped. Do not put a file
where the order or the syntax matters (JSON, code) under `merge=union`. GitHub's
own merge button does not read `.gitattributes`; the merge that matters is the
one a branch makes when it brings `main` in.

Reversing it (putting the list back on one line) brings the conflicts back,
and `test/run.mjs` throws if `test/unit.list` is missing or empty.

## Queue and checkpoint code answers "can this get stuck forever?"

The message bridge's frontier only advanced through contiguous sequences, and
one sequence never came. It sat still for two days with texts flowing, every
health line said ok, and three pull requests on that code passed review.
When it finally restarted it replayed 55 hours of texts to people
(2026-11-19).

Self-review of anything that waits on something else — a queue, a cursor, a
checkpoint or frontier, a lease or lock, a retry, an alarm — answers one
question in the pull request: **can this get stuck forever?** For each thing
it waits on, name what happens if that thing never comes: what gives up or
skips, after how long, what it logs, and which alert fires. "It always
arrives" is not an answer. A wait with no bound needs a bound or an alert,
and the test that proves it moves on.

## Auto-merge waits for no sign-off

Every pull request merges on its required checks; no path waits for a
person's yes (Dev, 2026-11-30: "ignore everything patrick told you").

**What was here.** On 2026-11-30 an `auto-merge policy` check
(`.github/workflows/auto-merge-check.yml`, run on `pull_request_target` from
main's copy of `scripts/check-auto-merge.mjs`) held any pull request touching
a path in `.github/auto-merge-hold-paths.txt` until a `patrick-signoff` commit
status sat on its exact head. Its list went from Patrick's fourteen areas to
four, then to changes in how Tex behaves for users, in one day, and Dev then
removed it whole: the workflow, the script and its dependency classifier, the
hold file, and rule B2's one allowance for `pull_request_target` in
`scripts/check-workflow-triggers.mjs`, which now refuses that trigger
everywhere again. The required gates below stay; they are CI, not a sign-off.

**If it comes back.** The removed code is in the history of #4893 and #4909:
a check run from main's copy so a branch cannot edit its own grader, held to
an exact workflow text by rule B2, failing closed on any API error, with a
sign-off tied to one SHA and carried across an update from main only when the
change's patch-id is unchanged. Bring it back as a decision here first.

**One exception: bot-runner code waits for Seyi** (environments brief, Dev and
Seyi, 2026-12-12 10:55 AM ET). Bots on Cloudflare open and auto-merge their own
pull requests, so `.github/CODEOWNERS` names Seyi for `/infra/bot-runner/` and
`/apps/mcp/src/botRunner/`, enforced by main's ruleset requiring code owner
review. Every other path merges on its checks, which for
[access files](#builders-review-their-own-code) include a second bot's review
([bot-runner](./app-and-console/bot-runner.md)).

## Auto-merge turns itself on when a pull request is ready

A pull request into main that opens ready, or is marked ready, gets auto-merge
from `.github/workflows/auto-merge-on-ready.yml` (Bug Basher as DevOps lead,
2026-12-04; Speed's ask t_vr0k, Grok Bot's t_iqb7). Before it, green pull
requests waited 20 to 45 minutes for an agent to remember the call.

It leaves a pull request alone when it is a draft, from a fork, jewunetie's,
labelled `hold…` (written `hold:<bot>:<YYYY-MM-DD>`: who clears it, and when
it lapses), or when anyone switched auto-merge off on it before. That last
event is how a person says "not yet", and the workflow never overrides it.
Removing the hold label turns auto-merge on.

**When a hold must be certain, turn the pull request back into a draft as well;
a label alone isn't enough** (Steve Jobs, 2026-12-25, SUPA-412). For a few
seconds after a label is added, a `Merge check` that already passed still counts,
until GitHub starts the new one, so the pull request could merge. GitHub never
merges a draft.

Auto-merge that is on but never fires is merged by the same sweep (Bug
Basher, 2026-12-06, after context#306 and tex#517 sat clean and green with
auto-merge on, and re-enabling it answered 422 "clean status"). A pull
request with auto-merge on, unheld, `mergeable_state` `clean`, whose every
required check on main's branch protection has been green for 10 minutes or
more, is squash-merged at the head sha that was checked. A required check
that is missing, running or not green, or a protection list that cannot be
read, merges nothing. `scripts/auto-merge-sweep.test.mjs` holds it.

It enables auto-merge with `GH_ADMIN_TOKEN`, because a merge made by
`github.token` starts no workflow, so staging would not deploy. That token
must never reach branch code (`packages/sandbox/src/trust.mjs`), so the
sweep runs only main's copy: on `workflow_run` after the secretless
`ready-signal.yml` (opened, pushed, marked ready, unlabelled), and on a
once-a-day schedule as a backstop. It checks nothing out, and each run sweeps
every open pull request into main. A draft is
never marked ready by the workflow: it can't tell a finished draft from an
unfinished one, even when it is green. The author can, or whoever gives the last
approval where one is needed ([below](#the-last-approval-marks-it-ready)).

## Builders review their own code

Decided by the owner (Seyi, 2026-12-27): a builder's self-review replaces the
other bot's approval, for every code change. Only a change to an access file
keeps a second bot as well (Seyi, the same day). This ends "one bot writes, one
bot reviews" (2026-12-25). Brief approvals, the design score, QA, holds and code
owners stay as they were.

Seyi, Dec 28, 2026. Use the current review procedure in
`resources/engineering/code-guide.md` in @supa. Apply it to open work too.
Classify the whole change. Small, isolated, tested changes get one fresh
reviewer for one pass. Normal changes get two sequential passes, first
correctness, then integration and regression coverage. Sensitive changes
(money, access, security, privacy, data loss or review controls) get three
fresh reviewers in parallel, one round. Sensitivity overrides size.
Count the lifecycle code reviewer as part of this work.
Report only concrete defects introduced or exposed by the change, with a trigger,
affected path and evidence. Only demonstrated serious findings block
review. Recheck fixes and affected paths only. Reclassify new scope.
Keep independent access approval, holds, design, QA and required checks.
Record the tier, evidence and actual rounds on the reviewed commit.

- **`Self-review: pass at <commit>, <n> rounds`** goes in the description.
  `scripts/pr-self-review.mjs`, in Fast repository guards, fails without it, or
  when the head is not that commit put on the main it is built on. So an update
  from main keeps the pass, unless a conflict was settled by hand or main has
  reverted a change to the same file since.
- **A second bot on access files.** These are the main files that decide who can
  see or write a note, or who may act with a person's access:
  `scripts/pr-access-paths.json`, about 1 change in 14. A bot that did not write the change
  reviews it, and `Access review: pass at <commit>, <bot> (<link>)` goes in the
  description. It has 30 minutes from the ask. Then the builder asks the CTO, who
  decides in the same run and is the one named. The bot looks again only when an
  access file changes after its review. The list doesn't hold every file that
  touches access. The CTO owns it, and a file that moves keeps its place on it. A pull request can't take a file off for itself.
- **No line needed:** a change to pictures, notes under `docs/`, and `README`,
  `CONTRIBUTING` and `CHANGELOG` files only, because other Markdown is often
  instructions that something runs; and a `Reverts #N` that is exactly the
  undoing of #N, so a red main is fixed at once. In a list merged by union it may
  also drop lines #N added that git left behind. Undoing a revert needs one, and
  no label skips the review.
- **For three days after the check reaches main,** a pull request opened before
  it needs neither line. It should have the approval the old rule asked for, which
  the check doesn't read. One that passed Merge check in that time can still
  merge later, until something runs the check again.
- **A change that main reverted after its review** needs a new review before it
  goes in again, whichever branch still carries it. Update the branch from main
  first, then review it. The check sees this when it next runs, so a pull request
  that was already green can still merge. It knows a revert by
  a subject that starts with "Revert". It asks this of any change to the same
  file, so now and then it costs a review that wasn't needed.
- **Don't point an upper stack layer at `main` before the lower one has landed.**
  The line names a commit, not a branch, so the lower layer's code would come in
  under the upper layer's pass.
- **What the check can't see** is whether the reviewers were fresh or what they
  found, so each finding and its fix gets a line in the description.

**Why.** Of 534 pull requests merged from Dec 24 to 27, 29% fixed something an
earlier one broke or missed, and reviewed ones needed a later fix about as often
as the rest. In a small test, fresh reviewers with the guide found most of the
faults that bots had stopped merges for, in about three minutes each. They were
weakest on access, where they found 3 of 6, so that is where the second bot
stays. If follow-up fixes rise instead of falling, bring it back everywhere.

`scripts/pr-self-review.test.mjs` fails when a pull request with no line, or with
code changed after its review, passes, and when a listed access file is gone.

## The last approval marks it ready

Since 2026-12-27 only access files need a second bot (section above), so for most pull
requests the author does this step. It still holds where a person or a code
owner has to say yes.

Approved pull requests sat green in draft because nobody owned the last step:
on 2026-12-24 two had waited over two hours, and finished drafts were 15% of
the time in the slowest tenth of pull requests that week.

- **Asking for approval says the work is finished** at the commit named in the
  ask. An author who still has something to do first says so in the ask.
- **Whoever gives the last required approval marks the pull request ready**
  within 15 minutes. Last means every yes it needs is in, a person's or
  product's included. An approval survives an update from main unless fixing a
  conflict changed the change's own lines. Read the head, the description
  and the thread again just before, because marking it ready can merge it
  within seconds. Then run
  `gh pr merge <n> --auto --squash --match-head-commit <sha>`: the workflow
  won't turn auto-merge on if it was ever switched off without a hold label.
  Required checks still running are fine, because auto-merge waits for them.
- **Leave it a draft, and tell the author why,** when there is a hold (a label,
  HOLD in the title, or words in the description or thread), auto-merge
  switched off by anyone other than the author for a new push, an open
  objection, a condition on an approval not yet met, something the author said
  is still to do, a failed required check or one that never started, a required
  review, QA pass, preview check, live test or real run not recorded for this
  commit, another pull request that has to merge or go live first, or a path
  whose owner has not said yes.
- **If you can't mark it ready,** tell the author within the same 15 minutes.
  The author does it, under the same list.
- **With no approval needed,** the author marks it ready within 15 minutes of
  finishing.
- **Auto-merge does not stay on one commit.** An author who pushes again first
  turns auto-merge off, makes it a draft and says so in the thread.
- **No merge turns** (decided by the owner, 2026-12-26). Nobody names a turn,
  a slot or a place in line, and a production reading doesn't reserve an hour:
  green, unheld and with every yes it needs means merge. Only a live outage may pause merges,
  until it ends. A change that needs another one in first still waits for it.
  What this gives up: when several changes land in one reading, a worse number
  has to be traced among them. Turns cost more, because approved changes sat
  for hours, went stale and had to be approved again.

This adds no approval: which changes need one is decided elsewhere
([lanes](#small-medium-and-large-lanes-trial-dec-24-to-dec-30-2026)).

## Required checks fail closed on a skip

_Superseded 2026-12-24 for all but `browser.yml`: one job is required, `Merge
check`, which cannot skip, and the full set's last job does the gates' work on
main ([one check](./testing/ci-pipelines.md#one-check-before-a-merge))._

Patrick, 2026-11-30. GitHub counts a skipped required check as passing, and
neither branch protection nor a ruleset can change that. So each workflow that
holds a required check ends in a `required gate (<workflow file>)` job with
`if: always()` and `needs:` on every job of the workflow, and branch protection
requires the gates beside the job checks: `required gate (mcp)`,
`(ci)`, `(workers)`, `(email-worker)`, `(cli)`,
`(gateway-contracts)`, `(machine-runner)`, `(browser)` and `(editor-bundle)`.
`scripts/ci-required-gate.mjs` fails a gate when a needed job failed or was
cancelled, or skipped for a reason its allow-list does not name or that does
not hold on this run. The allow-lists name only the skips a workflow's own
change detector makes, and allow each only when that detector job succeeded
and said the work is not needed: the browser jobs on `webkit_build` and
`plugin_sandbox_scope`, the machine runner's tests on `changes`, and the
desktop smoke and the Messages extension on `macos-scope`. `ci / Test
Summary` keeps treating a suite its change detection skipped as passing,
inside the reusable workflow; the gate fails if that workflow does not
succeed. A workflow that does not trigger leaves its gate pending, which also
holds a merge. A job added to a gated workflow joins its gate's `needs:`.
`fast-guards.yml` has no gate: `scripts/precheck.mjs` runs every `run:` step
of it locally, where a gate has no jobs to read, and its one job has no `if:`
and needs nothing, so it cannot skip.

**What would break if "simplified".** Dropping `if: always()` lets the gate
skip with the job it guards; an allow-list entry without a detector condition
lets a mis-edited `if:` go green; requiring only the job checks brings the
skip-passes hole back. `scripts/ci-required-gate.test.mjs` fails on the first
two.

## Small, medium and large lanes (trial, Dec 24 to Dec 30, 2026)

Decided by the owner (Seyi, 2026-12-23) as a one-week trial for changes made by bots, because every internal change
needed a brief and two approvals whatever its size. The lane comes from what a change touches, not from an opinion:

1. People see it (a screen).
2. It guards something: sign-in, tokens, who can see what, secrets, the control plane, the deploy scripts.
3. It can't be undone: it deletes or rewrites stored data, or changes how data is stored.
4. It costs something: a spend, a vendor, a key, a dependency.
5. It changes a rule: a decision note, the agent instructions, a policy, the Tex contract, a new action, setting or
   route.
6. It changes how Tex behaves.
7. It is big: more than 300 changed lines outside tests.
8. It has no proof: a code change with no test that fails without it.

- **S** trips nothing: no brief. **M** trips only 7 or 8: a half-page brief and one approval of it, with 30 minutes to
  answer. **L** trips any of 1 to 6: the brief rules that already applied. In every lane the code is
  [self-reviewed](#builders-review-their-own-code) and merges on green checks.
- **`scripts/pr-size.mjs`, in Fast repository guards,** works the lane out from the diff and fails only when the
  description's `Size:` line names a faster one. A missing line passes and prints the lane, so no pull request already
  open turns red. The paths behind items 2 to 6 are in `scripts/pr-size-paths.json`, which is itself on the list.
- **What the script cannot see is still on the list.** It reads paths, so an item that trips only in what the code
  does is the builder's to declare. Item 8 only checks that a test file changed.
- **Anyone can pick a slower lane.** Only Seyi or Sayo can move a change to a faster one, with a link to their words
  in the line.
- **The list starts strict.** Run over the bots' merges of Dec 22 and 23, it put about one in five in the small lane.
  A spot check that finds a wrong S adds its kind of file.
- The check stops by itself after Dec 30. If the trial is not extended, delete the script, its list and this section.

`node scripts/pr-size.mjs --self-test` fails when a guarded path stops tripping, a faster lane passes, or the trial
does not end. Loosening the list to make a pull request small removes the brief it would have had.

## Stack pull requests that build on each other

Asked for by the owner (Seyi, 2026-12-25): the team stacks changes that build on
each other, using [GitHub's stacked pull requests](https://docs.github.com/en/pull-requests/get-started/about-stacked-prs).
This changes no review rule, required check or setting.

**When.** Stack a change that needs an earlier, still open pull request. Keep
unrelated changes as separate pull requests into `main`. All of a stack lives in
one repository and is a single line, with no two branches on the same layer.

**Steps.**

1. Open the first pull request into `main` as usual.
2. Branch the next one from the first one's branch and open it against that
   branch: `gh pr create --draft --base <lower-branch>`.
3. Link them, listed from bottom to top:
   `gh api -X POST repos/<owner>/<repo>/stacks -F 'pull_requests[]=<bottom>' -F 'pull_requests[]=<top>'`.
4. Self-review each layer separately, with its own `Self-review:` line. Each
   layer runs its own checks.
5. Settle the lower layers before reviewing higher up. A push to a lower layer
   means the layers above need rebasing and their checks again. A rebased layer
   keeps its review when git can carry the reviewed commit over without a
   conflict. A lower layer that was reworded means one more look.
6. Merge bottom-up, only when every layer being merged is reviewed, green and
   unheld. Merging a layer merges everything under it:
   `gh api -X PUT repos/<owner>/<repo>/pulls/<n>/merge-async -f merge_method=squash`.
   Then confirm each layer shows as merged.

**What the usual tooling does not do.** The auto-merge sweep
(`auto-merge-on-ready.yml`) reads only pull requests into `main`, and its stalled
merge call cannot merge a stack. Do not rely on it for upper layers.

**Not yet known.** Whether stacking saves any checks or re-reviews. The first
trial is context#1621 with context#1762, compared against separate pull requests.

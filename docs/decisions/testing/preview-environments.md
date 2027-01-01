# Per-branch preview environments

Decided by the owner (Seyi), 2026-11-19: every pushed branch with an open pull
request gets its own live copy of Context, built from that branch's
code, so a change can be tried against a real backend before it merges. The
copy is isolated from production and staging, holds only seeded fictional
people, and sends no text and no email.

## What a preview is

A preview is named `pr<N>`, where `N` is the pull request number (the pattern
is `^pr[1-9][0-9]{0,6}$`). For each one, `.github/workflows/deploy-preview.yml`
deploys:

- a **Convex preview deployment**, made with `npx convex deploy --preview-name
  pr<N>` and a preview deploy key (the GitHub secret
  `CONVEX_PREVIEW_DEPLOY_KEY`, in the GitHub environment `preview`);
- the **gateway** `context-mcp-pr<N>`, a Worker on `workers.dev`, on every run;
- the **router** `context-router-pr<N>` with the **web app** export, only when
  `apps/mobile` or `infra/router` changed.

**When it runs.** In two halves (P-24, decided by Architect and Pipeline,
2026-11-30). `.github/workflows/preview-build.yml` runs on a push to any branch
but main, or a dispatch on a branch (`full` builds every part). It runs the
branch's code with no secret, no environment, no cache and no write permission,
installs with `--ignore-scripts`, bundles each Worker with `wrangler deploy
--dry-run` and exports the web app, with the hosts it cannot know built in as
placeholders (`packages/sandbox/src/build-artifact.mjs`). When it succeeds,
`deploy-preview.yml` starts on `workflow_run`: GitHub runs main's copy of the
file with main checked out, so every script that holds a key is main's. It
stages the artifact (bytes only), renders the branch's Wrangler configs as text
(`config.mjs render --source-root`, which refuses `build`, containers, module
paths and any assets but the web export), deploys each bundle with `wrangler
deploy --no-bundle`, and fills the placeholders. The branch is checked out once,
as data, into `.preview-branch`: its packages are installed with
`--ignore-scripts --ignore-pnpmfile` and main's `.npmrc`, and main's Convex CLI
bundles its functions with typecheck and codegen off. No step of the deploy
runs code from the branch. The branch's code runs only in the preview itself,
in its Workers and its Convex deployment, with the short list of secrets those
get (no search, maps or Anthropic credit key).

Neither half has a `pull_request` trigger. A deploy workflow never runs on a
pull request (`scripts/check-workflow-triggers.mjs`, rule B), and the one deploy
allowed `workflow_run` is `deploy-preview.yml`, chained exactly on **Preview
build**. The push lane `branches-ignore: [main]` belongs to `preview-build.yml`
alone (rule C). `packages/sandbox/src/trust.mjs` holds the rest in CI: no job
that runs branch code names a secret (a branch trigger, a non-main checkout or
`secrets: inherit` all count), the data-only checkout keeps that shape, and no
preview Worker secret comes from a production-only name. A pull request opened
on a branch that was already pushed gets its preview on the next push, or from
a dispatch of the build. The residual risks are in [open risks](#open-risks).

`scripts/deploy-plan.mjs --target preview` chooses the Workers from the files
that changed. A preview's first deployment has no Worker to compare with, so it
deploys every component. Convex is deployed on every run, because the seed has
to run on every push and the preview's URL comes from that deploy.

## Why named scripts and not preview aliases

Cloudflare does not generate a version URL for a Worker that has Durable
Objects, so a per-version alias cannot stand in for a preview. Each preview is
instead a separately named Worker, deployed under `context-*-pr<N>` with
`wrangler deploy --config <rendered file> --env preview --name <name>`. The
rendered configs are copies made by `packages/sandbox/src/config.mjs` from the
`env.preview` section at the end of each Worker's config, with the placeholders
`__PREVIEW__` and `__WORKERS_DEV__` filled in. The originals are not edited.

The account's workers.dev subdomain names the account, and this repository is
public. The subdomain is read from the API at run time and masked, and no
committed file or public log contains it.

## Full isolation

A preview is a separate world, not a view onto staging or production.

- **A private data boundary per PR.** Convex and environment-dependent objects
  keep dedicated deployments. On a verified code match, the preview-only
  Worker can share namespaces for the emulator and four gateway classes.
  Its trusted service binding selects the PR. Each tenant has independent
  storage and a registry for revocation and cleanup. Changed object code,
  schema, build inputs or uncertain dependencies use dedicated namespaces.
  See [the routing and rollback rules](../../preview-sandbox.md#durable-object-namespace-routing).
- **No direct staging service or object bindings.** Context strips the legacy
  screenshot service before deployment and refuses other cross-environment
  service declarations. The companion Tex change must ship separately.
  Any future read-only staging interface must enforce its limits outside
  branch code. Credentials and integrations require separate verification.
- **No Vectorize, D1 or R2 binding in the preview's
  config.** The Convex side creates those resources itself at run time, and it
  prefixes every one of them with `pr<N>-` (`previewResourcePrefix()` in
  `apps/convex/functions/lib/previewDeployment.ts`): the managed bucket
  `pr<N>-ctx-<workspaceId>`, the search database `pr<N>-context-search-<id>`,
  and the meaning index `pr<N>-context-meaning-<id>`. Cleanup finds them by
  that prefix, and no preview name can equal a production or staging name for
  the same workspace.
  A preview's managed buckets are created in the preview's own Workers account
  (`CLOUDFLARE_ACCOUNT_ID`), never the customer-data account:
  `packages/sandbox/src/convex-env.mjs` derives `MANAGED_R2_ACCOUNT_ID` from it and
  refuses an id on the deny list, and the seed stores the preview environment's
  `PREVIEW_R2_API_TOKEN` (falling back to `CLOUDFLARE_API_TOKEN`) as the
  deployment's `MANAGED_R2_API_TOKEN` integration secret. That token makes buckets and
  mints keys, so it needs **Workers R2 Storage Edit** and **Account API Tokens
  Edit** on the preview's account; an account-owned token with just those two
  keeps token minting off the deploy token. Cleanup already deletes the
  `pr<N>-` buckets in that account.
- **A preview's seeded workspaces share one storage key** (2026-12-24,
  SUPA-225). Cloudflare allows 500 account API tokens per account and a key per
  workspace made eight for each preview, so 37 previews held about 296, and
  Cloudflare began refusing previews while they seeded. The seed now makes the
  buckets of every workspace that has none, then mints one key naming exactly
  those buckets, before anything provisions them
  (`apps/convex/functions/lib/managedProvisioningFns/previewSharedKey.ts`). Each
  workspace still has a bucket of its own. A workspace made on the preview
  later gets its own key. Production and staging keep one key per workspace,
  since there the key is a boundary between customers; both halves ask
  `isIsolatedPreview`, and `previewSharedKey.test.ts` fails if either stops.
  What it costs: a preview cannot show a bug where one workspace's key is used
  on another's bucket, because there it works. When Cloudflare refuses, the
  deploy log names the call, Cloudflare's codes and its message, scrubbed.
- **Analytics Engine datasets end in `_preview`.** Each is the staging name
  with `_preview` in place of `_staging`.
- **Workflows end in `-pr<N>`**, such as `job-run-pr<N>`.

## Silence

A preview must never be able to send a text, an SMS, an email or a payment.

- **No texting, SMS, mail or billing key is set on a preview.** The list lives
  in `packages/sandbox/src/guards.mjs` as `FORBIDDEN_PREVIEW_KEYS`: the texting-line
  keys, the SMS keys
  (Twilio), the mail key (`RESEND_API_KEY`) and the Stripe webhook secret.
  `guards.mjs silence` runs in CI before the first deploy and fails
  the deploy if any of them is non-empty, naming the variable and never its
  value. `packages/sandbox/src/convex-env.mjs` also removes any of them that a
  project default has put on the deployment.
- **The texting assistant's health is checked.** `guards.mjs
  agent-health` reads `<agent>/health` and fails if any live-line flag is true.
  It then requires `/texts-simulator` to answer 200.
- **Texting happens only through `/texts-simulator`**, from made-up numbers in
  the range +1 212 555 01XX (`0100` to `0199`). `packages/sandbox/src/smoke.mjs`
  refuses any other number.

## Identity: when a preview is a preview

Everything a preview may do that production may not is gated by one function,
`isIsolatedPreview(env)` in `apps/convex/functions/lib/previewDeployment.ts`.
It holds only when all four legs hold, each ruling out a different mistake:

1. `APP_ENV` is exactly `preview`;
2. `PREVIEW_NAME` is `pr<N>`, the name the workflow gave;
3. `APP_ORIGIN` is that preview's own router on `workers.dev`, never a
   `context.lc` or `tex.lc` host;
4. `CONVEX_CLOUD_URL` is a `.convex.cloud` deployment that is not the one
   `STAGING_CONVEX_DEPLOYMENT` names.

An operator who copies production's variables onto a preview, or a preview's
onto production, fails leg 3, because production's `APP_ORIGIN` is
`https://context.lc`.

The check widens in these places, and no others:

| Where | What it allows on a preview | Production still refuses (test) |
| --- | --- | --- |
| `lib/issuedSignInCodes.ts` (`signInCodes:issue`) | a sign-in code issued to a persona | `issuedSignInCodes.test.ts`: "are refused on production even with the preview variables copied onto it" |
| `functions/seed.ts` (`seed:preview`) | the seed of personas, workspaces, folders and phones | `seedPreview.test.ts`: "refuses on production and writes nothing" |
| `functions/stagingPersonas.ts` | the persona seed | `stagingPersonas.test.ts`: "refuses on production, and with preview variables copied onto production, without writing" |
| `lib/nameClaims.ts` | the reserved `@alpha` name, for the persona seed only | `stagingPersonas.test.ts` (the preview seed claims it; production has no such path) |
| `lib/phoneCheck.ts` | the phone check is skipped for `alpha@supa.media` | `phoneCheck.test.ts`: "production does not, not even with the preview variables copied onto it" |
| `lib/managedStorage.ts` (`previewStorageIsFree`) and `lib/billing/*` | free managed storage and the test premium upgrade, for an ordinary owner | `previewStorageNames.test.ts`: "is off for production, and for production with the preview variables copied onto it"; `billing/previewBilling.test.ts`: "the preview variables copied onto production still refuse an ordinary owner" |
| the resource prefixes (`d1.ts`, `vectorize.ts`, `managedStorage.ts`) | `pr<N>-` in front of every name created | `previewStorageNames.test.ts`: "a production deployment with the preview variables copied onto it keeps production's names" |

No other code reads `APP_ENV`, `PREVIEW_NAME` or `APP_ORIGIN` to decide a
widening. Each caller asks `isIsolatedPreview()` or the function built on it.

## Production identifiers are refused before the deploy

`guards.mjs identity --before-deploy` runs before the Convex deploy and
checks only the deploy key and the deny list: the deployment's URL does not
exist until the deploy creates it. `guards.mjs identity` runs after the
deploy and also requires the preview URL to be `https://<name>.convex.cloud`.
Both require the Convex deploy key to start with `preview:`. Neither may contain an entry from
`PREVIEW_DENY_IDENTIFIERS` (a secret listing the production deployment names
and resource names), and neither may name the staging deployment.
`config.mjs check` applies the same deny list to each rendered config's
`env.preview` section, and fails on a leftover placeholder, a `context.lc` or
`tex.lc` host, a service binding to any Worker other than the preview's own or
the staging Workers named above, a Vectorize, D1 or R2 binding, or
a dataset or workflow name with the wrong suffix.

**The one `context.lc` address a preview's gateway accepts (2026-12-25).** The
router also answers at `https://pr<N>.preview.context.lc`, where dev sign-in
is, so the app there has to reach the gateway. `config.mjs render` checks the
branch's config first, with no exception, and then adds that address to
`ALLOWED_ORIGINS` itself, only when the list is exactly the preview's own
workers.dev address. Code that reads the finished file (`config.mjs check` and
the shared-host step, `pool/config.mjs`) allows that one whole line for that
one pull request, and nothing else. The check on a branch's config must never
get this exception: a branch can write the same line, and the text can't show
who wrote it.

## Seed and smoke check

`functions/seed.ts` exports `preview`, an internal mutation with no arguments
that refuses unless `isIsolatedPreview()` holds. It is idempotent. It creates
the five personas `alpha` to `epsilon` (the same fixtures as the staging seed),
their personal workspaces (`beta` uses the slug `beta-preview`, because `beta`
is reserved), a shared team workspace with its members, and folder and tree
rows. It links the three texting personas' phones: alpha to +1 212 555 0101,
beta to +1 212 555 0102 and gamma to +1 212 555 0103. The seed returns workspace,
persona and phone identifiers and no secrets.

`packages/sandbox/src/seed.mjs` then signs each persona in with a code issued by
`functions/signInCodes:issue`, and writes the seeded notes into the seeded
workspaces through public functions. Note bodies are not written by the seed
function, because they live in each workspace's object.

The `context-lc` pin gets storage and none of production's notes, with one
exception since 2026-12-09: Tex's own setup, `ai/production/` and `ai/agents/`.
Every Tex turn reads it there through its setup door, and a pin without it ran
every preview turn on Tex's built-in words, logging `tex_setup_door_missed`
(t_t3le: no onboarding skill, so a preview could not judge Tex's words against
production). When the seed finds no `ai/production/texting-assistant.md` in the
pin, the deploy dispatches Supa-Media/tex's `preview-setup.yml` at tex's main,
which reads only those two folders from production as its benchmark runner and
keeps them as a one-day artifact; the seed then writes them as `team` notes
and makes both folders `team`, as production's `ai` folder is (per-note `team`
alone still missed on every setup read, #443). That second pass visits only the
pin, so it fits the deploy job's 15 minutes.
A pin that already has the setup keeps the copy it got. To take production's
current setup after it changed, label the pull request `refresh-tex-setup`: each
deploy then copies the two folders again, rewriting a note whose text differs.
The file is refused if it names any other path. Nothing else of production, and
nothing of any person, reaches a preview this way, and no production secret is
added to the preview environment. A failed copy warns and the preview deploys
without the setup, as before.

`packages/sandbox/src/smoke.mjs` runs two checks and prints their timings. It sends
one simulated text from +1 212 555 0101 through the texting assistant's
simulator and waits up to 90 seconds for a reply. Then it signs alpha in and
sends one in-app Tex message the way the app does, and waits for a reply. It
exits non-zero when either check gets no reply.

## Cleanup

`.github/workflows/preview-cleanup.yml` runs on a push to main, which is how a
merge's preview is found (a merge closes its pull request, and the push is the
event that follows it), and on a deleted branch, whose closed pull requests are
found through the API and cleaned. A daily sweep at 05:23 UTC deletes any
preview whose pull request is closed, as a backstop for every other case. A
pull request closed without merging is therefore cleaned by the next sweep, not
at once. There is no `pull_request` trigger: the trigger checker requires one to
carry the default types, and this workflow needs only the close. The
matching is exact: `packages/sandbox/src/cleanup.mjs` deletes only names that are
`context-<kind>-pr<N>` or carry the `pr<N>-` prefix, so one preview's cleanup
cannot touch another's.

The limit on live previews is the account's Durable Object namespaces, not a
count of previews (2026-12-14, after previews failed with code 10067).
Cloudflare allows 500 classes per account, every class on every Worker is one,
and a full preview makes about 19 (the gateway's, the texting assistant's and
the emulators'), so about 24 previews fit beside production and staging; the
old `PREVIEW_CEILING` of 45 assumed 10 a preview.
`packages/sandbox/src/namespaces.mjs` counts them: the sweep logs the count and
warns below 100 free, and the Preview workflow checks before a new preview's
first Worker deploys, failing at once with what to do rather than leaving a
half-deployed preview. A preview whose Workers already exist always redeploys.

**A preview's gateway binds none of Tex's objects (2026-12-24, SUPA-225).** It
used to bind `TexChat` and `TexJob` in the preview's Tex Worker by class name,
and no code in the gateway read either. A binding like that keeps its class, and
so a namespace, alive in the other Worker. The bindings are gone from
`[env.preview]`, and the trusted render drops them from a branch that still
carries them (`packages/sandbox/src/config.mjs`, `stripTexObjects`), so Tex can
run all its classes on a preview in one namespace instead of eight. A gateway
that needs one of those objects asks Tex's Worker over `TEXTING`. Binding them
again breaks the first deploy of every preview whose Tex shares its namespace
(Cloudflare refuses a class that is not there);
`packages/sandbox/src/config.test.mjs` fails. Staging's and production's
bindings are unchanged. Since 2026-12-30 one file reads `TEX_CHAT`: a group chat's
store handed to its Tex object (`apps/mcp/src/texStore/handOut.js`). Without the
binding it refuses, so a preview's chats stay in the gateway's own store.

**One new preview at a time adds namespaces (2026-12-24).** A count holds
nothing: that morning two new previews each read the same 41 free within a
minute, both deployed, and the account reached 503 of 500, with the 20 kept for
production and staging gone. So a run that will add namespaces takes one place,
the `preview-namespace-place` concurrency group on the deploy job, before it
counts, and keeps it until the job ends. GitHub gives the place back when the
job finishes, fails, is cancelled or loses its runner, so there is no lock of
ours to leave stuck. `queue: max` keeps up to 100 runs waiting in order; the
default keeps one and cancels the rest. `scripts/preview-room.mjs` decides who
takes it: a new, recreated or half-made preview, one adding Tex, one leaving the
shared host, and any it cannot answer for. A push to a finished preview does not
wait. That includes one made before `BotStore` (#1780) with a namespace per
class or four classes in one: it comes out two short of the budget, not one, so
`headroomFor` allows an existing preview in those layouts a slack of two. It may
then add that one namespace, once, without the place, and still only while the
20 stay free on its count. A preview with every class in one keeps a slack of
one, since two short there is half made. If a run would add namespaces without the place, `namespaces.mjs check`
stops it. A cancelled, failed or pending run also stops the Tex deploy it
started, which would otherwise go on adding namespaces after the next run had
counted. While GitHub's rate limit is spent that stop cannot get through either,
so Tex may still add up to 8 after the place is given back; the 20 kept free
cover that.
The group covers this repository's previews only, and production and staging
never name it. Taking the lock out, or moving the count out of the deploy job,
brings the bug back; `scripts/preview-room.test.mjs` fails.

A deletion is not done until it is checked (decided 2026-11-20, after the
first sweeps left every managed bucket behind as "not empty" and never
revoked a token). `deletePreview` deletes, in order, the Workers (their Durable
Object namespaces and secrets go with them), the Workflows, the Convex preview
deployment (found by its `pr<N>` name with the preview deploy key, so its data,
env vars and stored storage token go too, instead of waiting for Convex's 5 to
14 day expiry), the bucket-scoped R2 tokens named exactly
`Context — pr<N>-ctx-<id>`, the shared `pr<N>-ctx-shared` among them, the
`pr<N>-` buckets after emptying them through the R2 REST API, and the search
databases and indexes. Tokens go before storage, and the sweep empties one
preview's buckets for 5 minutes at most (2026-12-25: one large preview took
runs past their 30 minutes, so later closed previews kept their keys). A bucket
not emptied in time is a warning, and the next sweep carries on. `verifyGone`
(`packages/sandbox/src/teardown.mjs`) then lists every one of those kinds and fails
the run on anything left. A preview deploy that finishes after its pull request
closed deletes the preview again at its last step, so a sweep that ran mid
deploy cannot be undone by it.

**A refused storage key says why (2026-12-24, SUPA-225).** That day several
previews had room but failed because Cloudflare refused them a storage key, and
the code kept only "refused". A cap on keys per account is suspected, not
confirmed. So a preview records Cloudflare's status, code and message after our
own code, in the error field it already had, and the shared key's step answers it too (no new Convex function or field;
`lib/managedProvisioningFns/refusal.ts`), the setup step prints them,
and each cleanup prints how many keys the account holds. Production and staging
keep our own code only, because Cloudflare's text can name an account. The
workflow log is public, so `publicRefusal` in `packages/sandbox/src/seed.mjs`,
which is main's copy, removes names, ids and key-like text whatever the branch's
code answers. Tests: `previewRefusal.test.ts`, `seed.test.mjs` and
`teardown.test.mjs`.

**The ceiling is 45 because of Durable Object classes.** Each preview brings its
own set of Durable Object classes, and the account allows about 500 of them. At
about 45 previews the account is close to that limit, so a preview that would
take the count past the ceiling is a problem for cleanup to surface, not for
the deploy to work around.

**The shared host is not republished (decided 2026-12-24).** A preview shares
the namespaces in `context-preview-pool` only while its gateway code matches the
host's published commit, and main moves away from that commit within minutes. In
the 24 hours to 11:14 AM ET that day, 112 of 261 merges changed a file the check
compares, about 10 minutes apart at the median, and five landed
within 30 minutes of that day's publish. Comparing only what the host itself
bundles would still leave 58 of 261. So nobody republishes the host, by hand or
on a schedule. It stays in place as published from `596dd844`; deleting it or
changing its settings needs the CTO's yes first.

Room comes from letting one new preview at a time add namespaces (context#1660,
merged 2026-12-24) and from deleting idle previews, keeping at
least 20 namespaces free. Each deletion needs the owner's yes and three checks:
its project is finished or closed; nobody is using it and it holds no only copy
of evidence we need; and the target is that pull request's own preview, never
production, staging or the shared host.

Sharing comes back only after the host's own code is much smaller, so that it
rarely changes. Until then a preview that shares, which a branch cut from
`596dd844` still can, does not count as QA evidence. The purge of a closed
preview's records, which runs on the host's daily alarm, was not tested.

## One namespace for a preview gateway's own classes (2026-12-24)

Seyi, 2026-12-24: a normal preview should use no Durable Object namespaces of its own; the account's 500 were full
(471 in use, 391 of them by 34 previews). The shared host already took six gateway classes. Four stayed, one
namespace each on every preview: WorkspaceStore, TexStore, DataSync and SearchBench. Those four went into one
class first (`v1`), and all ten the same day (`v2`), so a new preview uses nothing of the shared host's.

**Why the host cannot take the four.** Each runs on its own preview's environment: the control plane address and the
keys derived for that pull request, Workers AI, the texting binding, sockets that hibernate, and alarms, which wake
an object with no request and so no caller to say whose environment to use. A host's environment is fixed when the
host deploys. Giving it each preview's keys would mean keeping them in an object, which non-negotiable 1 forbids,
and the host is deliberately built with no access to workspace storage. Their code also changes often: of the 56
merges this checkout could see, 15 touched WorkspaceStore's import graph, 14 DataSync's, 15 SearchBench's and 1
TexStore's (18 touched at least one), and each such pull request would fall back to dedicated namespaces anyway.

**What was built instead.** The preview's own Worker exports one class, `PreviewAllObjects`, that holds all eleven kinds (`BotStore` joined on 2026-12-24)
(`packages/sandbox/src/pool/objects.mjs`, the mechanism Tex's preview Worker uses for its own classes). An object's
name carries its kind, and the object runs that kind's class unchanged. Eleven namespaces become one per preview, and
nothing crosses a preview: the namespace, its environment, its alarms and its code are that Worker's. The branch's
own object code runs inside it, so no classifier is involved, and teardown is unchanged: deleting the Worker deletes
the namespace.

**Rules that hold it.**

- Only the trusted deploy turns it on, by rewriting the rendered config (`sharedObjectsConfig`). A branch's config
  that names `PreviewAllObjects`, `PreviewObjects` or `PREVIEW_OBJECTS` is refused at render.
- A preview keeps the layout it was made with (a class each, `v1` or `v2`): moving would strand its notes in the old
  namespaces. One on a shared class is never deployed without it. `v1` goes when no open preview is on it.
- The credit rest's one object keeps its bare name, `ai-gateway-credit-rest:v1`, with no kind before it. Tex's
  preview Worker binds the class too and asks by that name, so it needs no stand-in, only the class's name, which its
  deploy reads off the gateway (Supa-Media/tex, `scripts/preview-credit-class.mjs`).
- A stand-in over each binding gives ids by name only and prefixes its own kind, so a caller cannot name another
  kind's object. An object woken with no kind in its name runs nothing and is dropped from memory.
- Production and staging never load the preview entry, and their bindings in the same file are not touched.

**What it does not do.** A preview without Tex makes two namespaces: the gateway's and its emulators'. The emulators
are packages that need Node's modules (`nodejs_compat`), which the real gateway runs without. Turning that on for
previews would hide a Node import that fails in production, so they keep a Worker and a namespace of their own. Zero
needs the classes to run without their preview's environment, which is the blocker above. It rests on the runtime handing an object its name
when an alarm or a hibernated socket wakes it; workerd does (`scripts/preview-objects-workerd.mjs`), and the first
hosted preview must be checked before this is relied on.

**What fails if it is reversed:** `packages/sandbox/src/pool-objects.test.mjs`, the shared-object tests in
`pool-config.test.mjs` and `scripts/preview-do-route.test.mjs`, and `scripts/preview-objects-workerd.mjs`.

## What a simplification would cost

Each of these would reopen a risk this decision closed.

- **Sharing staging's data or Durable Objects with a preview** would let a
  preview's tests write to real-looking people. The fixtures would no longer be
  fictional, and a preview could show or change staging's notes.
- **Naming a preview by alias instead of a named Worker** would not work for
  Workers with Durable Objects, and a branch's Worker would be overwritten by
  the next push.
- **Dropping the `pr<N>-` prefix** would let one preview's storage collide with
  another's or with a production name, and cleanup could no longer find a
  preview's resources.
- **Widening `isIsolatedPreview` to check only `APP_ENV`** would let a copied
  production variable grant persona sign-in codes and free storage on
  production. The four legs exist for that copy.
- **Letting the guards read only the workflow's environment** would let a
  line key reach a preview through a repository secret the workflow does not
  list.
- **Folding the build back into the deploy**, or letting the deploy run a
  branch's script, would hand the account's Cloudflare token and the preview's
  keys to any pushed branch's code again (P-24).

## What fails if it is reversed

- `apps/convex/__tests__/previewDeployment.test.ts`: "a preview deployment is
  one", "production refuses", "staging refuses", "production with APP_ENV and
  PREVIEW_NAME copied onto it refuses", "staging with preview variables copied
  onto it refuses".
- `apps/convex/__tests__/previewStorageNames.test.ts`: the managed bucket,
  search database and meaning index names; "no preview name equals a production
  or staging name for the same workspace"; "the largest preview number still
  fits every cap"; "the same id is refused on a preview, never truncated into
  another name".
- `apps/convex/__tests__/seedPreview.test.ts`, `stagingPersonas.test.ts`,
  `issuedSignInCodes.test.ts`, `phoneCheck.test.ts`, `billing/previewBilling.test.ts`: the widenings and their production refusals,
  named in the table above.
- `packages/sandbox/src/guards.test.mjs`: the silence and identity checks, the
  health-flag checks and the texts-simulator check.
- `packages/sandbox/src/config.test.mjs`: the rendering of placeholders and the
  production-identifier guard over the `env.preview` section.
- `packages/sandbox/src/convex-env.test.mjs`: the variables set on a preview and the
  removal of forbidden names from the deployment.
- `packages/sandbox/src/cleanup.test.mjs`: the exact matching of preview names, so
  one preview's cleanup cannot touch another's.
- `packages/sandbox/src/trust.test.mjs`: the keyless build naming a secret, an
  environment or a cache; the deploy running anything in the branch's
  directory; a branch-triggered job with a secret or `secrets: inherit`; a
  preview Worker given the search, maps or Anthropic key or a production-only
  one. `build-artifact.test.mjs`: an artifact that is not the build's shape, and
  a placeholder left unfilled. `config.test.mjs`: a branch config naming
  `build`, containers, module paths or other assets.
- `packages/sandbox/src/smoke.test.mjs`: the 555-01XX number check and the reply
  checks.

## Open risks

What works, what is mocked and what is planned is kept in one table,
[docs/preview-sandbox.md](../../preview-sandbox.md).

- **One Cloudflare account and one token can deploy production.** The preview
  token and the production token are the same account's, so a mistake in the
  preview workflow reaches the same account. The guards refuse production
  names, but the account boundary is shared. The token cannot be narrowed to
  the preview Workers: Cloudflare scopes a token to the whole Workers product
  or to Workers that already exist, chosen by name, and creating a Worker needs
  the product scope ([Workers authorization](https://developers.cloudflare.com/workers/authorization/workers/),
  checked 2026-11-30); there is no name pattern. Since P-24 the token meets
  only main's scripts, never a branch's.
- **The live `preview` environment has a deployment branch policy.** An earlier
  version of this note said the environment had no branch policy; that was
  wrong (corrected 2026-12-29). On 2026-12-29 a `workflow_dispatch` run of
  `.github/workflows/preview-agent-sign-in.yml` on branch
  `steve-jobs/check2-run` at `6fde9c7e` (run 52589995740) failed in 1 second
  with zero steps executed. GitHub annotated: "Branch
  \"steve-jobs/check2-run\" is not allowed to deploy to preview due to
  environment protection rules." and "The deployment was rejected or didn't
  satisfy other protection rules." The allowed branches are not recorded here:
  a bot seat cannot read the environment settings (the API returns HTTP 403).
  The deploy now runs only from main; the 2026-11-29 remark that the owner
  declined limiting `preview` to `main` ("skip the rest") is history, not the
  live setting.
- **A preview's own code holds its secrets.** The pull request's Workers and
  Convex functions run with what they are given (the gateway secret, the AI
  gateway keys, the Convex signing keys). That is what a preview is; the guards
  keep the list short and refuse every line, mail, payment and production-only
  name.
- **Convex's preview cap.** A preview deployment is a Convex resource with its
  own limit, and the cap is not measured here. Previews beyond it will fail at
  the Convex step.
- **Push-to-live is unmeasured until the first run.** The timings in the pull
  request comment are the first real numbers. The one-to-two-minute target is a
  goal, not a measurement.

## How a bot uses a preview

A bot working on a branch uses a preview like this.

1. Push the branch, and open a pull request. A draft is fine. If the branch was
   pushed before the pull request existed, push it again or dispatch
   `deploy-preview.yml` on it, because the pull request opening does not deploy.
2. Wait for the **Preview** check to finish green.
3. Read the pull request comment written by the workflow. It names each Worker
   and the Convex preview deployment, and gives the timings. It does not print a
   host.
4. Get the origin of the texting assistant or the gateway as
   `https://<script>.<account workers.dev subdomain>`. The subdomain is not
   printed in public logs. A bot with access to the `preview` environment reads
   it from the workflow's masked values.
5. Sign in as a persona: call `functions/signInCodes:issue` on the preview's
   Convex deployment with the preview deploy key, for an address such as
   `alpha@supa.media`, and use the code it returns. A person runs **Actions →
   Preview sign-in code** instead, which mails the code to the team inbox.
6. Text Tex through `/texts-simulator` on the texting assistant's origin, from
   +1 212 555 0101, 0102 or 0103. Those are the only numbers a preview
   recognises, and nothing reaches a real line.

A bot must never set a texting-line key, mail key, SMS key or payment key on a
preview. It must never point anything at a production or staging origin, or
use a production deploy key, a production identifier or a `context.lc` host. The
one exception is the preview's own `https://pr<N>.preview.context.lc`, which the
deploy adds itself: a bot may open it, but never writes it in a config. A
preview that fails a guard is reported as failed, and is not worked around by
removing the guard.

Making the folders `team` did not open them to Tex's setup read (2026-12-09). In the pinned workspace,
`team` is still written as the old Members position (base `private` plus the built-in `members` grant) until its
pin readers read as guests (`nodesAccess.ts` `positionOf`), and a preview never runs that move. The setup read is
a member reading at `team` with no names, so it could not hold that grant's token. The object's narrowing
(`apps/mcp/src/workspaceStore/setupRules.js`) now writes a setup row granted to the members as `team`, which is what
it is to any member. A row granted to anyone else, and every row outside `ai/production` and `ai/agents`, is
unchanged (`setupRulesMembers.test.mjs`). This pull request's own preview is its proof: a fresh pin seeded with the setup, read by a session scenario with no `tex_setup_door_missed`.

Even with the rules right, the setup door's note lookup is judged as the texting person, who is no member of the pin
and could not find a members-only note (step `absent`). Production shares these notes with all Context users (`team`
plus the `accounts` grant, from the pinned workspace's move to "team means members"), so the seed now writes the setup
folders and notes the same way. A preview's accounts are its fictional personas; the proof is a session scenario with no `tex_setup_door_missed`.

The door's note lookups were the last gap: the pin's object judged them by who is a member there, and the texting
person is not, so every setup lookup answered "absent". A setup-door lookup now carries `setupRead`, and the object
judges it by the same narrowed setup rules as the door's binding (`serve.js` `judgeFor`): at `team`, with no names, in
`ai/production` and `ai/agents` only.

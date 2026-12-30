# Staging

The staging app is served at `https://staging.context.lc`, with MCP at
`https://mcp-staging.context.lc/mcp` and an EAS Update channel named `staging`.
It has a separate Convex deployment in the existing Context project.

`Deploy Staging` is kept but manual-only (`workflow_dispatch`): merges to
`main` skip it (Seyi, Dec 17 2026). Run it by hand against a selected branch
when staging is needed. It does not gate production.
`Promote to Production` (`promote-production.yml`) starts `Deploy to
Production` when the full checks (`full-checks.yml`) succeed on `main`, for the
newest commit they succeeded on (decided by the owner, 2026-11-17). A red run does not deploy.
A collapsed or still-pending staging run does not hold the release. Set
`AUTO_DEPLOY_PRODUCTION` to `off` to leave production to the
manual press below. A merge made with `GITHUB_TOKEN` does not start them, so
it does not start production either. The automatic run is dispatched on
`prod-deploy/<sha>`, a branch at that commit, because a dispatch of `main`
would ship whatever the tip was at that moment.

A staging run deploys only what the commit can affect. Its first job,
`scripts/deploy-plan.mjs`, compares the commit with what staging is running
(the newest successful run, plus any later run that failed part way) and
selects Convex, each Worker, and the app (web export and OTA update) from the
files that changed. A component owns its workspace directories, the workspace
packages it declares, and every file its sources import, including files
Convex and the app import from `apps/mcp/src`. The app declares Convex only to
type its calls, so it owns just the Convex files it imports (`_generated/api.js`
and a few shared helpers): a Convex-only merge rebuilds neither the web export
nor the OTA update. Tests and READMEs do not deploy anything. Dependency, workflow or planner changes, a base that cannot be found,
and any file the planner does not recognise deploy everything. The run summary
lists each component and why it was or was not deployed. Independent jobs run
in parallel, and the live staging check runs on every run.

A manual run deploys everything unless `full` is unchecked. Run it with `full`
after rotating a staging secret, since a component's secrets are synced only
when that component deploys.

To release by hand, open **Actions → Deploy to Production → Run workflow** and select
`main`. The action requires a green full-checks run on `main` for that exact commit,
then deploys the components that changed
since production's last successful run, chosen by the same planner with
`--target production`: Convex, the Workers, web and router. Tick `full` to
redeploy everything, for recovery or after rotating a production secret.

The bot runner's Worker deploys inside the gateway's job, but only when a file
it is built from changed since that last successful run (its own folder, its
image's scripts and the shared files it imports; not its tests or simulator).
Each build of its image is a new image version even from the same files, and a
bot whose run spans one starts its next run without its work folder. The plan
in the run summary has a `bot_runner` row that says which. To force it, tick `full`.

The OTA bundle is exported during the deploy; the upload starts after the backends
succeed and does not hold the production queue. The gateway suite runs again on that same commit, beside the other deploy
jobs; only the gateway deploy waits for it, and a failed suite fails the
release. All jobs use the commit fixed when the action
started, even if `main` moves while it runs. Production builds use production credentials; staging data is not
copied. A failed deployment can be retried with GitHub's **Re-run failed jobs**.

The component production workflows are reusable jobs called by this manual
action. Desktop builds/releases and native store builds/submissions remain
separate manual workflows. This release action does not build native binaries.

Per-branch previews: see [preview environments](./decisions/testing/preview-environments.md).
Every pushed branch with an open pull request gets its own isolated copy of the
backend (named `context-*-pr<N>`, with its own Convex preview deployment). It holds seeded fictional data and sends no text or email, and it
never touches staging or production data.

## Deployment configuration

The GitHub `staging` environment holds staging credentials, synced from the
`staging` fields in the Context 1Password vault. Its
`STAGING_CONVEX_DEPLOYMENT` variable identifies the backend. Before deployment,
`scripts/staging-env.mjs` requires the deploy key, frontend URL, control-plane
URL and app origin to agree with that target.

Staging has separate signing keys, storage-encryption keys, gateway credentials,
Workers, a gateway-job queue, Durable Objects and transcription rate limits.
Cloudflare deployment credentials and the EAS project can be shared because
resource names and update channels select distinct targets.

Live mocks in notes run on their own Worker, `context-embed-staging` on
staging and `context-embed` in production (`infra/embed-sandbox`), on the
account's free `*.workers.dev` address and never on a `context.lc` route. It
deploys from the staging Worker matrix and from `deploy-embed-sandbox.yml` in
production, holds no binding or secret, and differs between the two only in
`FRAME_ANCESTORS`, the app origins allowed to frame it (staging adds every
preview and `localhost`). Staging's copy is the one previews will frame; a preview's web build does not name it yet, so a mock there is the still preview. The web build learns
its address from Cloudflare at build time
(`scripts/workers-dev-origin.mjs`), so the account's subdomain is never written
into the repository
([live-mocks](./decisions/app-and-console/live-mocks.md)).

The web deployment uses the EAS `staging` alias, never `--prod`. Native builds
select the GitHub environment matching their EAS profile, and the staging
profile sets the staging MCP endpoint and sharing origin. Creating a native
binary or submitting one remains a separate manual action.

The workflow verifies the served web bundle contains the staging backend and
MCP endpoint, checks backend signing keys and MCP discovery, and probes the
transcription bindings. Publishing a bundle alone does not pass this check.

## Data and integrations

A new staging backend starts empty. Deploying code never copies production
users, workspaces, storage credentials, grants, billing records or jobs.
Connecting an existing bucket exposes its actual files to the staging code;
separate Convex databases do not isolate those writes.

Any data import needs an explicit selection of workspaces and access policy.
Do not import active sessions, OAuth grants, ingestion tickets, pending jobs,
billing sessions or connector sync state as a shortcut to a working login.
Encrypted storage credentials are bound to workspace IDs and encryption keys;
a copied row cannot be decrypted with staging's independent key.

Google requires its staging callback URL
(`https://staging.context.lc/connect/google`) to be registered on staging's
Google OAuth client. The web app offers Connect Google on the origin its build
names in `EXPO_PUBLIC_SITE_ORIGIN`, and Convex accepts only a redirect on its
own `APP_ORIGIN`, so neither names staging's host in code. Google mail/calendar connection
flags can remain disabled while registration is pending. Email ingestion uses
`staging.context.lc` and requires its own MX records and Email Routing rule to
`context-email-staging`; deploying the Worker does not change production MX.
Billing requires Stripe test credentials and a staging webhook; never populate
staging `appSecrets` with a live Stripe key or production provisioning tokens.

## Free managed storage

Workspace owners can create managed buckets on staging without entering Stripe
or supplying a card. The normal workspace limits, tenant checks, credential
encryption and bucket verification still apply. Staging creates its own buckets;
it does not connect or copy production workspace data. This is free to testers;
Context still pays Cloudflare for the storage and operations.

The backend requires `APP_ENV=staging`, the staging app origin, and its own
platform-provided `CONVEX_CLOUD_URL` to match `STAGING_CONVEX_DEPLOYMENT` before
allowing the test-only Premium bypass. The staging sync sets these deployment
selectors; a client flag or request origin cannot enable it. Production owners
instead use the normal free managed tier: no card, with a 1,000-note cap, or the
paid plan when they want its additional entitlements. Selected services activate
through the existing test activation path, with a distinct staging audit event;
fast search remains an explicit opt-in.

Every managed bucket created by staging is named `staging-ctx-<workspaceId>`;
production retains `ctx-<workspaceId>`. Inspect and select only the `staging-`
prefix when cleaning up test storage. Deleting a bucket leaves its workspace
binding in Convex, so the app may report missing storage afterwards.
A compact Staging pill beside the console storage badge identifies the environment.
Storage activation screens warn that data may be deleted at any time and must
never be the only copy of vital information.

## Seeded personas

Sign in at `https://staging.context.lc` with a code issued for the persona:
`CONVEX_DEPLOY_KEY=<staging deploy key> node scripts/staging-sign-in-code.mjs alpha`
prints one, or run **Actions → Issue a sign-in code** for staging to have it
mailed to the team inbox. Type the address and the code; do not press "send me
a code" first, which replaces it. Each code works once and lasts ten minutes.
The old fixed `000000` is gone (CASA 1.2.1, 2026-11-11), and only these five
addresses can be issued codes this way, only on the isolated staging backend.
They have ordinary workspace permissions, with no admin or production privileges.

| Email | Persona | Personal workspace | Lumio | Maison Solenne | Common Ground |
| --- | --- | --- | --- | --- | --- |
| alpha@supa.media | Alpha Morgan, product founder and campaign collaborator | @alpha | Owner | Editor | None |
| beta@supa.media | Beta Chen, freelance product and program operator | None | Editor | Read-only member | Editor |
| gamma@supa.media | Gamma Ellis, pilot reviewer and volunteer | None | Read-only member | None | Read-only member |
| delta@supa.media | Delta Brooks, creative director and nonprofit lead | @delta | None | Owner | Owner |
| epsilon@supa.media | Epsilon Reed, new collaborator | None | Pending editor invitation | None | None |

Lumio is a fictional tech company, Maison Solenne a fashion house, and Common
Ground a nonprofit. Each shared workspace has eleven sample notes covering active
projects, tasks, meeting decisions, reference material and archived work, plus
an owner-only leadership note among those eleven. Each personal workspace has four
private notes. All figures, suppliers and people are synthetic. The storage
onboarding scaffold adds its usual root files and folder guides.

Run **Actions → Seed Staging Personas** after deploying this version to staging.
The workflow validates the deployment key and URL before making any changes.
Its internal preparation mutation independently checks the server environment,
app origin and platform deployment URL, and refuses name collisions or unrelated
members. Storage provisioning, note writes and verification use normal user APIs.

Check **reset** to restore the 41 fixture notes, fixture roles and Epsilon's
seven-day invitation. Reset overwrites those known notes and removes fixture
memberships that are absent from the matrix; it does not delete extra notes,
other workspaces, storage buckets, or connected integrations. Extra workspaces
created by testers will fail the exact workspace-list verification until cleaned
up. Ordinary seeding fills missing notes and preserves existing fixture text.
Neither operation runs automatically when code is deployed.

Every run verifies all five OTP logins, storage, exact membership lists, denied
cross-workspace reads, owner-only notes, a read-only write refusal, an editor save,
and invitation acceptance. It restores Epsilon to an unjoined account with a new
pending invitation before finishing, and signs out the verification sessions.

Each persona's code is random and issued for it alone
(`apps/convex/functions/signInCodes.ts`), so all five can be outstanding at
once. Expiry, single use and verification rate limits are the ordinary ones.
`issuedSignInCodes.test.ts` covers production/mismatched deployment rejection,
non-allowlisted addresses, concurrent outstanding codes and single use.

The operator seed claims the reserved `@alpha` name for its staging persona.
Ordinary registration and production reservation rules stay in effect.

### Waitlist and invites, live

**Actions → Waitlist Live (staging)** walks invite-only sign-in end to end with
real mail: a stranger joins from the homepage with a reason, staff (the alpha
persona, which must be in staging's `ADMIN_EMAILS`) let them in, the mailed
code signs them in, they take a new workspace to Premium with staging's
no-card upgrade, and they invite a teammate into it and a friend to Context. The three people are `+tag` addresses on one AgentMail
inbox (`AGENTMAIL_INBOX`, read with `AGENTMAIL_API_KEY`), codes and links are
read from it, and the run deletes the accounts and link it made. The same journeys run on every pull request against a fake mailbox in
`apps/convex/__tests__/waitlistJourney.test.ts`.

### Sign-up channels, live

**Actions → Sign-up channels (staging)** checks that each invite door lands on its
own sign-up channel (SUPA-121; staging runs with `SIGNUP_CHANNEL_SPLIT` on). With
real mail on the same shared AgentMail inbox, a host signs in and sends a
shared-note (`/s`) first touch, invites a teammate into a shared workspace, and
refers a friend. The run passes when, in `signupChannels` and in the usage export
sign-ups.csv is written from, the teammate reads `invitation`, the friend
`referral` and the host `invite`. While staging's sign-up is open (`OPEN_SIGNUP`), nobody needs a referral, so
`referrals.send` answers `already` and the run skips the friend, saying so; the
Convex suite (`signupChannels.test.ts`) proves that door. It deletes the accounts
at the end. The
guest pass door needs a live Tex guest chat and a real number, so
`apps/convex/__tests__/guestPass.test.ts` proves it instead.

### Starter notes, live

**Actions → Starter notes (staging)** checks the note a new workspace opens
with. With real mail on the same inbox, it makes a web sign-up (first touch `/`)
and a Tex sign-up (first touch `/texts`, channel `tex`), lays each out as the
welcome screens do, and reads the root: each has "Start here" and none of the
three notes new workspaces were given before 2026-12-29. A second layout must be
refused and the staff persona's workspace must have none. With `screenshots` on
it keeps phone and desktop shots as an artifact. A real never-seen phone can't
be set up on staging (Tex there answers only the persona), so the `/texts` first
touch stands in for the text sign-up's layout.

### Position memory, live

**Actions → Position memory (staging)** checks SUPA-235's rule through the
app's own doors with signed-in people: only whoever holds a position on the
org chart writes its records, and a lesson is signed with who wrote it. In
Lumio, Alpha (owner) lays out two throwaway positions, one held by Beta and one
by Gamma. Beta then types in the console's editor in Chromium, saves whole
notes the way the app does (`/files/write`) and appends sheet rows. The run
passes when Beta's writes land and are signed in the position Beta holds, and
are refused with `POSITION_READ_ONLY` in the other one. It also checks that
the control plane's own save, the app's fallback, refuses Beta in the other
position. Screenshots of the editor checks are kept as an artifact. Everything
the run makes is archived, and every session is signed out. Codes are issued
inside the job and never printed. It is manual only, and each run needs
Finance's yes first.

### Fixture logos

All five seeded workspaces have generated, distinct image logos. Sources and
prompts live in `scripts/fixtures/staging-logos/`. The seed workflow applies
missing logos after its account checks; reset restores them. To apply only the
logos without changing notes or memberships, run `scripts/staging-logos.mjs`
with the same staging environment variables (no deploy key required).

## The CLI, live

**Actions → CLI Live (staging)** runs `scripts/staging-cli-live.mjs` from the
branch you pick: it signs in as `alpha@supa.media`, logs the
`@supa-media/context` CLI in through the real OAuth flow (the persona's session
approves where a browser would), lists workspaces, runs `orient` and a search
from the terminal, fires the session-end hook and checks the capture lands,
installs and uninstalls Cursor's MCP entry, and logs out. It archives the
capture note and revokes the grant it made, so repeated runs leave the persona
as the seed left it. It needs no secret, only the staging environment's
`STAGING_CONVEX_DEPLOYMENT` variable.

## A form answer waking Tex, live

**Actions → Form wake live (staging)** runs `scripts/staging-form-wake-live.mjs`
from `main` only (forms cut A3, `docs/decisions/forms/form-wakes.md`). The alpha
persona signs in on its personal workspace through the CLI's OAuth login,
writes a form named for the run with its answers at `forms/<name>/<name>.csv`
and a playbook with `mode: none`, writes a `.csv` no form names, and submits
one fake answer through the gateway. After the 2-minute window it reads
Workers Observability for `context-mcp-staging` and `context-agent-staging`,
keeping only `event`, `outcome`, `rows`, `batched`, `reason` and `why` as
codes, and passes only when the gateway logged one `form_rows_wake
outcome=sent rows=1`, Tex logged `form_rows_in outcome=queued`, and the
unnamed sheet woke nothing. `form_rows_in outcome=no_chat` means the persona
has no Tex chat on staging. **Actions → Form wake one text (staging)** (`scripts/staging-form-wake-one-text.mjs`) sends exactly one staging text from the persona's simulated number and does not unlink, so a 1:1 exists for that e2e. Everything it made is archived and its grant
revoked, whatever happened. The deploy key sits on the run step alone and the
Cloudflare token on the log step alone.

## Tex in a note's comments, live

Staging Tex (`context-agent-staging`) calls production's gateway, which refuses
a staging grant. A comment or mail run calls back with the person's own grant,
so staging's gateway asks `context-agent-fresh` for those (`NOTE_RUNS`,
`apps/mcp/wrangler.toml`): the same code, deployed with staging Tex and bound to
staging's gateway. **Tex in notes Live (staging)** in Supa-Media/tex, from
`main` only, asks for a separate note, some research and an email that must
wait, with the real model.

## A new number texting Tex, live

**Not on staging since 2026-12-07.** Staging Tex runs on production Context, so
these runs set their fictional numbers up as real production accounts (six were
left there). `/agent-texts/setup` is now closed to Tex's staging Worker, so a
new number is set up on a pull request's preview instead: its own Convex
deployment, its own texts simulator. Any account
made with a 555-01XX number is marked a test user
([test-users](./decisions/app-and-console/test-users.md)).

**Actions → Text sign-up live (preview)** (`text-signup-preview.yml`, input
`pr`) runs `scripts/staging-text-signup-live.mjs` from `main` only, on
`pr<N>`'s preview (it refuses staging). A fresh fictional number (+1, a random
area code, 555-01XX) is admitted past the preview's waitlist, texts Tex
through that preview's simulator, introduces itself by name and takes the
handle Tex suggests (or texts one of its own), the same setup a
real never-seen number gets. It passes when the number's new account has a
`signupChannels` row with channel `tex` and the usage export that
`sign-ups.csv` is written from leaves the sign-up out, since a 555-01XX number
is a test user. A preview names no usage workspace, so there is no sheet: the
export is the check. The account
stays on the preview under its fictional number. The log holds step names,
timings, the channel and the ref, never an account id, a key or Tex's words.
The preview environment's `CONVEX_PREVIEW_DEPLOY_KEY` (which reaches only
`pr<N>` deployments) and the Cloudflare token that reads the workers.dev
subdomain, masked, are its secrets. With `first_texts:
sources` seven fresh numbers instead open with the words tex.lc types (SUPA-326), and with those words deleted, edited
and made up; each must sign up with its name saved and the right `ref`, or none. **Actions → About-you setup live
(preview)** runs the about-you check below the same way.

**Actions → About-you setup live (staging)** runs
`scripts/staging-about-you-live.mjs` from `main` only. Each scenario (typed,
voice, skip, decline, gmail; all by default) sets a fresh fictional number up the
same way, waits for the notes-ready text, then answers as that kind of new
person. The voice scenario sends the words a voice note's transcript would
carry, since the simulator takes text only. It fails when the notes-ready
turn sends Gmail first instead of starting the about-you, when a sign-in link
is in Tex's own words, or when the Gmail link does not go exactly once, by
code, after Tex marks Gmail offered. When Tex brings Gmail up in his own
words and no link has gone (any scenario but skip), the person says yes once,
and the run fails if the link still does not follow: asking about Gmail is the
offer, and the mark is what sends it. The gmail scenario always says yes to
Gmail after the about-you, and passes only with the mark made, exactly one
sign-in link from code and no link in Tex's own words. Which steps Tex marked
(`texOnboardingEvents`) is otherwise reported, never failed. Same secret, same
log rule.

## Tex's browser, live

**Actions → Browser Use Worker e2e (staging)** runs
`scripts/staging-browser-use-e2e.mjs`, from `main` only (the job does not run
for any other ref). The alpha persona signs in with a code the script issues
for itself (never printed). If the simulated number (default `+12125550190`, a
fictional 555-01XX one) is not alpha's yet, it texts Tex through
`https://staging.context.lc/texts-simulator`, opens the "connect your account"
link Tex sends with alpha's session and texts back the code, as a person
would. Then it asks Tex to open the Air France check-in page, opening the
guest "booking details" path if the fields are not on the first screen, with
no sign-in and nothing typed or submitted.
It passes when Tex reports the form's booking reference and last name fields
and no bot wall or Chrome error. An idle reCAPTCHA badge with no challenge
showing is not a bot wall. The simulator key is derived from the deploy
key, so reruns reuse the number; if another key holds it (HTTP 409), dispatch
with a different 555-01XX number. The script waits up to 12 minutes for Tex's
verdict (Tex's browser job may run 15; the workflow job stops at 20). The log
holds step names, timings, the verdict and Tex's browse reply masked and
truncated (links, link codes and tokens replaced), also when the wait times
out; never a code, key or raw text. The staging environment's
`CONVEX_DEPLOY_KEY` is its only secret.

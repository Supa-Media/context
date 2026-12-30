# The preview sandbox: what is real, what is mocked, what is planned

**Hosted PR previews are retired.** Build, deploy and sign-in workflows are disabled.
The legacy gateway still requires Convex for application data. Keep it offline until
an isolated Cloudflare sandbox can run with synthetic fixtures and no sign-in.
Never point a preview at production. Preview cleanup remains active. Its manual
`batch` input permanently removes the listed PR environments and storage, even
for open PRs. Use only the approved numbers from the latest sweep.

## Manual dev slots

The [two development slots](../scripts/dev-slots/README.md) on this dedicated branch use offline workerd storage and the test console. Each run tests an exact PR head and publishes a downloadable build. There is no hosted customer sign-in.

## Historical setup

Every pull request from a branch in this repository gets its own live copy of
Context, in two halves: `.github/workflows/preview-build.yml` builds the branch
with no secret, and `.github/workflows/deploy-preview.yml` deploys that build
with main's scripts (P-24). It is a Convex preview
deployment, the gateway with fresh Durable Objects, and the router with the
web app, all named `pr<N>`. It is seeded with five
fictional personas and 41 notes (plus one test user, "Signup Test", made with
a fictional 555-01XX number and marked as one, so the console's "Test users"
filter has someone to show), sends no texts or mail, and is deleted when
the pull request closes. Why it is built this way is in
[preview-environments](./decisions/testing/preview-environments.md); this page
is the catalog of how it differs from production.

Project authority is enabled for every workspace in the preview gateway. Use
the seeded Lumio workspace to check its roles. Alpha owns it, Beta edits it,
and Gamma is a member. Test workspace isolation with Gamma, who can access
Lumio and has no membership in Maison Solenne.

Last checked 2026-11-20 (the Tex Worker's source, 2026-11-29) against the live account, the deploy and cleanup logs,
and the code. "Checked on every preview" means the deploy's smoke test
(`packages/sandbox/src/smoke.mjs`) proves it each push.

## Durable Object namespace routing

The private Worker `context-preview-pool` runs five gateway classes that only need their own storage. Live tickets, Gmail push bookkeeping, the search-quality key, the search test set and CreditRest each have one shared namespace. A sixth namespace hosts presence rooms. The emulator uses a seventh namespace through a separate entrypoint that pins its OAuth origin to the PR. An eighth namespace records which objects belong to each PR. The preview host has no public URL, staging credentials, staging services or access to workspace storage.

The private PreviewPresence service carries WebSocket upgrades. Each room uses a hash of its logical name inside the PR and generation. The room signs live authorization requests with a purpose-specific key derived from that preview's gateway credential. The callback destination comes from the physical tenant and trusted account subdomain. The gateway checks the signature and timestamp before checking the sender and recipients against current grants. Relay failures deny the frame. Room storage holds no bearer token. Verify actual callback delivery and socket teardown in a hosted preview before rollout.

The trusted deployment reads the host revision and bindings from Cloudflare. Main must contain the deployment commit. The classifier compares both Git trees, following gateway imports and checking schemas, builds, bindings and migrations. A fresh UI-only preview uses the pool when the graph is unchanged. Unknown inputs, a missing host or changed object code use dedicated namespaces. Tex main uses a private PreviewCredit binding to the same per-PR credit record as the gateway, even if SearchBudget is local. A custom Tex ref keeps the gateway dedicated so the branch can bind CreditRest directly. A ref change between planning and dispatch stops the run. Existing dedicated previews stay dedicated. If a pooled gateway needs isolation, a new migration provisions its missing classes. That transition starts the six local stores empty. It does not copy the old records or delete the PR.

The branch gets a service binding whose platform-supplied props identify its PR. The gateway entrypoint accepts only five named object types on tenant-scoped objects. The registry checks the public GitHub PR daily. After confirmed closure it revokes admission and purges the recorded objects in bounded batches, preserving revocation markers. An outage delays deletion. After the purge completes, an exact GitHub open-state check admits a reopened PR into a fresh generation. Old requests remain bound to revoked storage. The staging screenshot service is omitted from previews. Live screenshot integrations require a preview-local replacement.

Before enabling the new deploy workflow, configure the same independent random `PREVIEW_AUTH_ROOT` (at least 32 bytes) in both trusted preview deploy environments and integrate the Tex credential reader first. Never reuse a staging key. Each new preview, including an isolated one, derives separate gateway, agent, email and storage keys by PR and purpose. Fresh JWT keys invalidate existing preview sessions on redeploy. Provider keys are omitted, so live provider calls are unavailable. A missing root stops deployment. The deploy stops before changing an unmarked gateway. Its existing encrypted records need a separate migration before redeploy. Both workflows reject legacy credential fallback. The gateway and Tex secret inventories are scrubbed before upload, and Convex removes inherited provider keys. Avoid rotating the root while encrypted preview records are needed.

Do not dispatch Preview namespace host (`deploy-preview-pool.yml`): the host stays as published from `596dd844` on 2026-12-24, because main changes the compared code too often to keep it current ([why, and what would bring it back](decisions/testing/preview-environments.md)). Changing or deleting the host needs the CTO's yes first. The existing preview budget of 21 namespaces falls to 14 for the shared route, plus eight once for the host. The Tex companion can save one more namespace per eligible PR for a one-time cost of one SearchBudget namespace. It requires a verified pooled Context binding, matching Tex inputs and its own manually deployed host at the current main revision. Other Tex objects remain dedicated. A new preview does not use the host: its gateway keeps every class in one namespace of its own, below.

### The gateway's object classes share one namespace of its own

A new preview's gateway keeps all eleven of its object classes in one, `PreviewAllObjects`, exported by its own Worker (`packages/sandbox/src/pool/objects.mjs`). Each object's name carries its kind (`<Kind>\u001f<name>`), and the object runs that kind's own class, unchanged, on its own storage. The trusted deploy rewrites the rendered config (`pool/config.mjs` `sharedObjectsConfig`): the eleven bindings name the one class, their eleven migrations become one (`preview-objects-v2`), and `PREVIEW_OBJECTS = "v2"` tells the preview entry to lay a stand-in over each binding, so every caller asks for the names it always did. A branch's own config may not name the class or the marker. Such a preview uses nothing of the shared host's, not even for its emulators.

Nothing is shared with another preview, staging or production. The namespace belongs to `context-mcp-pr<N>`, so its code, environment, secrets and alarms are that Worker's, and deleting the Worker deletes every object in it, as before. A pull request that changes object code runs its own code inside the class, so no classifier gates this and no preview needs to move back for a code change. Inside the namespace, a kind is the text before the first separator, so a name cannot reach another kind. A stand-in gives ids by name only; an object reached with no kind in its name runs nothing and is dropped from memory. The one name that is its own kind is the credit rest's (`ai-gateway-credit-rest:v1`), because Tex's preview Worker reaches that object too: Tex's deploy reads which class holds it off the gateway's own binding.

Which previews: a preview keeps the layout it was made with, since no migration moves an object between namespaces. There are three: a namespace per class (made before 2026-12-24, or from a branch cut before then), `v1` (`PreviewObjects`, only WorkspaceStore, TexStore, DataSync and SearchBench in one) and `v2`. A fresh preview takes the newest its build exports. A build without the class its preview is on is refused with "Merge main into the branch", and nothing is changed. To move a preview to the newest layout, merge main into its branch, delete the preview (`cleanup.mjs delete <N>`, or close and reopen the pull request), and push; its next deploy makes it fresh with its seeded data. The repository variable `PREVIEW_SHARED_OBJECTS` set to `off` gives fresh previews a namespace per class again.

A class added to the gateway goes in `OBJECTS_VERSIONS.v2` and `OWN_CLASSES` too, or each new preview spends a namespace on it; `pool-config.test.mjs` fails until it does. A branch cut before the class existed still renders without it.

Counts: a new preview makes 2 namespaces without Tex, its gateway's and its emulators', where it made 12. The emulators keep their own because their packages need Node's modules, which the real gateway runs without. `node scripts/preview-objects-workerd.mjs` holds the isolation in workerd with the gateway's real classes, including Tex's reach to the credit rest, and an alarm and a hibernated socket waking an object by name. Local workerd is not Cloudflare: check on the first hosted preview that a workspace's alarm and a reconnecting live socket still work, and that the account inventory shows one `PreviewAllObjects` namespace for it.

Run `node scripts/preview-pool-workerd.mjs` after installing workspace dependencies to exercise the service boundary in workerd. Local checks do not establish that Cloudflare accepted the release. Check the deployment summary, the actual service binding, and the account inventory before reporting hosted savings.

## How to use one

A preview is the quick way to iterate on a code change: open the pull request as soon as there is something to try (a draft pull request is fine), push as often as you need, and test each push here. Keep auto-merge off until it works, because merging deletes the preview.

1. Open a pull request and push. **Preview build** builds it with no secret,
   then **Preview** deploys it, and a comment on the pull request names the
   Workers. To redeploy without a push, run **Actions → Preview build** on the
   branch (`full` rebuilds the web app too). A change to `packages/sandbox` or
   the preview workflows takes effect on previews once it is on main, because
   the deploy runs main's copy. Context's own preview Workers hold no search,
   maps or Anthropic credit key, so the gateway's web search answers that it is
   unavailable. Tex's preview Worker, deployed from Tex's main, may hold Tex's
   own copies of those keys (`TEX_PREVIEW_WORKER_SECRET_NAMES` in
   `packages/sandbox/src/guards.mjs`). A branch cut before P-24
   still carries the old push-triggered `deploy-preview.yml`, which runs that
   branch's code with the preview keys: merge main into it before you push
   again, and its preview moves to the keyless build.
   **A preview is Context alone unless the pull request asks for Tex** (Dev,
   2026-12-21: "allow context previews to run on its own"). A line `Tex ref:
   main` in the description, then a push, adds Tex's Worker from Tex's main;
   everything that texts Tex below needs it. Without the line nothing starts
   or waits for Supa-Media/tex, the preview takes 8 fewer Durable Object
   classes, and the app's Tex panel has nobody to answer it. A preview that
   already had Tex keeps the Worker it has, no longer rebuilt.
   **Trying a Tex pull request before it merges.** Tex's merges go straight to
   production, so a Tex change is tried here first. Put a line `Tex ref:
   <tex branch>` in a Context pull request's description (a draft is fine;
   a pull request needs one commit, and `git commit --allow-empty` is enough)
   and push or run **Preview build** on it: its preview deploys Tex's Worker
   with that Supa-Media/tex branch's code instead of main's
   (`scripts/tex-preview-ref.mjs`; Sayo, 2026-11-30: "id like to not be testing
   in prod"). Tex's workflow itself always runs at tex's main, since tex's
   `preview` environment deploys only from main, and keeps main's checks
   (tex#202). Anything but a plain branch name runs main; no line deploys no Tex. Then
   text it as below: a 1:1 and a group in `/texts-simulator`, or a made-up
   group in the Lab with `code: "#<this pull request>"`. To pick up a new tex
   commit, push the tex branch and run `pnpm preview <this pull request>` in
   tex: about a minute, Tex's Worker only, no Preview build here.
   An agent texts it with `tex_dev` `test_chat { op: "open", code: "#<this
   pull request>", source: "maya" }`, then `send`: Tex's Worker starts **Lab
   preview chat** (`.github/workflows/lab-preview-chat.yml`) on main, which
   signs `alpha` in on this preview and carries each call to its texting
   Worker and back (`packages/sandbox/src/lab-bridge.mjs`; about a minute to
   start, stops after twenty minutes unused; its console grant is kept in the Actions cache and reused across runs for 40 minutes, so restarts do not spend the preview's mint budget). The console sign-in counts as a
   Tex developer only on an isolated preview (`labWho.ts`, Context #765): on main
   and staging it stays refused, so a preview needs a branch that contains #765.
2. Sign in to the web app: open `https://pr<N>.preview.context.lc/dev-sign-in`, sign in to
   Cloudflare Access with your supa.media account, and pick a persona
   (`docs/decisions/identity-and-access/dev-sign-in.md`; staging has the same
   page). Without Access set up yet, or as a fallback, sign in in this order: on the preview's `/login`, type the
   persona's address (`alpha@supa.media` to `epsilon@supa.media`), press
   **Continue**, and stay on the code box. Only then run **Actions → Preview
   sign-in code** with the pull request number and that persona; the code is
   mailed to the team inbox. Type it into the code box and press **Continue →**.
   Do not press **Resend code**, and do not go back and press **Continue** on
   the address again: each mints a new code that replaces the mailed one, and a
   preview sends no mail of its own. If you did, run the workflow again.
   To link a phone to Tex on a preview, in this order:
   1. Sign in at `/login` with a sign-in code: enter the address first, then
      run **Preview sign-in code**.
   2. Text "hi" in `/texts-simulator` and open the link Tex sends.
   3. When "Check it's you" shows, press **Send**.
   4. Run **Preview sign-in code** with that persona and `step: email-code`.
   5. Type that code within 10 minutes, then text the "link XXXX" code back.
   Pressing Send again replaces the "Check it's you" code; run the workflow
   again after it. Any other big change asks "Check it's you" the same way:
   steps 3 to 5.
3. Text Tex in the app's Tex chat. Nothing reaches a real phone.
4. Look at it signed in without a person: run **Actions → Preview screenshots**
   with the pull request number, a persona, and the shots (paths, each with
   optional `click:`/`key:`/`wait:`/`type:` steps). It signs the persona in
   inside the runner and uploads pictures at the desktop (1440), medium (1100)
   and phone (390) layouts as the run's artifact
   (`packages/sandbox/src/screenshots.mjs`). Agents check a UI change this way
   before it merges. The same Action also runs by itself after every preview
   deploy of a pull request that touches `apps/mobile`: it walks the panel
   matrix (`packages/sandbox/src/uiMatrix.mjs`: the file tree and the right
   panel each open and closed, a note open or none, Tex answering while the
   panel folds, at every layout) as delta, and posts a **UI matrix (signed
   in)** status on the pull request that fails when a folded panel still
   draws itself or the page scrolls sideways. A Preview run that deployed
   nothing (a push made just before its pull request opened) starts no
   matrix: there is no preview to sign in to until the run that deploys it.
5. Sign an AI agent in to drive the preview in its own browser, with no
   mailbox and no new secret:
   - `node packages/sandbox/src/agent-sign-in.mjs keygen` makes a throwaway
     key pair, keeps the private half in a file on the agent's machine and
     prints the public half.
   - Run **Actions → Preview agent sign-in** with the pull request number, a
     persona and that public key. The runner signs the persona in on that
     preview and prints one `AGENT_SIGN_IN …` line: the preview's address and
     the session, sealed to the key (X25519 + AES-GCM). The log is public; the
     line is unreadable without the private key.
   - `node packages/sandbox/src/agent-sign-in.mjs open "<the line, or the whole
     job log>"` writes a Playwright storage state and prints the address;
     `browser.newContext({ storageState })` opens the app signed in. Add
     `--shoot "/console"` to take the desktop, medium and phone pictures
     there and then (the signed-in app is under `/console`; set
     `CHROMIUM_PATH` to use a Chromium of your own).
   - A big change (a username, an email) asks "Check it's you". Press Send in
     the app, run the same workflow with `step: email-code`, and `open` the
     new line: it prints the code that session is waiting for, which the agent
     types in. Only a persona's code on an isolated preview, and only one a
     session already asked for (`functions/emailProof:previewReissue`).
   It is a workflow, not a tool on the Context MCP, so production never holds
   the preview deploy key (`packages/sandbox/src/agent-sign-in.mjs`).
6. Run the new-number setup check on a preview. Actions → About-you setup
   live (preview), with the pull request's number and a scenario, takes fresh
   fictional 555-01XX numbers through name-first sign-up, the about-you and
   the Gmail step on that preview (`scripts/staging-about-you-live.mjs`). It
   replaces the staging run for new numbers: since tex#445 staging Tex answers
   only the staff test persona.
7. Look at Agent Mail on mail shaped like a real workspace's. Sign in as `alpha`
   (step 5), then run `node packages/sandbox/src/mail-shape-seed.mjs`: it fills
   Lumio with about 1,200 made-up mail notes and 33,000 messages (notes a dozen
   names wrote in, two bots' own chats, 208 closed threads in one chat, old mail
   with no subject, apps, helpers and leavers), the bots' cards and an org chart
   with Alpha at its top (`packages/sandbox/src/mail-shape.mjs`). One of
   Alpha's reports has eight threads waiting on Alpha and one has no mail yet,
   and four pages ask for something with no mail behind them. Tidy fixtures
   hid eight faults that the first real mailbox showed at once (2026-12-22).
   Then time it: `node packages/sandbox/src/mail-speed.mjs` (`--phone`) presses
   through every surface and fails when more than 5 in 100 presses take over 0.2
   seconds to show their words, or when the first load misses its own budget.
   Then play one person's whole path through their asks on it, with their bots
   signed in as themselves: `node packages/sandbox/src/mail-story.mjs --owner
   alpha.json --other beta.json` (`--phone`, `--only <words>`, `--shots <dir>`).
   Each step prints PASS, FAIL, or WAIT for a part that preview doesn't have
   yet, and the times are held to a budget. It leaves its own made-up mail
   behind. Run it after a change to asks, their rules or Agent Mail.
8. See Clean URLs (SUPA-233) on a preview. They are off by default on every
   preview, as in production. Add the label `preview: clean-urls` to the pull
   request before a push (or run Actions → Preview build on its branch): that
   build exports the web app with `EXPO_PUBLIC_CLEAN_URLS=on`, and its deploy
   gives the preview's router `CLEAN_URLS=on`. Other previews are untouched.

## Real, as in production

| What | How it is known |
| --- | --- |
| Its own Convex deployment, preview Workers and tenant-scoped Durable Objects (notes and the rest of the workspace's state) | Named `pr<N>`; the guards refuse any production or staging identifier (`packages/sandbox/src/guards.mjs`). A first deploy puts each Worker up once without its bindings to what does not exist yet (`packages/sandbox/src/bootstrap.mjs`). A gateway deploy that Cloudflare refuses while the texting assistant exists (an assistant built from an older Tex still binding a class the gateway now deletes) is tried again after the assistant is rebuilt from Tex's main |
| Five personas, their workspaces, memberships and 41 fixture notes, in managed buckets of their own | The seed, every preview |
| Usage source (`USAGE_WORKSPACE`) enabled for preview QA against the seeded fixture workspace `lumio` (alpha owner, fixture data only), never production's `supa`; production and staging keep their own config | `[env.preview.vars]` in `apps/mcp/wrangler.toml` (preview-only; CTO ruling, 2026-12-29) |
| Tex answering in the app's Tex chat | Checked on every preview |
| A fresh sign-up's one starter note (Start here): on for everyone, in production too (launched 2026-12-10, Sayo 2026-12-09; `notes.starter-notes` deleted), so a new web or Tex sign-up shows it | `apps/convex/functions/lib/workspaces/starters.ts` |
| Where the preview's Tex Worker comes from: Supa-Media/tex's main, not this pull request, and only when the description has a `Tex ref:` line. Each such run starts tex's `deploy-agent-preview.yml` for `context-agent-pr<N>` with `TEX_DISPATCH_TOKEN` (a token on that repository alone) and fails if that run fails. The wait is `scripts/tex-run.mjs`: conditional reads every 20 seconds, so an unchanged run costs no rate limit, and a GitHub rate limit is waited out; if it outlasts the ten-minute wait the run cancels itself and its report says pending, never failed, so re-run it once the limit resets; this repository still checks the Worker holds no line, mail or payment key and deletes it with the preview. A Tex code change is tried on tex's own previews | `.github/workflows/deploy-preview.yml`, held by `scripts/production-release.test.mjs` and `scripts/deploy-plan.test.mjs`. The run waits on `/health` between steps: the gateway before Tex deploys, the texting assistant after, and the gateway again after its second deploy ([deploy-order](./deploy-order.md)) |
| Tex's setup (`ai/production/`, `ai/agents/`) in the `context-lc` pin, copied from production once, when the pin has none. Label the pull request `refresh-tex-setup` to copy it again on each deploy after production's setup changed | `.github/workflows/deploy-preview.yml` ("Give the preview's pin Tex's setup"), `packages/sandbox/src/seed.mjs` `writeSetupNotes` |
| Search by meaning (the workspace object's index, Workers AI embeddings) | Checked on every preview |
| Web search, maps | Same keys as staging |
| The app at both of the preview's addresses, `context-router-pr<N>` on workers.dev and `https://pr<N>.preview.context.lc`: the deploy adds the second one to the gateway's `ALLOWED_ORIGINS` itself. A preview deployed before 2026-12-25 gets it at its next gateway deploy | `packages/sandbox/src/config.mjs` `renderSource`, held by `preview-address.test.mjs` |
| Kept out of search: the router on a preview (`*.workers.dev`, `*.preview.context.lc`) and on staging answers `/robots.txt` with `Disallow: /` and puts `X-Robots-Tag: noindex` on every answer | `infra/router/src/icons.ts` `isNonProductionHost`, held by `icons.test.ts` |
| Room for a new preview: a first deploy budgets 21 free Durable Object namespaces, less 10 with every gateway class in one (3 with four of them, 7 on the shared host) and 8 without Tex, above 20 kept for production and staging, or it stops before any Worker deploys. One such run goes at a time: the others wait, in order, with their deploy job shown as pending. A push to a finished preview does not wait, one made before the newest gateway class included | `scripts/preview-room.mjs` decides who waits; `packages/sandbox/src/namespaces.mjs check`; the sweep logs the count (`namespaces.mjs count`) |
| Storage keys: the seeded workspaces share one Cloudflare key that opens their buckets alone, so a preview makes 1 account API token instead of 8. A workspace made later gets its own. A refusal fails the seed naming the call | `apps/convex/functions/lib/managedProvisioningFns/previewSharedKey.ts`; `packages/sandbox/src/seed.mjs` `storeStorageToken` |
| Teardown: Workers, Workflows, Durable Objects, Convex deployment, emptied buckets, search databases, indexes and scoped R2 tokens, each checked gone. Tokens are revoked before buckets are emptied, and the sweep spends 5 minutes at most emptying one preview; the next sweep finishes it | `packages/sandbox/src/teardown.mjs` `verifyGone`; a leftover fails the cleanup run |
| How many API keys the storage account holds: each cleanup and sweep logs the total, never a key's name, id or value. A preview makes one key per workspace | `packages/sandbox/src/teardown.mjs` `keyCountLine` |
| Why Cloudflare refused a workspace's storage: the setup step logs its status, error code and message, with names, ids and key-like text removed. A branch without this change says "not recorded by this branch" | `refusalDetail` in `lib/managedProvisioningFns/refusal.ts`; `packages/sandbox/src/seed.mjs` `publicRefusal` |
| A pull request that merges while its preview deploys is not torn down under that run: the cleanup sweep skips a closed pull request whose deploy run is still going, and that run's last step deletes the preview, even when cancelled. Deleting its Workers mid-run failed the run on a service binding (Cloudflare code 10143). A run that finds its pull request closed (when it plans the namespaces, before the first Worker, and again before the seed) skips the rest of the deploy and ends green. If the pull request was reopened before that last step, the run fails and asks for a new push, because a green run counts as deployed. A pull request that moved to a newer commit also fails at the plan | `packages/sandbox/src/cleanup.mjs` `deployingPullRequests`; `scripts/preview-do-route.mjs` `closedPull`; `packages/sandbox/src/still-open.mjs`; the daily sweep is the backstop |

## Mocked, because a preview cannot have the real thing

| Production has | The preview has instead | Why |
| --- | --- | --- |
| Texting lines (iMessage, SMS, WhatsApp) | The app's Tex chat | A line is a real phone number shared by every customer; a preview must never text a real person |
| Tex's number (`TEX_NUMBER`) | A fictional stand-in, +1 555-555-0100, on every preview whatever its variables say, which `/texts-simulator` answers for (`apps/convex/functions/lib/previewTexLine.ts`). The web "Text Tex" handoff shows it, so `text-tex-handoff-preview.yml` can test the handoff end to end | A real line must never show on a preview, and a preview must still be able to show the screens that name one |
| Outgoing email and SMS (sign-in codes, invitations, Tex's mail) | Nothing is sent. Sign-in codes are issued by CI and mailed only to the team inbox, from `preview-sign-in-code.yml`, whose job binds the `preview-mail` environment (main only) so the mail key is never in the `preview` environment. A phone sign-in code for a 555-01XX number that has texted Tex in `/texts-simulator` lands in that simulator thread, through the preview's own Tex Worker (`TEX_AGENT_ORIGIN`, [sign-in-codes-from-tex](./decisions/texting-assistant/sign-in-codes-from-tex.md)). A never-seen 555-01XX number's code is held instead of sent, and only CI reissues it with the preview deploy key (`phoneCodes:previewReissue`), so a run can sign up a new number on the web | Same reason: no mail key ever reaches a preview |
| Mail in (a group chat's address) | None | Mail routing is per domain; a preview has no domain of its own |
| Billing (Stripe) | A test Premium switch the seed turns on | No payment key on a preview |
| The per-workspace search database (D1) and Vectorize | The workspace object's own word and meaning indexes | A preview's config may not bind D1, Vectorize or R2 (`config.mjs`); the object indexes are production's first choice anyway |
| Its own screenshot, transcription and live-mock sandbox (`context-embed`) Workers | Staging's, shared by every preview; the sandbox's `frame-ancestors` lists `https://*.preview.context.lc` for it, though a preview's web build does not name the sandbox yet, so mocks there are still previews. The scripts-off HTML block's page is the pull request's own, answered by its emulators Worker, on a host apart from the app's (`packages/sandbox/src/previewStill.mjs`) | One copy is enough for stateless helpers |
| Scheduled jobs (sweeps, backstop pushes) every 1 to 30 minutes | The same jobs, each at most hourly (`apps/convex/functions/lib/previewCrons.ts`) | A preview has nothing to sweep and its pushes are scheduled when asked; minute jobs on every open preview cost about 8,000 Convex calls a day each (Finance, 2026-12-02) |
| The desktop and phone apps | The web app only | Native builds are separate, manual releases |
| Google sign-in, Gmail and Calendar | The preview's own emulators (`context-emulators-pr<N>`, [packages/emulators](../packages/emulators/README.md)): connect Google as any persona; staging's Google client is never copied. The emulator's account chooser has no tick boxes: to try a partial consent, remove a scope from the chooser's hidden `scope` fields in the browser's developer tools before picking the account, and Google's answer carries only what is left | Real Google accepts only redirect addresses registered in advance, and every preview's host is new. An emulator has no such limit (Dev2, 2026-11-22: mock outside APIs in previews) |

## Known gaps, planned

| Gap | Plan | Status |
| --- | --- | --- |
| Group chats | A group mode in `/texts-simulator`: 555-01XX members, the real group path, replies to the group's log. Background jobs, cross-chat asks and routines in a simulated group refuse to send for now | Merged; on a preview after its next push |
| Web app in a real browser | A smoke check: Chromium opens `/login` with no page errors | In review |
| Background jobs | Unproven on a preview: asked from the app chat for a job, Tex answered directly and no job ran (a preview, 2026-11-20). Next: a task that needs a job, and job reports to the app chat and the simulator | Open |
| Gmail, Calendar, Google sign-in and Resend | [`packages/emulators`](../packages/emulators/README.md): one place for every API stand-in (Vercel Labs' emulate, our own, or elsewhere), deployed per preview as `context-emulators-pr<N>`, with the gateway (built with `__CONTEXT_EMULATORS__`) and Convex (`EMULATORS_ORIGIN`, preview only) sending Google calls there | Wired; Resend, Calendar sync tokens and Google Chat next |
| Word search checked by the smoke test | One exact-word search beside the meaning search | Planned |

## Will not be supported

- Real texts, calls or mail to or from a preview.
- Real payments.
- Real Google accounts, Gmail or Calendar (previews get the emulators instead).
- Any production or staging data in a preview, including the `context-lc` site (a preview's `context-lc` workspace has storage of its own, and none of the site's notes).
- A preview of a fork's pull request: forks never get secrets.

## Preview runner (SUPA-432 route 2)

Only a pull request carrying the `preview-runner` label gets a preview runner: a private Worker
`context-runner-pr<N>` plus its preview-only GitHub stand-in `context-standin-pr<N>`. It has no container,
no cron, no public URL and no background bot features on; its config comes from main's `infra/bot-runner/wrangler.jsonc`
template plus the pull request number and label only, never from the branch's config. The keyless preview build
(job `preview-build.yml`) bundles the runner from the branch head with no secrets and emits a manifest; main's
`deploy-runner` job checks out main at a pinned SHA, validates the artifact against the manifest/file allowlist,
and deploys it, before the emulators Worker gets its generated `PREVIEW_RUNNER` binding. `GITHUB_STANDIN` and
`QA_DRIVER=1` are added only for a labelled pull request. The QA driver route `/__qa/githubCall` is reachable
through that binding and needs the per-preview QA secret. The route fails closed with 403 when `GITHUB_STANDIN`
is absent. Removing the label or closing the pull request deletes the runner, its Durable Object storage and the
stand-in (`scripts/preview-runner.mjs teardown`). The container intercept is not used and not tested on this route
(no-container path only).

## Adding something to a preview

Everything a preview creates is listed in `packages/sandbox/src/resources.mjs`. For each kind, it records how the kind is
created, the step that tears it down, and the line the gone-check reports while the kind still exists. Things a preview
only uses are listed there too, each with the reason it needs no teardown: shared `*_preview` Analytics Engine
datasets, Workers AI, short-lived R2 credentials, and so on.

The **Every preview resource has a teardown** guard (`packages/sandbox/src/resources-check.mjs`, in Fast Guards) fails in
these cases:

- a Worker config gains an `env.preview` key that is not registered;
- the agent's preview Workflows differ from the ones cleanup deletes;
- the deploy makes a Worker that cleanup does not delete;
- code a preview runs calls a Cloudflare `/accounts/<id>/…` API family that is not registered.

Its test runs cleanup against a fake account holding one leftover of each owned kind. It requires the leftover to be
gone afterwards, and it requires the gone-check to name the leftover when the teardown step is skipped. A new owned
kind therefore lands with its teardown, or CI stays red.

A preview for trying a Tex branch before it merges: open a draft pull request here and run `pnpm preview <number>` from the Tex repository on that branch.

## A preview made before scoped auth is made again (SUPA-225)

A preview gateway with no `POOL_AUTH` marker is refused by `scripts/preview-do-route.mjs`. The resolve job now asks
`packages/sandbox/src/legacy-auth.mjs`; on `legacy` it sets `recreate`, so the deploy deletes that preview whole
(`cleanup.mjs delete`) and makes it again, exactly as for a gateway still holding Tex's objects. Its data is throwaway
test data. An unanswered question exits 1 and deletes nothing.

# Two shared development slots

This branch, `driver/shared-preview`, runs manual builds only. The existing Browser CI workflow accepts a slot and an open pull request against main from the same repository. A build runs on GitHub's hosted Linux machine with no deployment keys. It exports the PR's web app using the isolated console fixture, bundles the PR's WorkspaceStore and opens three synthetic notes in a local workerd process. This tests real changes to the web UI and workspace storage. Sign-in, bot runners, messages to external services and live billing are outside this test environment.

## Deploy from a bot

In any clone with the bot's normal GitHub App access, choose the appropriate slot and supply the PR number. This works without changing the bot's checkout.

```sh
gh workflow run browser.yml --repo Supa-Media/context --ref driver/shared-preview -f slot=dev-1 -f pr=2629
gh run list --repo Supa-Media/context --workflow browser.yml --branch driver/shared-preview --limit 5
```

Use `dev-2` for the other slot. Each slot runs one request at a time. GitHub can replace an older pending request with a newer one. Check the exact run and revision before using evidence. The publisher rechecks the PR head before promotion. A failed build leaves the previous working build in place.

## Use the result

Open [dev-1](https://github.com/Supa-Media/context/deployments/dev-1) or [dev-2](https://github.com/Supa-Media/context/deployments/dev-2). The deployment points to a downloadable bundle, including a browser screenshot and revision receipt. There is no public service URL. The GitHub runner stops after testing.

To open the corresponding app on a development machine, use a separate, trusted checkout. The following needs Node 22+, pnpm 9.15.4 and gh. Use an isolated test browser profile with no real accounts.

```sh
git fetch origin driver/shared-preview
git worktree add --detach ../context-dev-tools origin/driver/shared-preview
cd ../context-dev-tools
pnpm install --frozen-lockfile --ignore-scripts
node scripts/dev-slots/active.mjs dev-1 info
node scripts/dev-slots/active.mjs dev-1 open
```

The browser uses `http://127.0.0.1:49101/e2e-fixture` for dev-1 or port 49102 for dev-2. If artifact downloads from the CLI are blocked, unpack the bundle from its GitHub link and give `open` the unpacked directory as the final argument. Keep scripts in this checkout. Never execute JavaScript on the server from a downloaded bundle with Node. The PR's Worker runs inside workerd with an offline outbound service.

## Data lifetime

The first run starts with index.md, roadmap.md and qa.md. Each successful build restores that slot's previous synthetic SQLite snapshot and opens it using the new PR's normal workspace schema initialization. The check verifies the previous revision marker, writes the current marker, restarts the backend, reads it back and opens the browser. The two databases are separate. The runner saves the next synthetic snapshot for 90 days, subject to repository retention settings. If it expires, restore a known synthetic snapshot or deliberately initialize a fresh slot.

Local edits stay in the unpacked directory. They do not sync to other testers or the next shared deployment. No real workspace, credentials or personal content belong here.

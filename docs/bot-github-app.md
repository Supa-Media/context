# The bots' GitHub App

Bots that run on Cloudflare (`infra/bot-runner`, SUPA-208) use one GitHub App as their GitHub account. For each run
the gateway mints a short-lived installation token from the App's key and the runner's outbound intercept adds it to
the container's requests to `github.com` and `api.github.com`; the container never holds it
(`apps/mcp/src/botRunner/github.js`, decision:
[gateway-keys](./decisions/texting-assistant/gateway-keys.md#the-gateway-may-hold-the-bots-github-app-key-2026-12-12)).
Without the App set up, runs work as before, with no GitHub access.

## Create it (Seyi, once)

1. Organization settings → Developer settings → GitHub Apps → New GitHub App, or use the manifest below
   (`POST https://github.com/organizations/<org>/settings/apps/new` with a `manifest` form field).
2. Repository permissions: **Contents: Read and write**, **Pull requests: Read and write**, **Checks: Read**,
   **Actions: Read and write**, **Commit statuses: Read and write**, **Workflows: Read and write** (Dev2, 2026-12-16:
   a bot's branch may touch `.github/workflows/`; it still lands only through a pull request), Metadata: Read (GitHub
   adds it). Nothing else: no Administration, no Secrets, no organization permissions.
3. **Webhook: off** (no URL, no events). Where it can be installed: only on this account.
4. Install it on the org, choosing **Only select repositories**: `Supa-Media/context` and `Supa-Media/tex`.
5. Generate a private key and download it. GitHub gives PKCS#1 (`BEGIN RSA PRIVATE KEY`); the gateway reads that as
   it is. To store PKCS#8 instead: `openssl pkcs8 -topk8 -nocrypt -in app.pem -out app-pkcs8.pem`. Delete the file
   once it is stored.

## Where each value goes

Set these as repository secrets of Supa-Media/context directly (like `GH_DATA_*`, never through the 1Password sync;
`scripts/check-secrets-allowlist.mjs` names why). `.github/workflows/deploy-mcp.yml` pushes them to the gateway
Worker on each deploy; all are optional.

| Secret                       | Where to find it                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------- |
| `BOT_GITHUB_APP_ID`          | The App's settings page, "App ID".                                                       |
| `BOT_GITHUB_INSTALLATION_ID` | The number at the end of the installation's settings address (`.../installations/<id>`). |
| `BOT_GITHUB_APP_KEY`         | The private key's whole PEM text.                                                        |
| `BOT_GITHUB_APP_SLUG`        | The App's name in its public address (`github.com/apps/<slug>`).                         |
| `BOT_GITHUB_BOT_USER_ID`     | `gh api users/<slug>%5Bbot%5D --jq .id`, the App's bot user, for commit authorship.      |

The workspace objects' own Worker decides whether a bot's run on a computer starts. `deploy-mcp.yml` gives it the last two and
`BOT_GITHUB_ON`, which only says that the first three are set. It never gets the key.

The first three turn tokens on; the last two make commits show as the App's bot (`<id>+<slug>[bot]@users.noreply.github.com`).

`BOT_GITHUB_WORKSPACES` is not a secret: a variable in `apps/mcp/wrangler.toml` listing the workspaces the App is for,
each as the SHA-256 of its id (`printf %s <workspace id> | shasum -a 256`), split on commas. The id is the `workspaceId`
in the gateway's `bot_runner_gate` log lines. A workspace not listed gets no token, and with none listed nobody does.
Add a workspace here before its bots need GitHub: until then a run whose environment lists repositories stops with
"repository unavailable".

## Then apply the ruleset

Bot-runner paths are code-owned by Seyi (`.github/CODEOWNERS`); turn on "Require review from Code Owners" on main's
ruleset and keep the App off its bypass list
([bot-runner](./decisions/app-and-console/bot-runner.md)).

## Manifest

```json
{
  "name": "Context Bots",
  "url": "https://context.lc",
  "description": "Opens pull requests for bots that run on Context's bot runner.",
  "public": false,
  "hook_attributes": { "url": "https://context.lc", "active": false },
  "default_events": [],
  "default_permissions": {
    "contents": "write",
    "pull_requests": "write",
    "checks": "read",
    "actions": "write",
    "statuses": "write",
    "workflows": "write",
    "metadata": "read"
  }
}
```

# Deploy order: Context and Tex

Context (this repository) and Tex (Supa-Media/tex, private) deploy separately, each on a push to its own `main`.
They meet in three places, and each one fixes part of the order:

1. **Bindings.** The gateway (`context-mcp`) binds Tex's Worker (`context-agent`) and Tex's Durable Object classes in
   it by `script_name`, and binds `context-tex-computer` and `context-tex-eval`. `context-agent` binds the gateway back
   (`TexMcp`, `TexTexts`, its own routes). Cloudflare refuses a binding to a Worker or class that does not exist.
2. **Doors.** Tex reaches Context only through the gateway's doors (`TexMcp`, the `tex_*` actions), whose shapes are
   the tex-contract (`packages/shared/src/texContract`, published as `@supa-media/tex-contract`). Tex pins a published
   version.
3. **Health.** Every Worker in the order answers `GET /health` with `{ ok: true, ... }`. The gateway's names the
   commit it was deployed from (`commit`), the tex-contract version that commit serves (`contract`) and the versions
   it went back from (`takenBack`, empty unless the last contract change was a revert); Tex's names
   its commit and the contract version it was built against. `scripts/wait-health.mjs` waits on them.

## The rule

**A door ships in Context before Tex calls it, and is removed from Context only after Tex stops calling it.**

- Adding a door or a field: change the contract here, merge, let production deploy, publish. The pull request carries no
  version ([how it is worked out](./decisions/texting-assistant/tex-service.md#the-contracts-version-is-counted-never-carried-2026-12-24)). Then bump the pin in Tex. Tex's deploy waits until the live gateway's `/health` serves a contract at
  least as new as its pin, so a Tex that merges early waits instead of calling a door that is not there.
- Removing a door: Tex stops calling it and deploys first. Then Context removes it.
- A revert here that takes away what live Tex was built against is refused: the gateway's deploy reads Tex's `/health`
  and fails when Tex names a newer contract than the commit going out, or one that commit has gone back from. The second
  half is needed because a revert is a new commit and so counts up to a newer version (`scripts/tex-contract.mjs
  --taken-back`). The refusal lifts once live Tex is on another version, or with the next contract change.
- **That check sees only a contract put back exactly to an earlier version.** A door removed by hand, a revert of the
  older of two changes, and a revert of part of a change all pass it. For those, a person checks what live Tex uses
  before merging. They used to conflict on the saved version; now they revert cleanly.
- Tex's deploy refuses the other way round: a Tex pinned to a version in the live gateway's `takenBack` does not go
  out, though the gateway's own number is newer. Move Tex's pin after a revert here. A preview's gateway doesn't name
  `takenBack`, so there this is not checked.
- Neither side's outage holds the other's deploy. The check on the other repository's Worker is soft when that Worker
  is down; only a Worker that answers with an out-of-range contract fails it.

## Staging and production, Context

```
Convex ─▶ wait: Tex's object classes are in context-agent (scripts/wait-durable-object-home.mjs)
       ─▶ check: live Tex's /health contract ≤ this commit's contract (soft when Tex is down)
       ─▶ deploy the gateway (with TEX_CODE_VERSION and TEX_CONTRACT_VERSION)
       ─▶ wait: the gateway's /health serves this commit
       ─▶ router with the web app, OTA ─▶ verify
```

Production runs this in `deploy-production.yml` → `deploy-mcp.yml`; staging in `deploy-staging.yml`'s Workers job.

## Staging and production, Tex

```
wait: the gateway's /health is ok, serves a contract ≥ Tex's pin and did not take that pin back
  ─▶ context-tex-eval, context-tex-computer, context-tex-runner (side by side), each then waits on its own /health
  ─▶ context-agent ─▶ wait: its /health serves this commit, then its existing settings checks
  ─▶ context-photon-bridge (it binds context-agent; production only when asked)
```

## Previews

The same order, inside one run of `deploy-preview.yml` here. The steps about Tex run only when the pull request
has a `Tex ref:` line; without one the gateway stays without its bindings to Tex and the router deploys next:

```
Convex ─▶ emulators ─▶ gateway (without its bindings to Tex on a first deploy, packages/sandbox/src/bootstrap.mjs)
       ─▶ gateway secrets ─▶ wait: the gateway's /health (this commit when it just deployed)
       ─▶ Tex's deploy-agent-preview.yml from tex's main, watched to the end
          (it waits on the same gateway /health for its contract before it deploys)
       ─▶ wait: the texting assistant's /health
       ─▶ gateway again with its bindings to Tex ─▶ wait: the gateway's /health serves this commit
       ─▶ router with the web app ─▶ checks
```

## What the waits never read

`/health` is public and unauthenticated. It names booleans, a commit and a version, never a value of a setting or
anything from a workspace. The wait prints a label, never the URL, because a preview's URL names the account's
workers.dev subdomain.

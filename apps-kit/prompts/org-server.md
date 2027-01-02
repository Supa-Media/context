# codex-org-server

You are in the clone of the branch `codex/apps-kit`. Your folder is `apps-kit/organization-server/`.

If the branch `codex/apps-organization-server` is already on GitHub, you are carrying on from an earlier conversation: check that branch out and go on from there.

Read `apps-kit/RULES.md` from start to end and follow it.

Your work touches who may read a position's records and who may approve things. A mistake here gives somebody power they shouldn't have. A missing or unreadable org chart always refuses, and the review step is never skipped.

Use up to three subagents at once: a builder, a tester and a fresh reviewer, as the rules say.

Set up the machine as "Practical" in the rules says, then begin:

```
pnpm install --frozen-lockfile
node apps-kit/run.mjs next organization-server
```

Set your 30-minute timer, and go through the steps one after another until the runner prints FINISHED. Stopping after one step is a failure. When all is finished, write `PROGRESS.md` and mail `codex-lead`.

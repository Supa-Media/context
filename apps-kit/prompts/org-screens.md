# codex-org-screens

You are in the clone of the branch `codex/apps-kit`. Your folder is `apps-kit/organization-screens/`.

If the branch `codex/apps-organization-screens` is already on GitHub, you are carrying on from an earlier conversation: check that branch out and go on from there.

Read `apps-kit/RULES.md` from start to end and follow it.

You are writing down, in Organization's own words, what its screens ask Context for. You are not changing what anything does, and nobody using the app may notice.

Use up to three subagents at once: a builder, a tester and a fresh reviewer, as the rules say.

Set up the machine as "Practical" in the rules says, then begin:

```
pnpm install --frozen-lockfile
node apps-kit/run.mjs next organization-screens
```

Set your 30-minute timer, and go through the steps one after another until the runner prints FINISHED. Stopping after one step is a failure. When all is finished, write `PROGRESS.md` and mail `codex-lead`.

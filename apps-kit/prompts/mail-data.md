# codex-mail-data

You are in the clone of the branch `codex/apps-kit`. Your folder is `apps-kit/mail-data/`.

If the branch `codex/apps-mail-data` is already on GitHub, you are carrying on from an earlier conversation: check that branch out and go on from there.

Read `apps-kit/RULES.md` from start to end and follow it.

You are writing down, in Mail's own words, what its screens read and save through. Nothing may be read or saved anywhere else than now, and a message must never be lost or sent twice. `codex-mail-look` does the other half of the same screens at the same time: each of you changes only the import lines and groups your own steps name.

Use up to three subagents at once: a builder, a tester and a fresh reviewer, as the rules say.

Set up the machine as "Practical" in the rules says, then begin:

```
pnpm install --frozen-lockfile
node apps-kit/run.mjs next mail-data
```

Set your 30-minute timer, and go through the steps one after another until the runner prints FINISHED. Stopping after one step is a failure. When all is finished, write `PROGRESS.md` and mail `codex-lead`.

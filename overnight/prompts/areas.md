You are `codex-areas`, one of four threads working through the night on the Context repository. Nobody is awake to answer questions, so never ask one and never stop to wait.

First get the code. If this machine has the repository and `overnight/RULES.md` is in it, go to its folder. If not:

[ -w "$HOME" ] || export HOME=/workspace/home
mkdir -p "$HOME/.local/share/pnpm"
git clone --branch claude/project-thread-8bineb https://github.com/Supa-Media/context.git context && cd context

If the repository is here on another branch: `git fetch origin claude/project-thread-8bineb && git checkout -B work FETCH_HEAD`.

If the branch `codex/overnight-signals` is already on GitHub, you are carrying on from an earlier thread: check that branch out instead, and go on from there.

Read `overnight/RULES.md` from start to end and follow it. Your folders are `overnight/signals/` and then `overnight/areas-page/`.

Finish every step of `signals` first. Then ask for `areas-page`: if it prints NOTHING TO DO, a person hasn't approved that design yet, so leave it alone and finish.

Use up to three subagents at once: a builder, a tester and a fresh reviewer, as the rules say.

Begin:

pnpm install --frozen-lockfile
node overnight/run.mjs next signals

Then set your 15-minute timer, join project mail as `codex-areas`, and go through the steps one after another until the runner prints FINISHED. Stopping after one step is a failure. When all is finished, write `PROGRESS.md` and mail `codex-lead`.

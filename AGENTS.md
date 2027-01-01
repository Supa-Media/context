# Agent instructions

## Overnight run: read this first

This branch is for one overnight run. If your first message names `overnight/`,
read [`overnight/RULES.md`](./overnight/RULES.md) before anything else. On this
branch it wins over `CLAUDE.md` and over the rest of this file: open no pull
request, merge nothing, ask nothing. `CLAUDE.md` still holds for how code here
is written. This section and the `overnight/` folder never go to `main`.

## Otherwise

Read [`CLAUDE.md`](./CLAUDE.md) before changing anything. It holds the
non-negotiables and the pull request flow. Where this file and `CLAUDE.md`
differ, `CLAUDE.md` wins.

After a pull request is open, do not merge or rebase main into the branch
unless GitHub reports a merge conflict (`mergeable_state` `dirty`). The
numbered steps are **Pull request flow** in `CLAUDE.md`.

Before any visible change, read the UI/UX guide in
[`docs/design/ui-guide/`](./docs/design/ui-guide/README.md) and name the
sections you followed in the pull request (`UI guide:`).

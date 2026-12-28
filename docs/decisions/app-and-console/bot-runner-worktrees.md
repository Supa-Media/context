# Bot runner: per-helper worktrees (SUPA-501)

Each code helper (a `step: code`, `lifecycle:code` or free-form `task` assignment) starts in its own `git worktree`
under `$HELPER_WORKTREE` (`~/work/.helper-worktrees/wt-<group>`, one folder per repository). The runner creates it
and sweeps it when the helper ends, is stopped, times out, or the run ends (`infra/bot-runner/src/worktrees.mjs`).
A code helper waits for `PREPARE` to write `/tmp/botrun/repos-ready` before it starts, so a fresh clone is complete
before its worktree is made; if `REPOS` is configured and no repository is on disk yet, that helper fails with reason
`worktree` rather than falling back to the shared checkout. Leftover roots are swept at run start and end, even while
the switch is off; a root that cannot be removed is renamed to `wt-x-<group>-<time>` so the group path stays usable
and the next sweep retries it. Git worktree commands on one repository are serialized in the pool process. Roots and
files are group-writable (`2775` and `g+rwX`); only git's `objects`, `refs`, `logs` subdirs and the helper's own admin
dir are made group-writable, never hooks or config (`git` hooks could run as `bot`), and `agy` trusts only its worktree
via `safe.directory`. `HELPER_WORKTREE` reaches Antigravity through the sudoers `env_keep` and `agy-headless.mjs`
allow-list. Claude Code session files move to the new cwd's project dir before a resumed helper starts, so thread
resume and thread-more keep their conversation. Runner-created worktrees are promised only in unified-inbox runs,
which run `helperPool.mjs`; non-unified runs keep the old self-made-worktree prompt. The checkout's size is capped when
created (`HELPER_WORKTREE_MAX_MIB`, from the runner Worker, default 2048 MiB); a setup over cap fails only that helper
with reason `worktree` and records its detail (`worktree-setup`, `worktree-unmeasured`, `worktree-disk-limit`,
`worktree-group`, `worktree-stale`).

Off switch: the runner Worker's `HELPER_WORKTREES` variable (`infra/bot-runner/wrangler.jsonc`), on unless `off` or
`0`; off restores shared `~/work` checkouts and the pre-SUPA-501 prompts (helpers make their own worktree with
`git worktree add`). Reversing it: `infra/bot-runner/test/worktrees.test.mjs` (rollback and prompt wording cases) fail.

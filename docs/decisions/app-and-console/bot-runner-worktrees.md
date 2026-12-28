# Bot runner: per-helper worktrees (SUPA-501)

Each code helper (a `step: code`, `lifecycle:code` or free-form `task` assignment) starts in its own `git worktree`
under `$HELPER_WORKTREE` (`~/work/.helper-worktrees/wt-<group>`, one folder per repository). The runner creates it
and sweeps it when the helper ends, is stopped, times out, or the run ends (`infra/bot-runner/src/worktrees.mjs`).
A code helper waits for `PREPARE` to write `/tmp/botrun/repos-ready` before it starts, so a fresh clone is complete
before its worktree is made; if `REPOS` is configured and no repository is on disk yet, that helper fails with reason
`worktree` rather than falling back to the shared checkout. Leftover roots are swept at run start and end, even while
the switch is off. Roots and files are group-writable (`2775` and `g+rwX`) and `HELPER_WORKTREE` reaches Antigravity
through the sudoers `env_keep` and `agy-headless.mjs` allow-list. The checkout's size is capped when created
(`HELPER_WORKTREE_MAX_MIB`, from the runner Worker, default 2048 MiB); a setup over cap fails only that helper with
reason `worktree` and records its detail (`worktree-setup`, `worktree-unmeasured`, `worktree-disk-limit`,
`worktree-group`).

Off switch: the runner Worker's `HELPER_WORKTREES` variable (`infra/bot-runner/wrangler.jsonc`), on unless `off` or
`0`; off restores shared `~/work` checkouts and the pre-SUPA-501 prompts (helpers make their own worktree with
`git worktree add`). Reversing it: `infra/bot-runner/test/worktrees.test.mjs` (rollback case) and `runner.test.mjs`
(prompt wording) fail.

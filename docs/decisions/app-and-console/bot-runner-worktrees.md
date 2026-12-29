# Bot runner: per-helper worktrees (SUPA-501)

Each code helper (a `step: code`, `lifecycle:code` or free-form `task` assignment) starts in its own `git worktree`
under `$HELPER_WORKTREE` (`~/work/.helper-worktrees/wt-<group>`, one folder per repository). The runner creates it
and attempts cleanup when the helper ends, is stopped, times out or the run ends (`infra/bot-runner/src/worktrees.mjs`).
A code helper waits for `PREPARE` to write `/tmp/botrun/repos-ready` before it starts, so a fresh clone is complete
before its worktree is made; a worktree is created on a local helper branch so a commit made there stays reachable
after removal; if `REPOS` is configured and no repository is on disk yet, that helper fails with reason
`worktree` rather than falling back to the shared checkout. A stop during preparation or checkout prevents the next helper launch.
The runner creates the group directory exclusively. A previous run may have used a different repository list.
If the directory already exists, setup reports `worktree-stale` and leaves it for inspection. Only the creating
invocation cleans up. It checks directory identity, branch and registration before removing each checkout
and removes the group directory only when empty. On the runner’s Git files backend, cleanup acquires the
checkout’s HEAD lock and checks the registration and branch again before removal. A busy or unsupported
checkout stays in place. Cleanup still attempts the other checkouts independently. Git discards uncommitted changes in a normal owned checkout.
Commit finished work on the assigned branch before exit. Locked, detached, changed-branch or uncertain checkouts
and unexpected group files block cleanup with `worktree-cleanup`. Inspect the reported group and preserve any
pending work before manually releasing it. There is no cross-run cleanup or quarantine in this release. Tex does
not retry the assignment on that error because work may already be complete. The runner deletes a helper
branch only if its tip still matches the starting commit. Existing notes may keep `GIT_CONFIG_NOSYSTEM`
to skip system defaults. The runner strips all Git variables from its worktree commands. Git worktree commands on one repository are serialized in the pool process. Roots and files are
group-writable (`2775` and `g+rwX`); only git's `objects`, `refs`, `logs` subdirs and the helper's own admin dir are
made group-writable, never hooks or config (`git` hooks could run as `bot`), and `agy` trusts only its worktree via
`safe.directory`. The group-writable walk runs cwd-locked: it verifies each directory's dev/ino/uid against its lstat
record before chmod and recursion, opens files `O_NOFOLLOW` and fchmods only identity-verified fds, and fails on any
mismatch or error. `HELPER_WORKTREE` reaches Antigravity through the sudoers `env_keep` and `agy-headless.mjs`
allow-list. Claude Code session files move to the new cwd's project dir before a resumed helper starts, so thread
resume and thread-more keep their conversation. The prompt is per helper: a code helper is told to work in
`$HELPER_WORKTREE`; a helper without one keeps the pre-SUPA-501 wording and makes its own git worktree if it needs a
code change. Runner-created worktrees are promised in runner-helper runs that use `helperPool.mjs` (the bot runner and
Tex helper boxes); non-unified classic runs keep the old prompt. The checkout's size is capped when created (`HELPER_WORKTREE_MAX_MIB`, from the
runner Worker, default 2048 MiB); a setup over cap fails only that helper with reason `worktree` and records its
detail (`worktree-setup`, `worktree-unmeasured`, `worktree-disk-limit`, `worktree-group`, `worktree-stale`,
`worktree-cleanup`).

Off switch: the runner Worker's `HELPER_WORKTREES` variable (`infra/bot-runner/wrangler.jsonc`), on unless `off` or
`0`; off restores shared `~/work` checkouts and the pre-SUPA-501 prompts (helpers make their own worktree with
`git worktree add`). Reversing it: `infra/bot-runner/test/worktrees.test.mjs` (rollback and prompt wording cases) fail.

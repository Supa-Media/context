/**
 * Worktree policy shared by the runner Worker (`scripts.js`, bundled without Node built-ins) and the box's
 * worktree module (`worktrees.mjs`). Pure functions only.
 */
"use strict";

const DEFAULT_MAX_MIB = 2048;
const MAX_WORKTREE_MIB = 32768;
// Fixed cleanup refusal sub-reasons (`worktrees.mjs` cleanup.failure.check), allow-listed in botRunErrors.cjs.
const CLEANUP_CHECKS = Object.freeze([
  "identity", "worktree-list", "unregistered", "detached", "branch-changed", "locked", "chmod", "ref-format",
  "admin-mismatch", "head-lock", "head-lock-io", "remove-failed", "cleanup-error",
  "root-identity", "root-not-empty", "root-rmdir",
]);
const worktreesOff = (value) => value === "0" || value === "off";

/** A positive whole MiB value within MAX_WORKTREE_MIB, or null when absent/invalid. */
function parseMaxMiB(value) {
  const raw = String(value ?? "").trim();
  if (!/^[1-9][0-9]{0,5}$/.test(raw)) return null;
  return Math.min(Number(raw), MAX_WORKTREE_MIB);
}

function worktreeMaxMiB(env = {}) {
  return parseMaxMiB(env.HELPER_WORKTREE_MAX_MIB) ?? DEFAULT_MAX_MIB;
}

function worktreesEnabled(env = {}) {
  const base = env.HELPER_WORKTREE_BASE;
  if (typeof base !== "string" || base.trim() === "") return false;
  return !worktreesOff(env.HELPER_WORKTREES);
}

const BRANCH_RULE = [
  'Commit on your assigned helper branch. Never switch, rename or detach it.',
  'For an authorized new PR, set branch to the approved remote branch name and run `git push origin "HEAD:refs/heads/$branch"`, then `gh pr create --draft --head "$branch"` with the required PR options.',
  'For QA of another locally available revision, set rev to the requested revision. From the repository run',
  '`sha=$(git rev-parse --verify --end-of-options "$rev^{commit}") && qa=$(mktemp -d /tmp/helper-qa.XXXXXXXX) && git clone --no-local . "$qa" && git -C "$qa" fetch --update-shallow --no-tags origin "$sha" && git -C "$qa" checkout --detach "$sha"`.',
  'Stop on error. Verify HEAD equals the requested SHA in the temporary clone before QA there. Remove only that clone when done.',
].join(" ");
const WORKTREES_RUNNER = "Each code helper starts in its own git worktree at $HELPER_WORKTREE (one folder per repository). Work only there, never in ~/work/<repo>. Do not create or remove worktrees or put clones inside $HELPER_WORKTREE. Use /tmp for scratch files. " + BRANCH_RULE;
const WORKTREES_SELF = "Each code step works in its own git worktree (`git worktree add`), never in a checkout another helper may use.";
const USE_RUNNER_WORKTREE = "Use the runner's worktree at $HELPER_WORKTREE for code changes, never the shared copies in ~/work/<repo>. Do not add worktrees or clones there. Use /tmp for scratch files. " + BRANCH_RULE;
const MAKE_OWN_WORKTREE = "Make your own git worktree for code changes, never shared with another helper.";

/** Same agents JSON with the pre-SUPA-501 wording, for a helper the runner did not give a worktree. */
function ownWorktreeAgents(agents) {
  try {
    const parsed = JSON.parse(agents);
    if (typeof parsed?.helper?.prompt !== "string") return agents;
    const prompt = parsed.helper.prompt.split(WORKTREES_RUNNER).join(WORKTREES_SELF).split(USE_RUNNER_WORKTREE).join(MAKE_OWN_WORKTREE);
    return prompt === parsed.helper.prompt ? agents : JSON.stringify({ ...parsed, helper: { ...parsed.helper, prompt } });
  } catch { return agents; }
}

// Shared boundary: the supervisor speaks only this vocabulary. Never forward a path,
// a command, an exception or even an arbitrary string from the sandbox.
const supervisorReasons = new Set([
  ...CLEANUP_CHECKS, "worktree-stale", "worktree-setup", "worktree-cleanup", "worktree-group",
  "worktree-unmeasured", "worktree-disk-limit", "expired", "helper-failed", "snapshot-error",
  "tool-failed", "lease-missing", "lease-revoked", "lease-expired", "lease-invalid", "lease-read",
  "prepare-failed", "prepare-missing", "stats-write", "registration-missing", "registration-lost",
  "duplicate-root", "registration-probe", "root-remains", "registration-remains", "cleanup-probe",
  "admitted-no-output", "admission-socket", "admission-pid", "admission-cwd", "admission-probe", "helper-json",
  "helper-event", "helper-error", "helper-result", "tool-id", "tool-unmatched", "spawn-failed",
  "helper-killed", "helper-exit", "helper-empty", "helper-unfinished", "supervisor-blocked",
]);
const supervisorReason = reason => supervisorReasons.has(reason) ? reason : "supervisor-blocked";
function blockTrial(stats, reason) {
  if (!stats.trial || stats.trial.blocked) return;
  stats.trial.blocked = true;
  stats.trialReason = supervisorReason(reason);
  console.log(JSON.stringify({event:"checkout_trial_blocked", reason:stats.trialReason}));
}

module.exports = { supervisorCodes: Object.freeze([...supervisorReasons]), blockTrial, supervisorReason, BRANCH_RULE, DEFAULT_MAX_MIB, MAX_WORKTREE_MIB, CLEANUP_CHECKS, worktreesOff, parseMaxMiB, worktreeMaxMiB, worktreesEnabled, WORKTREES_RUNNER, WORKTREES_SELF, USE_RUNNER_WORKTREE, MAKE_OWN_WORKTREE, ownWorktreeAgents };

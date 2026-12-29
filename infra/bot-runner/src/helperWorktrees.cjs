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

const WORKTREES_RUNNER = "Each code helper starts in its own git worktree at $HELPER_WORKTREE (one folder per repository); work only there, never in ~/work/<repo>, and do not create or remove worktrees yourself. Stay on your helper branch in each repository: do not checkout, switch or detach another branch or commit there, do not add extra worktrees or clones inside $HELPER_WORKTREE, and do not write scratch files in its group root; use /tmp for scratch files and for a separate checkout of another branch or commit (such as alternate-head QA), and remove that checkout when done.";
const WORKTREES_SELF = "Each code step works in its own git worktree (`git worktree add`), never in a checkout another helper may use.";
const USE_RUNNER_WORKTREE = "Use the runner's worktree at $HELPER_WORKTREE for code changes, never the shared copies in ~/work/<repo>. Stay on the helper branch in each repository and keep $HELPER_WORKTREE clean: no branch or HEAD changes, no extra worktrees or clones, and no scratch files in its group root; use /tmp for scratch files and for any alternate-head QA checkout, and remove that checkout when done.";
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

module.exports = { DEFAULT_MAX_MIB, MAX_WORKTREE_MIB, CLEANUP_CHECKS, worktreesOff, parseMaxMiB, worktreeMaxMiB, worktreesEnabled, WORKTREES_RUNNER, WORKTREES_SELF, USE_RUNNER_WORKTREE, MAKE_OWN_WORKTREE, ownWorktreeAgents };

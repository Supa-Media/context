/**
 * Worktree policy shared by the runner Worker (`scripts.js`, bundled without Node built-ins) and the box's
 * worktree module (`worktrees.mjs`). Pure functions only.
 */
"use strict";

const DEFAULT_MAX_MIB = 2048;
const MAX_WORKTREE_MIB = 32768;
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

const WORKTREES_RUNNER = "Each code helper starts in its own git worktree at $HELPER_WORKTREE (one folder per repository); work only there, never in ~/work/<repo>, and do not create or remove worktrees yourself.";
const WORKTREES_SELF = "Each code step works in its own git worktree (`git worktree add`), never in a checkout another helper may use.";
const USE_RUNNER_WORKTREE = "Use the runner's worktree at $HELPER_WORKTREE for code changes, never the shared copies in ~/work/<repo>.";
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

module.exports = { DEFAULT_MAX_MIB, MAX_WORKTREE_MIB, worktreesOff, parseMaxMiB, worktreeMaxMiB, worktreesEnabled, WORKTREES_RUNNER, WORKTREES_SELF, USE_RUNNER_WORKTREE, MAKE_OWN_WORKTREE, ownWorktreeAgents };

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

module.exports = { DEFAULT_MAX_MIB, MAX_WORKTREE_MIB, worktreesOff, parseMaxMiB, worktreeMaxMiB, worktreesEnabled };

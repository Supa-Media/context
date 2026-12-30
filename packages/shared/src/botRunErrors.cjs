"use strict";

const { MAX_HELPER_LIMIT } = require("./botRunner.cjs");

const failures = new Map([
  ["encrypted", "Codex reported an encrypted content verification problem."],
  ["budget", "Codex reported a plan or budget limit."],
  ["threads", "Codex reported a thread or agent limit."],
  ["length", "Codex reported an input or size constraint."],
  ["incomplete", "Codex returned an incomplete response."],
  ["tool", "Codex reported a tool call or tool result problem."],
  ["permission", "Codex reported a permission problem."],
  ["invalid", "Codex reported a request validation problem."],
  ["aborted", "The Codex turn was interrupted."],
  ["internal", "Codex reported an internal failure."],
  ["local", "Codex reported a runtime or file error."],
  ["retry", "Codex could not complete a retry."],
  ["unspecified", "Codex ended the turn without a specific reason."],
  ["empty", "Codex returned no failure details."],
  ["context", "The Codex input exceeded the model context window."],
  ["quota", "Codex reported a usage limit. Check the ChatGPT plan."],
  ["rate", "Codex reported a rate limit."],
  ["auth", "Codex reported an authentication error. Check the ChatGPT connection."],
  ["mcp", "Codex could not start its MCP connection."],
  ["size", "The Codex request was too large."],
  ["compact", "Codex could not compact the conversation."],
  ["timeout", "The Codex request timed out."],
  ["stream", "The Codex connection was interrupted before the turn finished."],
  ["input", "Codex rejected the request input."],
  ["server", "Codex reported a server error."],
  ["policy", "Codex reported a policy restriction."],
  ["cut", "The last Codex turn ran out of time."],
]);

function codexFailureWords(code) {
  const match = typeof code === "string" && /^(compact|request)-([45]\d\d)$/.exec(code);
  if (match) return "The Codex " + (match[1] === "compact" ? "compaction " : "") + "request failed (HTTP " + match[2] + ").";
  return failures.get(code) ?? "The Codex turn failed. Check the latest session for unfinished work.";
}

const inboxReasons = new Map([
  ["locked", "Another inbox operation held the work lock."],
  ["timeout", "The inbox check timed out."],
  ["changed", "The inbox changed while reading its pages."],
  ["unavailable", "Context could not return the work list."],
  ["invalid", "Context returned an incomplete or invalid work list."],
  ["network", "The inbox connection failed."],
]);

// Both sides of the Worker binding accept only known codes, never a log line.
function helperCounts(value) {
  if (!value || typeof value !== "object") return;
  const {limit, started, running, peak, failed} = value;
  if (![limit, started, running, peak, failed].every(n => Number.isSafeInteger(n) && n >= 0) ||
      limit < 1 || limit > MAX_HELPER_LIMIT || running > peak || peak > limit || peak > started || failed + running > started) return;
  // How many helpers each model started (`helperPool.mjs`): at most a few safe model ids, each count within started.
  const models = {};
  if (value.models && typeof value.models === "object") {
    for (const [model, count] of Object.entries(value.models).slice(0, 8)) {
      if (/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/.test(model) && Number.isSafeInteger(count) && count > 0 && count <= started) models[model] = count;
    }
  }
  const failures = helperFailures(value.failures, started);
  const details = Array.isArray(value.details) ? value.details.slice(0, started).map(item => {
    if (!item || typeof item !== "object") return null;
    const detail = {};
    if (Number.isSafeInteger(item.group) && item.group >= 0) detail.group = item.group;
    if (typeof item.model === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/.test(item.model)) detail.model = item.model;
    if (Array.isArray(item.claims)) detail.claims = item.claims.filter(v => typeof v === "string").slice(0, 32);
    if (Number.isSafeInteger(item.minutes) && item.minutes >= 0) detail.minutes = item.minutes;
    if (Number.isSafeInteger(item.toolCalls) && item.toolCalls >= 0) detail.toolCalls = item.toolCalls;
    if (["running", "done", "failed"].includes(item.status)) detail.status = item.status;
    if (["checkout", "group"].includes(item.worktreeCwd)) detail.worktreeCwd = item.worktreeCwd;
    if (["complete", "failed"].includes(item.worktreeCleanup)) detail.worktreeCleanup = item.worktreeCleanup;
    return detail;
  }).filter(Boolean) : [];
  const allFailed = started > 0 && failed === started;
  return {limit, started, running, peak, failed, ...(Object.keys(models).length ? {models} : {}),
    ...(Number.isSafeInteger(value.lingered) && value.lingered > 0 && value.lingered <= started ? {lingered: value.lingered} : {}),
    ...(allFailed ? {allFailed: true} : {}), ...(failures.length ? {failures} : {}), ...(details.length ? {details} : {}), ...(Array.isArray(value.toolFailures) ? {toolFailures: value.toolFailures.slice(0, 32).filter(x => x && typeof x === "object").map(x => ({name: x.name, path: x.path, errorMessage: x.errorMessage}))} : {})};
}

const failureReasons = new Set(["spawn", "killed-deadline", "killed-shutdown", "killed-idle", "killed-memory", "killed-stopped", "killed-done-grace", "signal", "exit", "no-result", "max-turns", "error", "empty-report", "supervisor", "worktree"]);
// Fixed worktree cleanup refusal sub-reasons (`worktrees.mjs` cleanup.failure.check, mirrored from helperWorktrees.cjs).
const CLEANUP_CHECKS = Object.freeze([
  "identity", "worktree-list", "unregistered", "detached", "branch-changed", "locked", "chmod", "ref-format",
  "admin-mismatch", "head-lock", "head-lock-io", "remove-failed", "cleanup-error",
  "root-identity", "root-not-empty", "root-rmdir",
]);
const cleanupChecks = new Set(CLEANUP_CHECKS);
const failureWords = {
  "spawn": "could not start",
  "killed-deadline": "stopped at the run's deadline",
  "killed-shutdown": "stopped when the run shut down",
  "killed-idle": "stopped after producing no output for the idle timeout",
  "killed-memory": "stopped at its memory limit",
  "killed-stopped": "stopped by its coordinator",
  "killed-done-grace": "stopped after its answer, without finishing",
  "signal": "killed by a signal",
  "exit": "exited with an error code",
  "no-result": "ended without a result",
  "max-turns": "reached its turn limit",
  "error": "ended with an error",
  "empty-report": "finished without a report",
  "supervisor": "the supervisor lost track of it",
  "worktree": "could not set up or clean up its worktree",
};

/**
 * Why each failed helper failed (helperPool.mjs): fixed words, counts and flags, plus a short stderr tail that the
 * pool scrubbed and the note scrubs again. At most 8, each field checked; anything else is dropped.
 */
function helperFailures(value, started) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value.slice(0, 8)) {
    if (!item || typeof item !== "object" || !failureReasons.has(item.reason)) continue;
    const failure = {reason: item.reason};
    if (Number.isSafeInteger(item.group) && item.group >= 0 && item.group < 10000) failure.group = item.group;
    if (typeof item.model === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/.test(item.model)) failure.model = item.model;
    if (Number.isInteger(item.exit) && item.exit >= 0 && item.exit <= 255) failure.exit = item.exit;
    if (typeof item.signal === "string" && /^SIG[A-Z0-9]{1,12}$/.test(item.signal)) failure.signal = item.signal;
    if (item.killed === "deadline" || item.killed === "shutdown" || item.killed === "idle" || item.killed === "memory" || item.killed === "stopped" || item.killed === "done-grace") failure.killed = item.killed;
    if (typeof item.reported === "boolean") failure.reported = item.reported;
    if (Number.isSafeInteger(item.reportChars) && item.reportChars >= 0) failure.reportChars = Math.min(item.reportChars, 8000);
    if (typeof item.subtype === "string" && /^[a-z0-9_]{1,40}$/.test(item.subtype)) failure.subtype = item.subtype;
    if (Number.isSafeInteger(item.waiting) && item.waiting > 0 && item.waiting <= 100) failure.waiting = item.waiting;
    if (typeof item.stderr === "string" && item.stderr.trim()) failure.stderr = item.stderr.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(-500);
    if (item.reason === "worktree" && typeof item.detail === "string" && /^worktree-[a-z-]{1,30}$/.test(item.detail)) failure.detail = item.detail;
    if (item.reason === "worktree" && item.detail === "worktree-cleanup" && item.cleanup && typeof item.cleanup === "object") {
      const { repoIndex, check } = item.cleanup;
      if (cleanupChecks.has(check)) failure.cleanup = { check,
        ...(Number.isSafeInteger(repoIndex) && repoIndex >= 0 ? { repoIndex } : {}) };
    }
    out.push(failure);
  }
  return started > 0 ? out.slice(0, started) : [];
}

/** One line a person can read for a failed helper: how it ended, never what it said. */
function helperFailureLine(failure) {
  const parts = [failureWords[failure.reason] ?? "failed"];
  if (failure.reason === "worktree" && failure.detail === "worktree-blocked") parts[0] = "checkout was blocked before launch";
  if (failure.detail) {
    const sub = failure.cleanup?.check ? `: ${failure.cleanup.check}` : "";
    parts[0] += ` (${failure.detail}${sub})`;
  }
  if (failure.exit !== undefined) parts.push("exit " + failure.exit);
  if (failure.signal) parts.push(failure.signal);
  if (failure.subtype) parts.push(failure.subtype);
  parts.push(failure.reported ? "result seen" : "no result line");
  if (failure.reportChars !== undefined) parts.push(failure.reportChars + " report chars");
  const head = "Helper" + (failure.group !== undefined ? " " + failure.group : "") + (failure.model ? " (" + failure.model + ")" : "");
  return head + ": " + parts.join(", ") + "." + (failure.stderr ? " stderr: " + failure.stderr : "");
}

const PROGRAM = /^[A-Za-z0-9@][A-Za-z0-9@._+/-]{0,59}$/;

/** The killed processes the pool could name: programs and a helper's number, never an argument. */
function victimsOf(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((v) => v && typeof v === "object" && typeof v.name === "string" && /^[A-Za-z0-9_.:-]{1,16}$/.test(v.name)).slice(-8).map((v) => {
    const out = { name: v.name };
    if (typeof v.inHelper === "boolean") out.inHelper = v.inHelper;
    for (const key of ["program", "parent"]) if (typeof v[key] === "string" && PROGRAM.test(v[key])) out[key] = v[key];
    if (Number.isSafeInteger(v.helper) && v.helper > 0) out.helper = v.helper;
    return out;
  });
}

/**
 * Each killed process as a person reads it: "node (likely expo/cli, started by pnpm, in helper 3)". The program is a
 * match by name and size, never proof, so it says likely, and "no match" when there is none.
 */
function killedWords(names, victims) {
  const left = [...victims];
  // Both lists run oldest first and the pool may have missed the oldest, so they are paired from the newest.
  return [...names].reverse().map((name) => {
    const at = left.map((v) => v.name).lastIndexOf(name);
    const v = at < 0 ? {} : left.splice(at, 1)[0];
    const facts = [v.program ? "likely " + v.program : v.helper || v.parent ? "program not known" : "no match", v.parent && "started by " + v.parent,
      v.helper ? "in helper " + v.helper : v.inHelper === true ? "in a helper" : v.inHelper === false ? "not in a helper" : null].filter(Boolean);
    return name + " (" + facts.join(", ") + ")";
  }).reverse();
}

/** The box's memory for one run, in bytes (SUPA-241): cgroup peak and limit, out-of-memory kills, largest helper. */
function memoryOf(value) {
  if (!value || typeof value !== "object") return null;
  const out = {};
  for (const key of ["peak", "max", "helperPeak"]) {
    if (Number.isSafeInteger(value[key]) && value[key] > 0) out[key] = value[key];
  }
  if (Number.isSafeInteger(value.oomKills) && value.oomKills >= 0) out.oomKills = value.oomKills;
  if (Array.isArray(value.oomKilled)) {
    const names = value.oomKilled.filter((n) => typeof n === "string" && /^[A-Za-z0-9_.:-]{1,16}$/.test(n)).slice(-8);
    if (names.length) out.oomKilled = names;
  }
  const victims = victimsOf(value.oomVictims);
  if (victims.length) out.oomVictims = victims;
  return Object.keys(out).length ? out : null;
}

/** One line a person can read for a run's memory: numbers and program names only, in GiB. */
function memoryLine(memory) {
  const m = memoryOf(memory);
  if (!m) return null;
  const gib = (n) => (n / 1073741824).toFixed(2) + " GiB";
  const parts = [];
  if (m.peak) parts.push("The box peaked at " + gib(m.peak) + (m.max ? " of " + gib(m.max) : "") + " (cache included).");
  else if (m.max) parts.push("The box has " + gib(m.max) + ".");
  if (m.helperPeak) parts.push("The largest helper, with its tools, used " + gib(m.helperPeak) + ".");
  if (m.oomKills !== undefined) parts.push(m.oomKills === 0 ? "No out-of-memory kills." : m.oomKills + " out-of-memory kill" + (m.oomKills === 1 ? "" : "s") + "." + (m.oomKilled ? " Killed: " + killedWords(m.oomKilled, m.oomVictims ?? []).join(", ") + "." : " The kernel log did not name the killed process."));
  return "Memory: " + parts.join(" ");
}

function runDiagnostics(value = {}) {
  const result = {};
  const helpers = helperCounts(value?.helpers);
  if (helpers) result.helpers = helpers;
  // Every helper the run started failed: its work was not done, even if the model exited 0 (SUPA-208).
  if (helpers?.allFailed) result.helpersAllFailed = true;
  const memory = memoryOf(value?.memory);
  if (memory) result.memory = memory;
  if (value?.poolFailed === true) result.poolFailed = true;
  if (Number.isInteger(value?.modelExit) && value.modelExit >= 0 && value.modelExit <= 255) result.modelExit = value.modelExit;
  if (value?.inboxStage === "start" || value?.inboxStage === "end") {
    result.inboxStage = value.inboxStage;
    if (inboxReasons.has(value.inboxCode) || (typeof value.inboxCode === "string" && /^http-[45]\d\d$/.test(value.inboxCode))) result.inboxCode = value.inboxCode;
  }
  const code = value?.codexFailure;
  const known = (said) => (failures.has(said) || /^(compact|request)-[45]\d\d$/.test(said) ? said : "other");
  if (typeof code === "string") result.codexFailure = known(code);
  // What Codex last ran into in a turn that was cut off.
  if (code === "cut" && typeof value?.codexCause === "string") result.codexCause = known(value.codexCause);
  if (value?.is_error === true) result.modelError = true;
  if (value?.modelError === true) result.modelError = true;
  if (value?.subtype === "error_max_turns" || value?.maxTurns === true) result.maxTurns = true;
  return result;
}

function errorLines(run) {
  const d = runDiagnostics(run.diagnostics);
  const lines = [];
  if (run.exit === null) lines.push("The runner stopped before it could record an exit code.");
  const exit = d.modelExit ?? (run.exit !== 75 && Number.isInteger(run.exit) ? run.exit : 0);
  if (exit || d.modelError || d.codexFailure || d.maxTurns) {
    const label = run.harness === "antigravity" ? "Google Antigravity" : run.harness === "codex" ? "Codex" : "Claude Code";
    const reason = exit === 124 || exit === 137 ? "The process timed out or was terminated."
      : d.maxTurns ? "The run reached its turn limit."
      : d.codexFailure ? codexFailureWords(d.codexFailure) + (d.codexCause && d.codexCause !== "other" ? " Before that: " + codexFailureWords(d.codexCause) : "") : "The model run failed.";
    lines.push(label + (exit ? " (exit " + exit + ")" : "") + " — " + reason);
  }
  if (d.helpersAllFailed) lines.push("Every helper failed (" + d.helpers.failed + " of " + d.helpers.started + "). Their work was not done and will be checked again.");
  if (d.poolFailed) lines.push("The helper supervisor stopped unexpectedly. Check partial work before retrying.");
  if (d.inboxStage || (run.exit === 75 && !d.poolFailed && d.modelExit === undefined)) {
    const phase = d.inboxStage === "start" ? "Initial inbox check" : d.inboxStage === "end" ? "Final inbox refresh" : "Inbox check";
    const reason = d.inboxCode?.startsWith("http-") ? "Context returned HTTP " + d.inboxCode.slice(5) + "."
      : inboxReasons.get(d.inboxCode) ?? "Context could not confirm the remaining work.";
    lines.push(phase + " — " + reason);
  }
  return lines.length ? ["## Errors", "", ...lines.map(line => "- " + line), ""] : [];
}

module.exports = { helperCounts, helperFailureLine, codexFailureWords, runDiagnostics, errorLines, memoryLine, memoryOf, CLEANUP_CHECKS };

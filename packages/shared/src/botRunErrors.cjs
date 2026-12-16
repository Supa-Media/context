"use strict";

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
      limit < 1 || limit > 12 || running > peak || peak > limit || peak > started || failed + running > started) return;
  // How many helpers each model started (`helperPool.mjs`): at most a few safe model ids, each count within started.
  const models = {};
  if (value.models && typeof value.models === "object") {
    for (const [model, count] of Object.entries(value.models).slice(0, 8)) {
      if (/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(model) && Number.isSafeInteger(count) && count > 0 && count <= started) models[model] = count;
    }
  }
  return {limit, started, running, peak, failed, ...(Object.keys(models).length ? {models} : {})};
}

function runDiagnostics(value = {}) {
  const result = {};
  const helpers = helperCounts(value?.helpers);
  if (helpers) result.helpers = helpers;
  if (value?.poolFailed === true) result.poolFailed = true;
  if (Number.isInteger(value?.modelExit) && value.modelExit >= 0 && value.modelExit <= 255) result.modelExit = value.modelExit;
  if (value?.inboxStage === "start" || value?.inboxStage === "end") {
    result.inboxStage = value.inboxStage;
    if (inboxReasons.has(value.inboxCode) || (typeof value.inboxCode === "string" && /^http-[45]\d\d$/.test(value.inboxCode))) result.inboxCode = value.inboxCode;
  }
  const code = value?.codexFailure;
  if (typeof code === "string") result.codexFailure = failures.has(code) || /^(compact|request)-[45]\d\d$/.test(code) ? code : "other";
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
      : d.codexFailure ? codexFailureWords(d.codexFailure) : "The model run failed.";
    lines.push(label + (exit ? " (exit " + exit + ")" : "") + " — " + reason);
  }
  if (d.poolFailed) lines.push("The helper supervisor stopped unexpectedly. Check partial work before retrying.");
  if (d.inboxStage || (run.exit === 75 && !d.poolFailed && d.modelExit === undefined)) {
    const phase = d.inboxStage === "start" ? "Initial inbox check" : d.inboxStage === "end" ? "Final inbox refresh" : "Inbox check";
    const reason = d.inboxCode?.startsWith("http-") ? "Context returned HTTP " + d.inboxCode.slice(5) + "."
      : inboxReasons.get(d.inboxCode) ?? "Context could not confirm the remaining work.";
    lines.push(phase + " — " + reason);
  }
  return lines.length ? ["## Errors", "", ...lines.map(line => "- " + line), ""] : [];
}

module.exports = { helperCounts, codexFailureWords, runDiagnostics, errorLines };

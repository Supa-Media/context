// Only registered names and fixed codes leave the worker. Never log container text.
import { harnessOf } from "./harnesses.js";

const reasons = {
  openWorkspace: ["opening", "fresh", "restored", "restore_fallback", "open_failed"],
  authenticate: ["checking", "configured", "profile_ready", "denied", "auth_failed"],
  prepareEnvironment: ["preparing", "prepared", "repo_failed", "setup_failed", "setup_timeout", "missing_marker", "idle", "inbox_failed", "timeout", "stopped"],
  execute: ["launching", "launch_failed", "running", "completed", "cli_error", "timeout", "stopped", "idle", "inbox_failed", "missing_marker"],
  cleanCredentials: ["sweeping", "clean", "secret_check", "sweep_failed", "unsupported", "reset", "old_image", "timeout", "stopped"],
  keepWorkspace: ["saving", "saved", "snapshot_failed", "cleanup_failed", "unsupported", "reset", "old_image", "timeout", "stopped"],
};

export function lifecycle(log, harness = "claude-code") {
  return (stage, outcome, reason) => {
    if (!harnessOf(harness) || !Object.hasOwn(reasons, stage) || !reasons[stage].includes(reason)) return;
    if (!["started", "ok", "failed", "skipped", "unknown"].includes(outcome)) return;
    try {
      log({ event: "run_stage", harness, stage, outcome, reason });
    } catch {
      // Observability must not affect the run or cleanup.
    }
  };
}

// Launch returns before setup finishes. Only report completion from the
// background shell's markers, never from the outer shell's exit status.
export function reportExecution(report, preparation, result, exit, running, phase) {
  const interrupted = running ? "timeout" : "stopped";
  const skipped = result.inboxStage === "start" ? "inbox_failed" : preparation === "idle" ? "idle" : null;
  if (skipped) {
    report("prepareEnvironment", "skipped", skipped);
    report("execute", "skipped", skipped);
    return;
  }
  if (preparation === "ok") report("prepareEnvironment", "ok", "prepared");
  else if (preparation === "repos") report("prepareEnvironment", "failed", "repo_failed");
  else if (/^setup:\d+$/.test(preparation)) {
    report("prepareEnvironment", "failed", /^setup:(124|137)$/.test(preparation) ? "setup_timeout" : "setup_failed");
  } else if (exit === null && phase === "preparing") report("prepareEnvironment", "failed", interrupted);
  else report("prepareEnvironment", "unknown", "missing_marker");

  if (exit === null) report("execute", phase === "preparing" ? "skipped" : "failed", interrupted);
  else if (result.modelError || result.codexFailure || result.maxTurns || (Number.isInteger(result.modelExit) && result.modelExit !== 0)) {
    report("execute", "failed", [124, 137].includes(result.modelExit) ? "timeout" : "cli_error");
  } else if (result.modelExit === 0) report("execute", "ok", "completed");
  else report("execute", "unknown", "missing_marker");
}

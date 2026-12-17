// Antigravity setup telemetry is an allowlist. Never forward caller supplied strings.
const stages = new Set(["eligibility", "container", "profile", "account", "models", "quota"]);
const outcomes = new Set(["started", "ok", "failed"]);
const reasons = new Set(["setup_unavailable", "repo_denied", "eligible", "unified_required", "profile_missing", "container_start_failed", "profile_restore_failed", "account_unavailable", "model_unavailable", "quota_unavailable"]);

export function antigravityDiagnostic(stage, outcome, reason) {
  if (!stages.has(stage) || !outcomes.has(outcome) || !reasons.has(reason)) return null;
  return { event: "antigravity_setup", stage, outcome, reason };
}

export function emitAntigravityDiagnostic(log, stage, outcome, reason) {
  const event = antigravityDiagnostic(stage, outcome, reason);
  if (!event || typeof log !== "function") return false;
  try { log(event); return true; } catch { return false; }
}

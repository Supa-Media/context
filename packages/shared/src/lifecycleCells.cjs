/** Lifecycle cell conventions shared by the app and the gateway. */
const STATES = new Set(["waiting", "active", "done", "skipped", "blocked", "parked", "failed", "historical"]);
const names = (cell) => String(cell ?? "").split(";").map((name) => name.trim()).filter(Boolean);

function skippedLifecycleReason(cell) {
  return /^skipped\s+\((.+)\)$/i.exec(String(cell ?? "").trim())?.[1].trim() ?? "";
}

/** Its owner's answer that they can't do the step (SUPA-493): it stands blocked, and goes back to whoever holds the project. */
function isCantLifecycleState(cell) {
  return /^can['’]?t$/i.test(String(cell ?? "").trim());
}

function normalizeLifecycleState(cell) {
  const state = String(cell ?? "").trim().toLowerCase();
  if (skippedLifecycleReason(cell)) return "skipped";
  if (isCantLifecycleState(cell)) return "blocked";
  return STATES.has(state) ? state : "waiting";
}

function splitLifecycleApprovers(cell, fyiCell) {
  const approvers = [];
  const fyi = names(fyiCell);
  const selfReview = [];
  for (const name of names(cell)) {
    const notice = /^(.+?)(?:\s+keeps blocking power)?\s+\(fyi\)$/i.exec(name);
    if (notice) fyi.push(notice[1]);
    else if (/^(?:Urkel\s*\/\s*Self Review UI Subagent|Builder['’]s QA subagent)$/i.test(name)) selfReview.push(name);
    else approvers.push(name);
  }
  return { approvers, fyi, selfReview };
}

/** A brief may be recorded retrospectively with evidence of the shipped work. */
function isHistoricalBrief(step, steps) {
  return step.id === "brief" && step.state === "historical" && Boolean(step.link?.trim())
    && steps.filter(({ id }) => id === "brief").length === 1
    && steps.filter(({ id }) => id === "live").length === 1
    && steps.some(({ id, state, link }) => id === "live" && state === "done" && Boolean(link?.trim()));
}

module.exports = { isCantLifecycleState, isHistoricalBrief, normalizeLifecycleState, skippedLifecycleReason, splitLifecycleApprovers };

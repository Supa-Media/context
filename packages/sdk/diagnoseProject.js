import { workflow, diagnoseWorkflow } from "./workflow.js";
import { parseCsvRecords } from "../shared/src/sheetCsv.cjs";
import { isHistoricalBrief, normalizeLifecycleState, splitLifecycleApprovers } from "../shared/src/lifecycleCells.cjs";

const clean = (value) =>
  String(value ?? "")
    .replace(/[\s\u0000-\u001f]+/g, " ")
    .trim()
    .slice(0, 140);
const completed = (row) => ["done", "skipped", "historical"].includes(row.state);
const monitor = (row) => row.type === "monitoring" || (row.id === "pilot" && /live read|observation/i.test(row.step));
function dated(raw = "") {
  const day = raw.slice(0, 10);
  return (
    /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/.test(raw) &&
    Number.isFinite(Date.parse(raw)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}

function readSteps(text) {
  if (!text) return [];
  const { records, unterminated } = parseCsvRecords(text);
  if (unterminated || !records.length) return [];
  const keys = records[0].cells.map((v) =>
    v
      .trim()
      .toLowerCase()
      .replace(/:[a-z]+$/, ""),
  );
  if (!["id", "step", "state"].every((k) => keys.includes(k)) || new Set(keys).size !== keys.length) return [];
  const rows = [];
  const ids = new Set();
  for (const { cells } of records.slice(1)) {
    if (cells.every((v) => !v.trim())) continue;
    const row = Object.fromEntries(keys.map((key, i) => [key, (cells[i] || "").trim()]));
    if (!row.id || !row.step || ids.has(row.id) || cells.length > keys.length) return [];
    ids.add(row.id);
    const universal = keys.includes("blocked_by") && keys.includes("assignee") && keys.includes("evidence");
    rows.push({ ...row, universal, state: universal ? row.state.toLowerCase() : normalizeLifecycleState(row.state), type: row.type?.toLowerCase() });
  }
  return rows.map((row) => (row.state === "historical" && !isHistoricalBrief(row, rows) ? { ...row, state: "waiting" } : row));
}

// Match the gateway's lifecycleAsks: receipts may include a timestamp and thread.
// Only the named approvers have a blocking vote.
const person = (name) =>
  name
    .trim()
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/^@+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
function needsApproval(row) {
  const { approvers } = splitLifecycleApprovers(row.approvers, row.fyi);
  if (!approvers.length) return false;
  const approved = new Set((row.approved || "").split(";").map(person));
  const link = (row.link || "").toLowerCase().replace(/\s+/g, " ");
  return approvers.some((name) => {
    const who = person(name);
    if (!who) return true;
    if (approved.has(who)) return false;
    const escaped = who.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return !new RegExp("(?:^|[\\s;,])@?" + escaped + " approved\\b").test(link);
  });
}

// See lifecycleEvidence.js and seatCheck.js. A comment alone cannot prove delivery.
const pullRequest = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/i;
function version(link = "", build = false) {
  const pr = link.match(pullRequest)?.[0]?.toLowerCase();
  if (!pr) return null;
  // Squash receipts record two versions. Reviews apply to the PR head.
  if (build) {
    const receipt = link.split(pullRequest)[1];
    const head = /^[\s—-]*merged as [a-f0-9]{7,40};\s*head ([a-f0-9]{7,40})(?=$|[\s.,;)])/i.exec(receipt);
    if (head) return { pr, commit: head[1].toLowerCase() };
  }
  const commit = /(?:^|[\s@/])([0-9a-f]{7,40})(?=$|\s|[.,;)])/i.exec(link.replace(pullRequest, " "))?.[1]?.toLowerCase();
  return { pr, commit };
}

function evidenced(row, build) {
  if (row.universal) return row.state === "done" && !!row.evidence;
  if (row.state !== "done" || !row.link || needsApproval(row)) return false;
  if (row.id.toLowerCase() === "code" && !pullRequest.test(row.link)) return false;
  if (row.type === "subagent approval") {
    if (!row.seat) return false;
    const reviewed = version(row.link);
    if (reviewed && !reviewed.commit) return false;
    // Compare only the same PR. A sheet may contain independent checks of other work.
    if (build?.commit && reviewed?.pr === build.pr && !reviewed.commit.startsWith(build.commit) && !build.commit.startsWith(reviewed.commit))
      return false;
  }
  return /https:\/\/\S+|(?:^|\s)[\w@./-]+\.(md|csv)(?:\s|$|#)/i.test(row.link);
}

// Raw SDK sheets and projected sheets carry the same count. No run details leave this function.
function needsLead(row) {
  const failures = row.check_run === undefined ? row.check_failures : /\bfails (\d{1,4})\b/.exec(row.check_run)?.[1];
  return row.type === "subagent approval" && Number(failures) >= 3;
}

/** One caller-visible snapshot. Advice only: an active row cannot establish a live run. */
export function diagnoseProject(properties, text) {
  const rows = readSteps(text);
  const status = clean(properties.status).toLowerCase();
  const finished = /^(done|finished|closed|completed)\b/.test(status);
  const flow = rows[0]?.universal ? workflow(rows) : null;
  const open = flow?.open ?? rows.filter((row) => !completed(row));
  const weights = rows.filter((row) => flow ? !["skipped", "cancelled"].includes(row.state) : !["skipped", "historical"].includes(row.state)
    && !(row.type === "monitoring" && row.owner && dated(row.due)));
  const build = version(weights.find((r) => r.id.toLowerCase() === "code")?.link, true);
  const recorded = weights.filter((r) => evidenced(r, build));
  const estimated = weights.every((row) => /^\d+$/.test(row.estimate_min) && Number.isSafeInteger(+row.estimate_min));
  const minutes = (list) => list.reduce((n, row) => n + Number(row.estimate_min), 0);
  const total = estimated ? minutes(weights) : null;
  const remaining = total ? total - minutes(recorded) : null;
  const percent = total ? Math.floor(((total - remaining) * 100) / total) : null;
  const row = flow?.step ?? open.find((r) => !monitor(r) || !r.owner || !dated(r.due) || !["waiting", "active"].includes(r.state)) ?? open[0];
  const assignee = clean([properties.assignee].flat()[0]);
  const owner = assignee && !/^(unassigned|nobody|none|tbd)$/i.test(assignee) ? assignee :
    clean([properties.builder, row?.owner, properties.owner].flat().find(value => clean(value)));
  const result = (state, reason, next, target = row) => ({
    state,
    reason,
    next,
    owner: flow && row?.assignee && row.assignee !== "builder" ? clean(row.assignee) : owner,
    percent,
    total,
    remaining,
    step: clean(target?.step),
    stepId: clean(target?.id),
    due: clean(target?.due),
  });
  if (!rows.length) return result("unavailable", "Lifecycle unavailable", "Check the project’s own lifecycle and read access.");
  if (/^(on hold|paused|parked|deferred|backlog|cancelled|canceled|archived)\b/.test(status))
    return result("paused", "Project paused", "Keep the existing pause.");
  if (flow?.problem) return result("inconsistent", clean(flow.problem), "Correct the lifecycle dependencies.");
  if (!row) {
    const missing = weights.find((r) => !evidenced(r, build));
    if (missing && finished) return result("unknown", "Closed with incomplete evidence", "Check the recorded approval or delivery proof. Keep the project closed during the audit.", missing);
    if (missing || !weights.length) return result("unknown", "Delivery evidence missing", "Verify the result before closing.", missing);
    return finished
      ? result("complete", "All required steps recorded", "No further work.")
      : result("close", "All steps recorded", "Verify delivery and close the project.");
  }
  if (flow && !finished) return diagnoseWorkflow(flow, result, clean);
  if (finished && open.some((r) => !monitor(r) || !r.owner || !dated(r.due) || !["waiting", "active"].includes(r.state)))
    return result("inconsistent", "Closed with unfinished work", "Reconcile project status and lifecycle.");
  if (finished && (!weights.length || recorded.length !== weights.length))
    return result("unknown", "Closed with incomplete evidence", "Check the recorded approval or delivery proof.");
  const name = clean(row.step);
  const ask = String(properties.ask || "");
  if (row.state === "parked") return result("paused", "Step parked", "Check the recorded restart condition.");
  if (row.waiting_on || row.depends_on)
    return result("dependency", "Waiting on " + clean(row.waiting_on || row.depends_on), "Verify the prerequisite. Continue independent work.");
  const reason = clean(row.block_reason);
  const category = reason.split(":")[0].toLowerCase();
  const explicit = reason.includes(":") && reason.slice(reason.indexOf(":") + 1).trim();
  if (explicit && ["access", "infrastructure", "hold", "decision", "dependency", "checks", "date", "money", "agent"].includes(category))
    return result(
      category,
      explicit,
      category === "hold"
        ? "Preserve the hold and confirm who can lift it."
        : "Check the existing request and confirm its resolution with the lead.",
    );
  if (["failed", "waiting"].includes(row.state) && needsLead(row))
    return result(
      "decision",
      "Repeated review failures",
      "Ask the project lead’s seat to decide whether to split, change or stop the work before another check.",
    );
  if (row.state === "failed") return result("failed", name + " failed", "Address the recorded finding. Recheck only affected work.");
  if (/no authorized (?:preview|staging)|proxy authentication|HTTP 407/i.test(row.link))
    return result("access", "Test environment inaccessible", "Ask the infrastructure lead for an authorized test route.");
  if (/not startable|conversion stays off/i.test(ask))
    return result("dependency", "Prerequisite still pending", "Check migration prerequisites and approval before retiring the old path.");
  if (row.state === "blocked") {
    if (/\bon hold\b|\bHOLD\b/.test(ask))
      return result("hold", "Release on hold", "Verify the hold with its owner. Continue independent checks.");
    const requested = new Set(ask.match(/#\d+/g));
    const independent =
      /start independent review/i.test(ask) &&
      open.find(
        (r) =>
          r.state === "waiting" &&
          r.type === "subagent approval" &&
          r.seat &&
          !needsLead(r) &&
          !r.waiting_on &&
          !r.depends_on &&
          !r.block_reason &&
          /review/i.test(r.step) &&
          requested.has(r.step.match(/#\d+/)?.[0]),
      );
    if (independent) return result("review", name + " blocked", "Check readiness for the independent review while waiting.", independent);
    return result("unknown", name + " blocked", "Ask " + (owner || "the holder") + " for the cause, resolver and next check.");
  }
  if (monitor(row)) {
    if (!row.owner || !dated(row.due)) return result("unknown", "Observation needs an owner and date", "Confirm the follow-up schedule.");
    return result("monitoring", "Observation window open", "Check results at the deadline. Track rollout separately.");
  }
  // A scheduled pilot can gate its rollout without blocking independent work.
  const pilot = open.find((r) => monitor(r) && r.owner && dated(r.due) && ["waiting", "active"].includes(r.state));
  if (pilot && row.id === "rollout" && row.state === "waiting" && dated(row.due) && Date.parse(row.due) >= Date.parse(pilot.due))
    return result("monitoring", "Rollout follows observation", "Check pilot results before rollout. Keep unrelated work moving.", pilot);
  if (row.type === "subagent approval") {
    if (!row.seat) return result("unknown", "Review seat missing", "Identify the independent reviewer.");
    if (row.state === "active") return result("verify", "Review verdict missing", "Check for a live reviewer before resuming the check.");
    return result("review", "Independent review due", "Confirm prerequisites and request the " + clean(row.seat) + " review.");
  }
  if (needsApproval(row)) return result("decision", "Approval unresolved", "Check outstanding approvals against the latest version.");
  if (row.state === "active") return result("verify", "Step marked active", "Check for a live run and its latest evidence.");
  return result("ready", "Next step pending", "Verify prerequisites for " + name + ".");
}

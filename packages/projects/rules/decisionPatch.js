import { parseCsvRecords } from "../../shared/src/sheetCsv.cjs";
import { currentSteps, isFailedVerification, lifecycleSteps } from "./lifecycleSteps.js";
import { plainName } from "../../shared/src/plainWords.cjs";

const DECISION_ID = /^d-[0-9a-f]{64}$/;

/** Keep the original CSV spelling and record separators outside the changed cells. */
function replaceCells(csv, targetIndex, changes) {
  const field = /(?:"(?:[^"]|"")*"|[^",\r\n]*)(,|\r\n|\r|\n|$)/y;
  let position = csv.startsWith("\uFEFF") ? 1 : 0;
  field.lastIndex = position;
  let row = 0;
  let column = 0;
  let result = "";
  let copied = 0;
  while (position < csv.length || (position === csv.length && column > 0)) {
    const match = field.exec(csv);
    if (!match) throw new Error("Malformed lifecycle CSV");
    const delimiter = match[1];
    if (row === targetIndex && changes.has(column)) {
      const raw = match[0].slice(0, match[0].length - delimiter.length);
      const value = changes.get(column);
      const quoted = raw.startsWith('"') || /[",\r\n]|^\s|\s$/.test(value);
      result += csv.slice(copied, position) + (quoted ? '"' + value.replaceAll('"', '""') + '"' : value);
      copied = field.lastIndex - delimiter.length;
      changes.delete(column);
    }
    position = field.lastIndex;
    if (delimiter === ",") column += 1;
    else {
      row += 1;
      column = 0;
    }
  }
  if (changes.size) throw new Error("Lifecycle row is missing a decision field");
  return result + csv.slice(copied);
}

export function decisionRow(csv, step) {
  const { records, unterminated } = parseCsvRecords(csv);
  if (unterminated) throw new Error("Malformed lifecycle CSV");
  const head =
    records[0]?.cells.map((cell) =>
      cell
        .trim()
        .toLowerCase()
        .replace(/:[a-z]+$/, ""),
    ) ?? [];
  const graph = head.includes("assignee") && head.includes("depends_on");
  const columns = graph ? ["id", "step", "type", "state", "blocked_by", "instructions", "evidence"]
    : ["id", "step", "approvers", "approved", "link"];
  if (new Set(head).size !== head.length || columns.some((name) => !head.includes(name))) {
    throw new Error("Lifecycle sheet has missing or duplicate decision columns");
  }
  const idColumn = head.indexOf("id");
  const matches = records.slice(1).filter(({ cells }) => cells[idColumn]?.trim() === step);
  if (matches.length !== 1) throw new Error("Expected one active lifecycle step ID");
  const [target] = matches;
  if (target.cells.length !== head.length) throw new Error("Malformed lifecycle decision row");
  if (graph) {
    const read = name => target.cells[head.indexOf(name)].trim();
    // Policy consent never replaces an explicit person's decision.
    const policy = /^policy: ([a-zA-Z0-9_-]+)$/.exec(read("instructions").split(/\r?\n/)[0])?.[1];
    if (!policy || read("type") !== "decision" || read("assignee") !== "builder" ||
        read("blocked_by") || !["pending", "ready", "active", "waiting", "done"].includes(read("state")))
      throw new Error("Missing explicit graph policy gate");
    return { head, target, rowIndex: records.indexOf(target), policy };
  }
  return { head, target, rowIndex: records.indexOf(target) };
}

/** Project a verified decision into the sheet read at the matching revision. */
export function decisionPatch({ csv, step, expectedEtag, currentEtag, principal, waitingOn, nextWaitingOn, evidence, feedbackId }) {
  if (typeof expectedEtag !== "string" || !expectedEtag.trim() || expectedEtag !== currentEtag) {
    throw new Error("Lifecycle sheet etag mismatch");
  }
  if (
    typeof csv !== "string" ||
    typeof step !== "string" ||
    !step.trim() ||
    typeof waitingOn !== "string" ||
    typeof nextWaitingOn !== "string" ||
    typeof evidence !== "string" ||
    !evidence.trim() ||
    /[\r\n]/.test(evidence)
  ) {
    throw new Error("Missing lifecycle decision input");
  }
  if (feedbackId !== undefined && (typeof feedbackId !== "string" || !DECISION_ID.test(feedbackId))) {
    throw new Error("Invalid lifecycle decision feedback ID");
  }
  const { head, target, rowIndex, policy } = decisionRow(csv, step);
  const active = currentSteps(lifecycleSteps(csv)).find(({ id }) => id === step);
  if (!active) throw new Error("Expected one active lifecycle step ID");
  if (isFailedVerification(active)) throw new Error("Failed verification requires repair");
  const read = (name) => target.cells[head.indexOf(name)];
  if (active.waitingOn !== waitingOn) throw new Error("Lifecycle waiting_on mismatch");

  const changes = new Map();
  const set = (name, value) => {
    if (read(name) !== value) changes.set(head.indexOf(name), value);
  };
  let named;
  if (policy) {
    if (principal !== policy || waitingOn || nextWaitingOn) throw new Error("Missing explicit graph policy gate");
    set("state", "done");
  } else if (principal !== null) {
    const key = typeof principal === "string" ? plainName(principal).toLowerCase() : "";
    named = key && active.approvers.find((name) => plainName(name).toLowerCase() === key);
    if (!named) throw new Error("Principal is not a named approver");
    const approved = read("approved");
    if (!approved.split(";").some((name) => plainName(name).toLowerCase() === key)) {
      set("approved", approved.trim() ? approved + "; " + named : named);
    }
  }
  const field = policy ? "evidence" : "link";
  const link = read(field);
  const references = [evidence.trim()];
  if (feedbackId !== undefined) {
    const args = { action: "project_authority", args: { action: "read", id: feedbackId } };
    references.push("Read decision feedback with manage " + JSON.stringify(args));
  }
  const existing = link.split(/\r?\n/);
  const additions = references.filter((reference) => !existing.includes(reference));
  if (additions.length) set(field, [link, ...additions].filter(Boolean).join("\n"));
  if (head.includes("waiting_on")) {
    set("waiting_on", nextWaitingOn);
  } else if (nextWaitingOn !== "") {
    throw new Error("Lifecycle sheet has no waiting_on column");
  }
  const updated = replaceCells(csv, rowIndex, changes);
  // Older lifecycle readers count "X approved" in link as an actual approval.
  const updatedStep = lifecycleSteps(updated).find(({ id }) => id === step);
  if (!updatedStep || updatedStep.approved.some((name) => name !== named && !active.approved.includes(name))) {
    throw new Error("Lifecycle evidence implies an unrelated approval");
  }
  return updated;
}

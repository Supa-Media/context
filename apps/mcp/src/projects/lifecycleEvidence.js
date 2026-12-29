/**
 * A lifecycle step moves only with its evidence (Dev2, 2026-12-16: "before you can say something's worked on, you have
 * to attach a PR or something to it"; Grok Bot's report found steps sitting at 75-99% with nothing behind them, and
 * bots "working" steps with only a comment).
 *
 * Every save of a `lifecycle.csv`, a whole save or a rows change (`tools/notes/write.js`), is checked here: a row whose
 * `state` becomes `active` or `done` needs evidence in its `link` cell. The code step needs a pull request link; any
 * other step needs a link to what shows it (a run, a check, a preview, a pull request) or the Context note that holds it (the brief, the project record). A row already in that
 * state is left alone (an approval receipt added to its link, a sheet from before this rule).
 */
import graph from "../../../../packages/shared/src/lifecycleGraph.cjs";
import { addColumn, parseSheet, serializeSheet } from "../sheets/csv.js";

const PULL_REQUEST = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/i;
const LINK = /https:\/\/[^\s]+/i;
const NOTE = /(^|\s)[\w@./-]+\.(md|csv)(\s|$|#)/i;
const MOVING = new Set(["active", "done"]);

/** Whether `path` is a lifecycle sheet. */
export const isLifecyclePath = (path) => typeof path === "string" && /(^|\/)lifecycle\.csv$/i.test(path);

const cell = (row, name) => String(row?.[name] ?? "").trim();
const stateOf = (row) => cell(row, "state").toLowerCase();

function evidenceProblem(row) {
  const step = cell(row, "id").toLowerCase();
  const link = cell(row, "link");
  if (step === "code") return PULL_REQUEST.test(link) ? null : "a pull request link (https://github.com/<owner>/<repo>/pull/<n>)";
  return LINK.test(link) || NOTE.test(` ${link} `) ? null : "a link to its evidence (a run, check, preview or pull request) or the Context note that holds it";
}

/**
 * The refusal for saving `next` over `previous` (either may be null), or null when every step that moves carries its
 * evidence.
 */
export function lifecycleEvidenceProblem(path, previous, next) {
  if (!isLifecyclePath(path) || typeof next !== "string") return null;
  const after = parseSheet(next);
  if (after.tooLarge || after.errors.length || !after.columns.some((column) => column.name === "state")) return null;
  const plan = after.columns.some(c => c.name === "assignee") && after.columns.some(c => c.name === "depends_on");
  const before = typeof previous === "string" ? parseSheet(previous) : null;
  const old = new Map((before?.rows ?? []).map((row) => [cell(row, "id"), row]));
  if (plan) {
    if (after.rows.length > 60) return "Split plans exceeding 60 steps before dispatch.";
    const { problem } = graph.lifecycleGraph(after.rows);
    if (problem) return "nothing was written: " + problem;
    const closed = new Set(after.rows.filter(r => ["done", "skipped"].includes(r.state)).map(r => r.id));
    for (const row of after.rows) {
      if (!["pending", "ready", "active", "waiting", "blocked", "failed", "done", "skipped", "cancelled"].includes(row.state) ||
          !["review", "decision", "work"].includes(row.type) || !cell(row, "step") || row.id !== row.id.trim())
        return "Invalid step, ID, type or state for " + row.id;
      const was = old.get(row.id);
      const reason = cell(row, "blocked_by");
      if (row.state === "blocked" && !reason) return row.id + " needs a reason in blocked_by";
      if (!MOVING.has(row.state)) continue;
      if (was && stateOf(was) === row.state && (cell(was, "evidence" in was ? "evidence" : "link") === cell(row, "evidence"))) continue;
      if (reason || cell(row, "depends_on").split(",").some(id => id.trim() && !closed.has(id.trim())))
        return row.id + " has an unresolved blocker or prerequisite";
      if (row.state === "done" && !cell(row, "evidence")) return row.id + " needs evidence before completion";
    }
    return null;
  }
  const missing = [];
  for (const row of after.rows) {
    const state = stateOf(row);
    if (!MOVING.has(state)) continue;
    const was = old.get(cell(row, "id"));
    if (was && stateOf(was) === state) continue;
    const needs = evidenceProblem(row);
    if (needs) missing.push(`step ${cell(row, "id") || "(no id)"} can't be ${state} without ${needs} in its link column`);
  }
  if (missing.length === 0) return null;
  return `nothing was written: ${missing.slice(0, 5).join("; ")}. Do the step, put what shows it in link, then save the row (write action rows, update { match: { id }, set: { state, link, by, at } }). A comment doesn't move a step.`;
}

const EVIDENCE_COLUMNS = ["by", "at", "link"];

/**
 * A lifecycle sheet saved without its by, at or link columns gets the missing ones (empty) on save, so a missing
 * link column can never block a step from done (Linus, 2026-12-17, SUPA-250: tex-privacy-model's sheet had none).
 */
export function withLifecycleColumns(path, sheet) {
  if (!isLifecyclePath(path) || !sheet || sheet.tooLarge || sheet.errors?.length || !sheet.columns?.length) return sheet;
  if (sheet.columns.some(c => c.name === "assignee") && sheet.columns.some(c => c.name === "evidence")) return sheet;
  let next = sheet;
  for (const name of EVIDENCE_COLUMNS) {
    if (!next.columns.some((column) => column.name.toLowerCase() === name)) next = addColumn(next, { name, type: "text" });
  }
  return next;
}

/** The text of a lifecycle sheet with its missing by, at, link columns added; the same text otherwise. */
export function withLifecycleColumnText(path, text) {
  if (!isLifecyclePath(path) || typeof text !== "string") return text;
  const sheet = parseSheet(text);
  const next = withLifecycleColumns(path, sheet);
  return next === sheet ? text : serializeSheet(next);
}

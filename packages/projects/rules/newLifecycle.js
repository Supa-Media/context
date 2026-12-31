/** A new project's lifecycle, copied from the workspace's template. Pure: the host finds the template and writes the copy. */
import { lifecycleGraph, RUN_COLUMN } from "../../shared/src/lifecycleGraph.cjs";
import { parseSheet, serializeSheet } from "../../shared/src/sheetCsv.cjs";

export const LIFECYCLE_FILE = "lifecycle.csv";
/** The columns a project's own copy keeps where each step stands (`lifecycle.ts`). */
export const STATE_COLUMNS = Object.freeze(["state", "by", "at", "link", "approved"]);
/** The step a new project starts at. */
const FIRST_STEP = "brief";
/** The owner cell a template leaves for the project's owner to fill. */
// Templates opt in explicitly. Never replace an independent reviewer or
// carry assignments into an approval column. When planning has no builder
// yet the lead keeps the task until the sheet records the assignment.
function expandOwner(cell, owner, builder) {
  const names = String(cell ?? "").split(";").map(name => name.trim());
  if (!names.some(name => /^project (owner|builder)$/i.test(name))) return cell;
  return [...new Set(names.map(name => {
    if (plainName(name) === "project builder") return builder || owner || name;
    if (plainName(name) === "project owner") return owner || name;
    return name;
  }).filter(Boolean))].join("; ");
}
/** The `lifecycle.csv` paths above a project folder, nearest first: `projects/a/b` → `projects/a/…`, `projects/…`, `lifecycle.csv`. */
export function templateCandidates(folder) {
  const parts = folder.split("/");
  const paths = [];
  for (let end = parts.length - 1; end >= 0; end -= 1) paths.push([...parts.slice(0, end), LIFECYCLE_FILE].join("/"));
  return paths;
}

const plainName = (name) => String(name ?? "").trim().toLowerCase();

/**
 * The template's text as a new project's copy, or null when it reads as no lifecycle (no `id` and `step` columns, no
 * steps, or a broken sheet). Definition columns are kept as written; the state columns are added where missing and
 * every one emptied; `brief` (else the first step) is `active` and the rest `waiting`.
 */
export function lifecycleCopy(templateText, { owner = null, builder = null } = {}) {
  const sheet = parseSheet(templateText);
  if (sheet.tooLarge || sheet.errors.some((error) => error.lossy) || sheet.columns.length === 0) return null;
  const named = (name) => sheet.columns.find((column) => plainName(column.name) === name);
  const id = named("id");
  const step = named("step");
  if (id === undefined || step === undefined) return null;
  const rows = sheet.rows.filter((row) => String(row[id.name] ?? "").trim() !== "" && String(row[step.name] ?? "").trim() !== "");
  if (rows.length === 0) return null;
  if (named("assignee") && named("depends_on") && named("evidence")) {
    const plan = rows.map(row => ({ ...row, state: row.blocked_by ? "blocked" : "pending", evidence: "" }));
    const { eligible, problem } = lifecycleGraph(plan);
    if (problem) return null;
    for (const row of plan) if (eligible.has(row.id)) row.state = "ready";
    return serializeSheet({ columns: sheet.columns, rows: plan });
  }
  const columns = [...sheet.columns];
  for (const name of STATE_COLUMNS) if (named(name) === undefined) columns.push({ name, type: "text" });
  const stateOf = (name) => columns.find((column) => plainName(column.name) === name).name;
  const ownerColumn = named("owner");
  const waitingOn = named("waiting_on");
  const run = named(RUN_COLUMN);
  const type = named("type");
  const repairer = typeof builder === "string" ? builder.trim() : "";
  const verification = (row) => type && plainName(row[type.name]) === "verification";
  if (!named("builder") && repairer && rows.some(verification)) columns.push({ name: "builder", type: "text" });
  const builderColumn = columns.find((column) => plainName(column.name) === "builder");
  const first = rows.findIndex((row) => plainName(row[id.name]) === FIRST_STEP);
  const active = first < 0 ? 0 : first;
  const filled = typeof owner === "string" && owner.trim() !== "" ? owner.trim() : null;
  const copied = rows.map((row, at) => {
    const next = { ...row };
    for (const name of STATE_COLUMNS) next[stateOf(name)] = "";
    if (run) next[run.name] = "";
    if (waitingOn) next[waitingOn.name] = "";
    if (builderColumn) next[builderColumn.name] = verification(row) ? repairer : "";
    next[stateOf("state")] = at === active ? "active" : "waiting";
    if (ownerColumn) next[ownerColumn.name] = expandOwner(row[ownerColumn.name], filled, repairer);
    return next;
  });
  return serializeSheet({ columns, rows: copied });
}

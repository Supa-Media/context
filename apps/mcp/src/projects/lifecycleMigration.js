import { commentsColumnOf, parseSheet, serializeSheet } from "../sheets/csv.js";
import comments from "../../../../packages/shared/src/cellComments.cjs";

const aliases = new Map([
  ["link", "evidence"], ["owner", "assignee"], ["seat", "assignee"],
  ["done when", "done_when"], ["check", "done_when"], ["prompt", "instructions"],
  ["template", "instructions"], ["approved", "evidence"], ["approvers", "assignee"],
]);

// Sheet reads omit the private storage column for comments. Carry those threads by
// stable ID during a schema change, even if dependency order or column names change.
export function keepLifecycleComments(previous, next) {
  if (!previous?.includes(":comments") || !next.includes("blocked_by")) return next;
  const before = parseSheet(previous);
  const column = commentsColumnOf(before);
  const after = parseSheet(next);
  if (!column || commentsColumnOf(after) || !after.columns.some(c => c.name === "assignee")) return next;
  const ids = new Map(after.rows.map(row => [row.id, row]));
  const names = new Set(after.columns.map(c => c.name));
  if (names.has(column.name) || ids.size !== after.rows.length) return null;
  for (const row of before.rows) {
    let cell = row[column.name];
    if (!cell) continue;
    const target = ids.get(row.id);
    if (!target || target[column.name]) return null;
    for (const old of before.columns) {
      if (!names.has(old.name)) cell = comments.renameCellColumn(cell, old.name, aliases.get(old.name) || "step");
    }
    target[column.name] = cell;
  }
  return serializeSheet({ columns: [...after.columns, column], rows: after.rows });
}

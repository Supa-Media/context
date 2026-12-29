/**
 * A lifecycle step's owner must reach an inbox (Hermes for the Scorecard, t_0leb and t_wwg0, 2026-12-15 and
 * 2026-12-16). A step owned by a name with no bot card and no person with a delegate bot sends its asks from, and has
 * its replies addressed to, nobody: a dead letter that comes back on every check-in. So a save of a `lifecycle.csv`,
 * a whole save or a rows change (`tools/notes/write.js`), is refused when an open step's owner cell is new or changed
 * and none of its names reach an inbox. A row already holding that owner is left alone (a sheet from before this rule
 * still saves); its asks fall back to the project's area holder, then Hermes (`lifecycleAsks.js` `senderOf`).
 *
 * The names are judged by the workspace object (`lifecycleAsks.js` `unreached`), which knows the bot cards and the
 * people's delegates. Where it does not answer (a workspace not on its object yet), nothing is refused.
 */
import { parseSheet } from "../sheets/csv.js";
import { projectOfLifecycle } from "../workspaceStore/lifecycleAsks.js";

const CLOSED = new Set(["done", "skipped", "historical"]);
const cell = (row, name) => String(row?.[name] ?? "").trim();
const plain = (name) => name.trim().replace(/\s*\([^)]*\)\s*$/, "").replace(/^@+/, "").replace(/\s+/g, " ").trim();
const namesIn = (owner) => owner.split(";").map(plain).filter((name) => name !== "");

/**
 * The open steps of `next` whose owner cell is new or changed against `previous` (either may be null):
 * `[{id, owner, names}]`, names plain. [] for a sheet that is no lifecycle or has no owner column.
 */
export function changedOwners(path, previous, next) {
  // A project's own sheet only: a template's placeholder owners and an archived sheet are left alone.
  if (projectOfLifecycle(path) === null || typeof next !== "string") return [];
  const after = parseSheet(next);
  const graph = after.columns.some(c => c.name === "assignee") && after.columns.some(c => c.name === "depends_on");
  const field = graph ? "assignee" : "owner";
  if (after.tooLarge || after.errors.length || !after.columns.some(c => c.name === field)) return [];
  const before = typeof previous === "string" ? parseSheet(previous) : null;
  const old = new Map((before?.rows ?? []).map((row) => [cell(row, "id"), row]));
  const changed = [];
  for (const row of after.rows) {
    if (CLOSED.has(cell(row, "state").toLowerCase())) continue;
    const owner = cell(row, field);
    if (graph && (!owner.startsWith("@") || cell(row, "state") === "cancelled")) continue;
    const names = namesIn(owner);
    if (names.length === 0) continue;
    const was = old.get(cell(row, "id"));
    if (was && cell(was, field) === owner && (!graph || !CLOSED.has(cell(was, "state")) && was.state !== "cancelled")) continue;
    changed.push({ id: cell(row, "id") || "(no id)", owner, names });
  }
  return changed;
}

/**
 * The refusal for saving `next` over `previous`, or null. `unreached(names)` answers which plain names reach no inbox,
 * or null where it can't be told (then nothing is refused).
 */
export async function lifecycleOwnerProblem(path, previous, next, unreached) {
  const changed = changedOwners(path, previous, next);
  if (changed.length === 0 || typeof unreached !== "function") return null;
  const lost = await unreached([...new Set(changed.flatMap((each) => each.names))]);
  if (!Array.isArray(lost) || lost.length === 0) return null;
  const nobody = new Set(lost.map((name) => name.toLowerCase()));
  const bad = changed.filter((each) => each.names.every((name) => nobody.has(name.toLowerCase())));
  if (bad.length === 0) return null;
  if (bad.some(row => row.owner.startsWith("@"))) return "nothing was written: no inbox for the named assignee on step " + bad[0].id;
  const said = bad.slice(0, 5).map((each) => `step ${each.id} (owner ${each.owner})`).join("; ");
  return `nothing was written: ${said} ${bad.length === 1 ? "has" : "have"} no inbox. A step's owner must be a bot with a card and mail here, or a person whose executive assistant has one, so its asks and replies reach someone. Name that bot or person in owner, or leave the step to the area's holder, then save again.`;
}

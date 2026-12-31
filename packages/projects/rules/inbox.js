/**
 * Work goes only to somebody mail reaches.
 *
 * A project (SUPA-473; Seyi, 2026-12-26: "we have to make sure they can only choose assignees with a mailbox"): a bot
 * that couldn't finish one passed it to a Claude project's thread, which no mail reaches, so nobody saw it. A save of
 * its front note through a tool is refused when `assignee:` is new or changed and that name reaches no inbox. One that
 * already named somebody with none still saves, and so does a finished one, or one that names nobody.
 *
 * A lifecycle step (Hermes for the Scorecard, t_0leb and t_wwg0, 2026-12-15 and 2026-12-16): one owned by a name with no
 * inbox sends its asks from, and has its replies addressed to, nobody. So a save of a `lifecycle.csv` is refused when an
 * open step's owner cell is new or changed and none of its names reach an inbox. A sheet from before this rule still
 * saves; its asks fall back to the project's area holder, then Hermes.
 *
 * `shape` is the host's reading of projects: `{roots, idKey, isProjectId, projectPlace, assigneeOf, isFinished,
 * projectOfLifecycle}`. `unreached(names)` answers which plain names reach no inbox, or null where that can't be told,
 * and then nothing is refused.
 */
import { noteProperties } from "../../sdk/properties.js";
import { parseSheet } from "../../shared/src/sheetCsv.cjs";

const CLOSED = new Set(["done", "skipped", "historical"]);
const cell = (row, name) => String(row?.[name] ?? "").trim();
const plain = (name) => name.trim().replace(/\s*\([^)]*\)\s*$/, "").replace(/^@+/, "").replace(/\s+/g, " ").trim();
const namesIn = (owner) => owner.split(";").map(plain).filter((name) => name !== "");

export function inboxRules(shape) {
  /** The name `next` newly gives the project at `path` to, or null when its holder is the one it had, or nobody. */
  function newAssignee(path, previous, next) {
    if (typeof next !== "string" || !/^assignee\s*:/im.test(next)) return null;
    const props = noteProperties(next);
    const isProject = shape.isProjectId(props?.[shape.idKey]) || shape.projectPlace(path, shape.roots) !== null;
    if (!isProject || shape.isFinished(props?.status)) return null;
    const name = shape.assigneeOf(props);
    return name === null || (typeof previous === "string" && shape.assigneeOf(noteProperties(previous)) === name) ? null : name;
  }

  /**
   * The open steps of `next` whose owner cell is new or changed against `previous` (either may be null):
   * `[{id, owner, names}]`, names plain. [] for a sheet that is no lifecycle or has no owner column.
   */
  function changedOwners(path, previous, next) {
    // A project's own sheet only: a template's placeholder owners and an archived sheet are left alone.
    if (shape.projectOfLifecycle(path) === null || typeof next !== "string") return [];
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

  /** The refusal for a lifecycle sheet saved as `next` over `previous`, or null. */
  async function stepsProblem(path, previous, next, unreached) {
    const changed = changedOwners(path, previous, next);
    if (changed.length === 0) return null;
    const lost = await unreached([...new Set(changed.flatMap((each) => each.names))]);
    if (!Array.isArray(lost) || lost.length === 0) return null;
    const nobody = new Set(lost.map((name) => name.toLowerCase()));
    const bad = changed.filter((each) => each.names.every((name) => nobody.has(name.toLowerCase())));
    if (bad.length === 0) return null;
    if (bad.some(row => row.owner.startsWith("@"))) return "nothing was written: no inbox for the named assignee on step " + bad[0].id;
    const said = bad.slice(0, 5).map((each) => `step ${each.id} (owner ${each.owner})`).join("; ");
    return `nothing was written: ${said} ${bad.length === 1 ? "has" : "have"} no inbox. A step's owner must be a bot with a card and mail here, or a person whose executive assistant has one, so its asks and replies reach someone. Name that bot or person in owner, or leave the step to the area's holder, then save again.`;
  }

  /** Why saving `next` over `previous` would leave work with somebody no mail reaches, or null. */
  async function problem({ path, previous, next, sheet = false }, unreached) {
    if (sheet) return stepsProblem(path, previous, next, unreached);
    const name = newAssignee(path, previous, next);
    if (name === null) return null;
    const lost = await unreached([name]);
    if (!Array.isArray(lost) || lost.length === 0) return null;
    return `nothing was written: assignee ${name} has no mailbox here, so nobody would see this project. Set assignee to a bot with a card and mail here, or a person whose assistant has one, and ask to what they do next, then save again. A Claude project, a thread or an outside session has none: if one is working on it, name the bot that will carry it on. orient { about: "roster" } lists the bots.`;
  }

  return Object.freeze({ newAssignee, changedOwners, problem });
}

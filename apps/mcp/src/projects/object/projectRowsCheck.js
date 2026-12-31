/**
 * The projects table checked against the notes it was filled from, before and after any reader uses it (SUPA-474,
 * `docs/decisions/app-and-console/one-projects-table.md`): what a check-in read of each project the way it always has, set
 * beside that project's row (`projectRows.js`). It answers nobody; it counts, and logs which columns differed on which
 * notes, by id, never a word of one. The first checks are also what fills the table in a workspace, a few rows at a time.
 */

import { WRITTEN, written } from "../../../../../packages/projects/rules/projectColumns.js";
import { isFinished } from "../../../../../packages/projects/rules/ownedProjects.js";
import { nextStepAfter, projectSteps } from "../../../../../packages/projects/rules/projectTimeline.js";

/** How often one workspace checks, and how soon it goes on while the table is not filled yet. */
export const CHECK_EVERY_MS = 10 * 60_000;
export const FILL_EVERY_MS = 30_000;
/** Projects whose text one check opens to compare the next step: a different few each time. */
export const STEPS_CHECKED = 10;

/** @param {{facts: any, textOf: (noteId: string) => string | null, updatedAt: (row: any, props: any) => number, lifecycleDue: (path: string) => {due: number, step: string | null} | null}} deps */
export function projectRowsCheck({ facts, textOf, updatedAt, lifecycleDue }) {
  let notBefore = 0;
  let turn = 0;

  /** The next step a check-in finds for a project, by opening its page (`ownedProjects.js`): `{step, due}`, both null for none. */
  function nextOf(row, props) {
    const next = nextStepAfter(projectSteps(textOf(row.noteId)), updatedAt(row, props));
    const open = lifecycleDue(row.path);
    const sooner = open !== null && (next === null || open.due < next.due) ? open : next;
    return { step: written(sooner?.step), due: sooner?.due ?? null };
  }

  /**
   * One check, if one is due. `list` answers the projects' note rows and `propsNow` answers their front matter by path as
   * a check-in reads it: a Map, a sealed or unreadable note absent, or null when it could not be asked.
   * `{compared, differ}`, or null when nothing was compared. Never throws into the check-in.
   */
  return function check(list, propsNow, at) {
    if (typeof facts.projectRows !== "function" || at < notBefore) return null;
    notBefore = at + FILL_EVERY_MS;
    try {
      const rows = facts.projectRows({ open: false }, () => true);
      if (rows === null) return null;
      notBefore = at + CHECK_EVERY_MS;
      const listed = list();
      const props = propsNow(listed);
      if (props === null) return null;
      const byPath = new Map(rows.map((row) => [row.path, row]));
      const differ = {};
      const notes = new Set();
      const say = (column, row) => {
        differ[column] = (differ[column] ?? 0) + 1;
        notes.add(row.noteId);
      };
      const open = [];
      for (const row of listed) {
        const said = props.get(row.path) ?? null;
        const kept = byPath.get(row.path) ?? null;
        if (said === null || kept === null) {
          if ((said === null) !== (kept === null)) say("row", row);
          continue;
        }
        for (const name of WRITTEN) if (written(said[name]) !== kept[name]) say(name, row);
        if (updatedAt(row, said) !== kept.updated_at) say("updated_at", row);
        if (!isFinished(said.status)) open.push({ row, said, kept });
      }
      for (let n = 0; n < Math.min(STEPS_CHECKED, open.length); n += 1) {
        const { row, said, kept } = open[turn++ % open.length];
        const next = nextOf(row, said);
        if (next.due !== kept.step_due) say("step_due", row);
        if (next.step !== kept.next_step) say("next_step", row);
      }
      facts.projectTableParity(notes.size === 0, { compared: listed.length, columns: differ, notes: [...notes].slice(0, 20) });
      console.log(JSON.stringify({ event: "project_table_check", compared: listed.length, steps: Math.min(STEPS_CHECKED, open.length), rows: rows.length, differ: notes.size }));
      return { compared: listed.length, differ };
    } catch (error) {
      console.log(JSON.stringify({ event: "project_table_check_failed", error: String(error?.message ?? error).slice(0, 200) }));
      return null;
    }
  };
}

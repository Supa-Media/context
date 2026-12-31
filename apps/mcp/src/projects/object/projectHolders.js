/**
 * A project's holder as an obligation (SUPA-255, `@supa projects/obligation-fulfillment-log/brief.md`): a project's
 * `assignee:` line names the one bot or person who holds it (`ownedProjects.js`): a bot until it is finished, a person until
 * they answer. Each save of a project's `about.md` is compared with the holder kept here:
 *
 *   - a new holder: `opened` for them;
 *   - the line moved to someone else: `fulfilled` for the one who had it (handed over), `opened` for the new one;
 *   - the status moved to a Done word (`isFinished`): `fulfilled` for the holder;
 *   - the line removed while the project is still open: `cleared` (withdrawn).
 *
 * Read from the project's own front matter only, which the reader of the summary must be able to open (`sees`).
 * What it keeps: note ids, paths, a holder's name and times. Never a word of the note.
 */

import areaBots from "../../../../../packages/shared/src/areaBots.cjs";
import { DEFAULT_PROJECT_ROOTS, projectPlace } from "../projectPaths.js";
import { propsOf } from "../../workspaceStore/commentReach.js";
import { obligationLog } from "../../workspaceStore/obligationLog.js";
import { obligationId } from "../../workspaceStore/obligations.js";
import { assigneeOf, isFinished } from "./ownedProjects.js";

const { mailJoinName } = areaBots;

const SCHEMA = ["CREATE TABLE IF NOT EXISTS ws_project_holders (note_id TEXT PRIMARY KEY, holder TEXT NOT NULL, path TEXT NOT NULL, at INTEGER NOT NULL)"];
/** `passed_by`: the last bot that held it before, which a person's project comes back to (`projectLimits.js`). */
const PASSED_BY = "ALTER TABLE ws_project_holders ADD COLUMN passed_by TEXT";
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The obligation id of `holder` holding the project whose `about.md` is `noteId`. */
export const holderObligation = (noteId, holder) => obligationId("project_assignee", noteId, "assignee", holder);

/**
 * `{since(noteId), holder(noteId), passedBy(noteId), saved(path, noteId)}` over the object's SQL. `facts` gives a note's front matter, `projectsRoot()` the workspace's
 * own projects folder, and `nameOf(name)` the mail name a holder's name reaches (a bot's), else its folded name.
 *
 * @param {any} sql
 * @param {{facts: any, projectsRoot?: () => string | null, nameOf?: (name: string) => string | null, now?: () => number}} deps
 */
export function projectHolders(sql, { facts, projectsRoot = () => null, nameOf = () => null, now = Date.now }) {
  let ready = false;
  const log = obligationLog(sql, { now });
  const roots = () => {
    const root = projectsRoot();
    return typeof root === "string" && root !== "" ? [...new Set([root, ...DEFAULT_PROJECT_ROOTS])] : DEFAULT_PROJECT_ROOTS;
  };
  const holderName = (name) => {
    const bot = nameOf(name);
    return typeof bot === "string" && bot !== "" ? bot : mailJoinName(name);
  };
  function prepare() {
    if (ready) return;
    for (const statement of SCHEMA) sql.exec(statement);
    if (!all(sql.exec("SELECT name FROM pragma_table_info('ws_project_holders')")).some((column) => column.name === "passed_by")) sql.exec(PASSED_BY);
    ready = true;
  }
  return {
    /** When the project's present named holder got it, or 0 when none was seen getting it. */
    since(noteId) {
      prepare();
      return Number(all(sql.exec("SELECT at FROM ws_project_holders WHERE note_id = ?", noteId))[0]?.at ?? 0);
    },
    /** The holder the project's `assignee:` line names, or null. */
    holder(noteId) {
      prepare();
      return all(sql.exec("SELECT holder FROM ws_project_holders WHERE note_id = ?", noteId))[0]?.holder ?? null;
    },
    /** The last bot that held the project before the one that has it, or null. */
    passedBy(noteId) {
      prepare();
      return all(sql.exec("SELECT passed_by FROM ws_project_holders WHERE note_id = ?", noteId))[0]?.passed_by ?? null;
    },
    /** A project's `about.md` was saved: log its holder's change, if any. Returns what was logged, for tests. */
    saved(path, noteId) {
      if (typeof path !== "string" || typeof noteId !== "string" || noteId === "") return null;
      const place = projectPlace(path, roots());
      if (place?.kind !== "folder" || !path.toLowerCase().endsWith("/about.md")) return null;
      prepare();
      const props = propsOf(facts, path);
      if (props === null) return null;
      const at = now();
      const finished = isFinished(props.status);
      const named = assigneeOf(props);
      const next = named === null || finished ? null : holderName(named) || null;
      const before = all(sql.exec("SELECT holder, passed_by FROM ws_project_holders WHERE note_id = ?", noteId))[0];
      const kept = before?.holder ?? null;
      if (kept === next) return null;
      if (kept !== null) {
        const id = holderObligation(noteId, kept);
        if (next !== null || finished) log.fulfilled({ id, at, by: "about", outcome: next !== null ? "handed_over" : "closed" });
        else log.cleared({ id, at, by: "about", outcome: "withdrawn" });
      }
      if (next === null) {
        sql.exec("DELETE FROM ws_project_holders WHERE note_id = ?", noteId);
        return { from: kept, to: null, finished };
      }
      sql.exec("INSERT INTO ws_project_holders (note_id, holder, path, at, passed_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT(note_id) DO UPDATE SET holder = excluded.holder, path = excluded.path, at = excluded.at, passed_by = excluded.passed_by", noteId, next, path, at, kept !== null && nameOf(kept) ? kept : before?.passed_by ?? null);
      log.opened({ id: holderObligation(noteId, next), kind: "project_assignee", bot: next, noteId, path, at, by: "about" });
      return { from: kept, to: next, finished };
    },
  };
}

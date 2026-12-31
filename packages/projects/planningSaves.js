/**
 * The planning step closes itself once the project note has the facts (@supa projects/planning-step-closes-itself,
 * SUPA-357; `docs/decisions/app-and-console/planning-closes-itself.md`).
 *
 * A project's lifecycle has a planning row (id `fields`), done when priority, estimate and builder are in `about.md`.
 * The asks are made from the sheet alone (`object/lifecycleAsks.js`), so until somebody ticked that row by hand
 * its owner went on being asked for facts already written down. After a tool saves `about.md` or `lifecycle.csv`, or
 * the app saves `about.md` and typing has paused, the row is set to `done` here when every rule holds (`planningClose.js`).
 *
 * It writes the planning row and no other, and never the `approved` column. The write is an ordinary save of rows by the
 * saver's own session, on the sheet version that was read: every check a tool's save makes holds, and the hand-over that
 * clears the old ask and opens the next is the one every sheet save makes. If the sheet moved on, nothing is written and
 * that later save has its own turn.
 *
 * Off unless `CONTEXT_PLANNING_CLOSES = "on"`. Each row left open logs a short reason code, never a path or a word of
 * either file. Nothing here can fail or slow the save it follows.
 *
 * `host` hands in `env`, `notes()` (the saver's own, as the gateway's `apps/sessionNotes.js` has them), `roots()`, the
 * projects folders, `isOn()`, whether the app is on, and `said(event, fields)`, one log line.
 */
import { closePlanning, planningFactsReady, samePlanningFacts } from "./planningClose.js";
import { currentSteps, LIFECYCLE_FILE, lifecycleSteps, plainName, projectOfLifecycle } from "./object/lifecycleAsks.js";

const ABOUT_FILE = "about.md";
/** What the sheet's history says of a save its author did not make by hand. */
const SUMMARY = "Context closed the planning step";
const reader = { lifecycleSteps, currentSteps, plainName };

/** Whether the switch is on for this deployment. */
export const planningClosesOn = (env) => env?.CONTEXT_PLANNING_CLOSES === "on";

/** The project folder `path` is the front note or lifecycle sheet of, or null. */
function folderOf(path) {
  const at = typeof path === "string" ? path.lastIndexOf("/") : -1;
  return at > 0 && [ABOUT_FILE, LIFECYCLE_FILE].includes(path.slice(at + 1)) ? path.slice(0, at) : null;
}

/** Close the planning row of the project in `folder` if every rule holds. `stillCurrent(text)` false means a later save changed the facts and has its own turn. */
async function closeIn(host, notes, folder, { by, stillCurrent = () => true }) {
  const about = `${folder}/${ABOUT_FILE}`;
  const path = `${folder}/${LIFECYCLE_FILE}`;
  const outcome = await closePlanning(about, {
    isProject: async () => projectOfLifecycle(path, await host.roots()) !== null,
    readSheet: () => notes.read(path),
    readNote: () => notes.read(about),
    reader,
    isOn: host.isOn ?? (async () => true),
    stillCurrent,
    now: Date.now,
    save: async (rows, etag) => {
      const { saved, conflict } = await notes.save({ path, rows, etag, summary: SUMMARY });
      return saved ? "closed" : conflict ? "changed" : "refused";
    },
  }).catch(() => "error");
  if (outcome !== "nothing") host.said("planning_close", outcome === "closed" ? { by, outcome } : { by, outcome: "open", reason: outcome });
  return outcome;
}

/** The saver's own notes, or null where it may not run at all: the switch is off, or this is a Lab test chat. */
function saversNotes(host) {
  if (!planningClosesOn(host.env)) return null;
  const notes = host.notes();
  return notes.test ? null : notes;
}

/** After a tool saved the note or sheet at `path`: a project's `about.md` or `lifecycle.csv`. Behind the answer where the host allows it. */
export async function afterToolSave(host, path) {
  const folder = folderOf(path);
  const notes = folder === null ? null : saversNotes(host);
  if (notes === null) return;
  const work = closeIn(host, notes, folder, { by: "tool" });
  if (!notes.later(work)) await work;
}

/**
 * After the app saved a note: a project's `about.md`, once typing has paused. `text` is the note as that save left it;
 * when one of the three facts was typed over since, the save that did it has its own turn. Nothing else counts as typing
 * on: a comment, or the id, owner and dates Context itself adds, change the note in the same pause and start no run of
 * their own. Returns the work's promise, for tests; null when there is nothing to do.
 */
export function afterAppSave(host, path, text, { quietMs } = {}) {
  if (typeof text !== "string" || !path.endsWith(`/${ABOUT_FILE}`)) return null;
  // Most saves of a project's note leave a fact out or are no project at all: those never wait or read.
  if (!planningFactsReady(text)) return null;
  const notes = saversNotes(host);
  if (notes === null) return null;
  const stillCurrent = (now) => samePlanningFacts(now, text);
  const work = new Promise((resolve) => setTimeout(resolve, quietMs ?? notes.quiet)).then(() =>
    closeIn(host, notes, folderOf(path), { by: "app", stillCurrent }),
  );
  notes.later(work);
  return work;
}

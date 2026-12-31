/**
 * The planning step closes itself once the project note has the facts (@supa projects/planning-step-closes-itself,
 * SUPA-357; `docs/decisions/app-and-console/planning-closes-itself.md`).
 *
 * A project's lifecycle has a planning row (id `fields`), done when priority, estimate and builder are in `about.md`.
 * The asks are made from the sheet alone (`packages/projects/object/lifecycleAsks.js`), so until somebody ticked that row by hand
 * its owner went on being asked for facts already written down. After a tool saves `about.md` or `lifecycle.csv`, or
 * the app saves `about.md` and typing has paused, the row is set to `done` here when every rule below holds.
 *
 * It writes the planning row and no other, and never the `approved` column. The write is an ordinary `write_note` rows
 * change by the saver's own session, on the sheet version that was read: every check a tool's save makes holds, and the
 * hand-over that clears the old ask and opens the next is the one every sheet save makes. If the sheet moved on, nothing
 * is written and that later save has its own turn.
 *
 * Off unless `CONTEXT_PLANNING_CLOSES = "on"`. Each row left open logs a short reason code, never a path or a word of
 * either file. Nothing here can fail or slow the save it follows.
 */

import { sessionNotes } from "../apps/sessionNotes.js";
import { normalizePath } from "../../../../packages/shared/src/texContract/notePath.cjs";
import { currentSteps, LIFECYCLE_FILE, lifecycleSteps, plainName, projectOfLifecycle } from "../../../../packages/projects/object/lifecycleAsks.js";
import { closePlanning, planningFactsReady, samePlanningFacts } from "./lifecycleOnCreate.js";
import { projectRootsOf } from "./projectIds.js";

const ABOUT_FILE = "about.md";
/** What the sheet's history says of a save its author did not make by hand. */
const SUMMARY = "Context closed the planning step";
/** The step's facts and rules are the app's. How a sheet and its names are read is the host's, as for its asks. */
const reader = { lifecycleSteps, currentSteps, plainName };

/** Whether the switch is on for this deployment. */
export const planningClosesOn = (env) => env?.CONTEXT_PLANNING_CLOSES === "on";

function said(store, fields) {
  try {
    console.log(JSON.stringify({ event: "planning_close", workspace: store?.actor?.workspaceId ?? null, ...fields }));
  } catch {
    // Saying it never fails the work.
  }
}

/** The project folder `path` is the front note or lifecycle sheet of, or null. */
function folderOf(path) {
  const at = typeof path === "string" ? path.lastIndexOf("/") : -1;
  return at > 0 && [ABOUT_FILE, LIFECYCLE_FILE].includes(path.slice(at + 1)) ? path.slice(0, at) : null;
}

/**
 * Close the planning row of the project in `folder` if the app's every rule holds (`packages/projects/planningClose.js`).
 * `stillCurrent(text)` false means a later save changed the facts and has its own turn.
 */
async function closeIn(store, notes, folder, { by, isOn = async () => true, stillCurrent = () => true, now = Date.now }) {
  const about = `${folder}/${ABOUT_FILE}`;
  const path = `${folder}/${LIFECYCLE_FILE}`;
  const outcome = await closePlanning(about, {
    isProject: async () => projectOfLifecycle(path, await projectRootsOf(store)) !== null,
    readSheet: () => notes.read(path),
    readNote: () => notes.read(about),
    reader,
    isOn,
    stillCurrent,
    now,
    save: async (rows, etag) => {
      const { saved, conflict } = await notes.save({ path, rows, etag, summary: SUMMARY });
      return saved ? "closed" : conflict ? "changed" : "refused";
    },
  }).catch(() => "error");
  if (outcome !== "nothing") said(store, outcome === "closed" ? { by, outcome } : { by, outcome: "open", reason: outcome });
  return outcome;
}

/** The saver's own notes, or null where it may not run at all: the switch is off, or this is a Lab test chat. */
function saversNotes(store, session, callTool) {
  if (!planningClosesOn(store?.env)) return null;
  const notes = sessionNotes(store, session, callTool, { closesPlanning: true });
  return notes.test ? null : notes;
}

/** `write_note` calls that change no text of the note or sheet at `path`. */
const NOT_A_SAVE = ["comment", "mail", "site", "upload"];

/**
 * After a tool call (`tools/session.js`): a `write_note` that saved a project's `about.md` or `lifecycle.csv`. Behind
 * the answer where the host allows it. `callTool` is `callToolForSession`; its own save here is marked `closesPlanning`,
 * so it never sets this off again.
 */
export async function closePlanningAfterTool(store, session, { name, args, result, options = {}, isOn }, callTool) {
  if (name !== "write_note" || !result || result.isError || options.closesPlanning === true) return;
  if (NOT_A_SAVE.some((key) => args?.[key] !== undefined)) return;
  const folder = folderOf(normalizePath(args?.path));
  const notes = folder === null ? null : saversNotes(store, session, callTool);
  if (notes === null) return;
  const work = closeIn(store, notes, folder, { by: "tool", isOn });
  if (!notes.later(work)) await work;
}

/**
 * After the app saves a note (`live/collaborationRoute.js`, `live/noteWriteRoute.js`): a project's `about.md`, once
 * typing has paused. `text` is the note as that save left it; when one of the three facts was typed over since, the save
 * that did it has its own turn. Nothing else counts as typing on: a comment, or the id, owner and dates Context itself
 * adds, change the note in the same pause and start no run of their own.
 * Returns the work's promise, for tests; null when there is nothing to do.
 */
export function closePlanningAfterAppSave(store, session, path, text, callTool, { quietMs, isOn } = {}) {
  if (typeof text !== "string" || !path.endsWith(`/${ABOUT_FILE}`)) return null;
  // Most saves of a project's note leave a fact out or are no project at all: those never wait or read.
  if (!planningFactsReady(text)) return null;
  const notes = saversNotes(store, session, callTool);
  if (notes === null) return null;
  const stillCurrent = (now) => samePlanningFacts(now, text);
  const work = new Promise((resolve) => setTimeout(resolve, quietMs ?? notes.quiet)).then(() =>
    closeIn(store, notes, folderOf(path), { by: "app", isOn, stillCurrent }),
  );
  notes.later(work);
  return work;
}

/**
 * The planning step closes itself once the project note has the facts (@supa projects/planning-step-closes-itself,
 * SUPA-357; `docs/decisions/app-and-console/planning-closes-itself.md`).
 *
 * A project's lifecycle has a planning row (id `fields`), done when priority, estimate and builder are in `about.md`.
 * The asks are made from the sheet alone (`workspaceStore/lifecycleAsks.js`), so until somebody ticked that row by hand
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

import { sandboxGateOf } from "../labSandbox/policy.js";
import { noteProperties } from "../lists/properties.js";
import { DATE_QUIET_MS } from "../notes/dateStamp.js";
import { normalizePath } from "../notes/paths.js";
import { parseSheet } from "../sheets/csv.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { currentSteps, LIFECYCLE_FILE, lifecycleSteps, plainName, projectOfLifecycle } from "../workspaceStore/lifecycleAsks.js";
import { projectRootsOf } from "./projectIds.js";

const ABOUT_FILE = "about.md";
const PLANNING = "fields";
const CODE = "code";
/** What the sheet's history says of a save its author did not make by hand. */
const SUMMARY = "Context closed the planning step";
const CLOSED = new Set(["done", "skipped", "historical"]);

/** Whether the switch is on for this deployment. */
export const planningClosesOn = (env) => env?.CONTEXT_PLANNING_CLOSES === "on";

/**
 * A cell or property that says nobody has decided yet, whatever follows it: "unassigned", "none", "TBD (ask Ada)".
 * Whole words only, so a builder named Nonesuch is a builder.
 */
const PLACEHOLDER = /^(?:[-–—?]|(?:unassigned|none|nobody|tbd|tbc|to\s+be|pending|n\/a)(?![\p{L}\p{N}_]))/iu;
const isMissing = (words) => words === "" || PLACEHOLDER.test(words.replace(/^[\s([{"'*_]+/, ""));

const wordsOf = (value) => (Array.isArray(value) ? value.join(", ") : String(value ?? "")).trim();

/** A name to compare by: capitals, hyphens, a leading "@" and a note in brackets at the end don't count. */
const nameKey = (name) => plainName(name).toLowerCase().replace(/[-\s]+/g, " ").trim();
const names = (cell, builder) => cell.split(";").some((each) => nameKey(each) !== "" && nameKey(each) === nameKey(builder));

/** The first fact `about.md` lacks (`priority`, `estimate` or `builder`), or null. */
function missingFact(properties) {
  if (!/^p[0-4]$/i.test(wordsOf(properties.priority))) return "priority";
  if (isMissing(wordsOf(properties.estimate))) return "estimate";
  if (isMissing(wordsOf(properties.builder))) return "builder";
  return null;
}

/**
 * What the sheet alone says of its planning row: `{closed: true}` when there is none or it is closed already,
 * `{reason}` when a rule holds it open, else `{row, steps, column}` with the row's own cells.
 */
function planningRow(csv) {
  const sheet = parseSheet(csv);
  if (sheet.tooLarge || sheet.errors.length > 0) return { reason: "sheet" };
  const column = (name) => sheet.columns.find((each) => each.name.trim().toLowerCase() === name) ?? null;
  const cell = (row, name) => String(row[column(name)?.name] ?? "").trim();
  if (column("id") === null || column("state") === null) return { closed: true };
  const rows = sheet.rows.filter((row) => cell(row, "id") === PLANNING);
  if (rows.length === 0) return { closed: true };
  if (rows.length > 1) return { reason: "sheet" };
  const steps = lifecycleSteps(csv);
  const step = steps.find((each) => each.id === PLANNING);
  if (step === undefined) return { reason: "sheet" };
  if (CLOSED.has(step.state)) return { closed: true };
  if (!["priority", "estimate", "builder"].every((fact) => new RegExp(`\\b${fact}\\b`, "i").test(step.doneWhen))) return { reason: "rule" };
  // The cell as written: the shared reader takes any word it doesn't know, "blocked (waiting on Ada)" too, for waiting.
  if (!/^(waiting|active)$/i.test(cell(rows[0], "state"))) return { reason: "state" };
  if (step.waitingOn !== "") return { reason: "waiting_on" };
  if (step.approvers.length > 0 || step.selfReview.length > 0) return { reason: "approvers" };
  if (!currentSteps(steps).includes(step)) return { reason: "not_current" };
  return { row: rows[0], steps, column };
}

/**
 * Whether the steps after planning already belong to `builder`: the code row, and each UX and QA row the builder runs
 * itself. Otherwise the next ask would go to whoever the sheet named before. Null, or the reason they don't.
 */
function ownersProblem(steps, builder) {
  const code = steps.filter((step) => step.id === CODE);
  if (code.length !== 1) return "code_row";
  const theirs = (step) => names(step.owner, builder) && (step.builder === "" || names(step.builder, builder));
  if (!theirs(code[0])) return "code_owner";
  const checks = steps.filter((step) => (step.type === "verification" || /^(ux|qa)$/i.test(step.id)) && /^builder['’]s\b/i.test(step.doneWhen));
  return checks.every(theirs) ? null : "check_owner";
}

/** The planning row's new cells: `done`, by Context, now, linked to `about` after whatever its link already held. */
function closingChange({ row, column }, about, now) {
  const at = new Date(now).toISOString();
  const was = String(row[column("link")?.name] ?? "").trim();
  return {
    update: {
      match: { [column("id").name]: row[column("id").name] },
      set: {
        [column("state").name]: "done",
        by: "Context",
        at: column("at")?.type === "date" ? at.slice(0, 10) : at,
        link: was === "" || was === about ? about : `${was}\n${about}`,
      },
    },
  };
}

/** `{text, etag}` of a note or sheet this session may read, or null. */
async function readAs(store, session, path) {
  const read = await readNoteForGateway(store, session.scope, path);
  const etag = /^etag: (\S+)/m.exec(read?.content?.[0]?.text ?? "")?.[1];
  if (read?.isError || read?.opened?.path !== path || typeof read.opened.text !== "string" || !etag) return null;
  return { text: read.opened.text, etag };
}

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
 * Close the planning row of the project in `folder` if every rule holds. The sheet is read first and `about.md` after
 * it, just before the write. `stillCurrent(text)` false means a later save changed the facts and has its own turn.
 * Answers `closed`, `nothing` (no open planning row here) or the reason the row was left open.
 */
async function closePlanning(store, session, folder, { by, callTool, isOn = async () => true, stillCurrent = () => true, now = Date.now }) {
  const about = `${folder}/${ABOUT_FILE}`;
  const path = `${folder}/${LIFECYCLE_FILE}`;
  const outcome = await (async () => {
    try {
      if (projectOfLifecycle(path, await projectRootsOf(store)) === null) return "nothing";
      const sheet = await readAs(store, session, path);
      if (sheet === null) return "nothing";
      const planning = planningRow(sheet.text);
      if (planning.closed) return "nothing";
      if (planning.reason) return planning.reason;
      const note = await readAs(store, session, about);
      if (note === null) return "no_note";
      if (!stillCurrent(note.text)) return "typing";
      const properties = noteProperties(note.text);
      const problem = missingFact(properties) ?? ownersProblem(planning.steps, wordsOf(properties.builder));
      if (problem !== null) return problem;
      if (!(await isOn())) return "app_off";
      const saved = await callTool(
        { name: "write_note", arguments: { path, rows: closingChange(planning, about, now()), expected_etag: sheet.etag, summary: SUMMARY } },
        store,
        session,
        { legacy: true, closesPlanning: true },
      );
      if (!saved?.isError) return "closed";
      return /^conflict:/i.test(saved.content?.[0]?.text ?? "") ? "changed" : "refused";
    } catch {
      return "error";
    }
  })();
  if (outcome !== "nothing") said(store, outcome === "closed" ? { by, outcome } : { by, outcome: "open", reason: outcome });
  return outcome;
}

/** Whether this store and session may run it at all: the switch is on, and this is no Lab test chat. */
const runsHere = (store, session) => planningClosesOn(store?.env) && !session?.labSandbox && sandboxGateOf(store.env) === null;

function behind(store, work) {
  if (typeof store.defer !== "function") return false;
  try {
    store.defer(work);
  } catch {
    // A host that refuses waitUntil still has the work running.
  }
  return true;
}

/** `write_note` calls that change no text of the note or sheet at `path`. */
const NOT_A_SAVE = ["comment", "mail", "site", "upload"];

/**
 * After a tool call (`tools/session.js`): a `write_note` that saved a project's `about.md` or `lifecycle.csv`. Behind
 * the answer where the host allows it. `callTool` is `callToolForSession`; its own save here is marked `closesPlanning`,
 * so it never sets this off again.
 */
export async function closePlanningAfterTool(store, session, { name, args, result, options = {}, isOn }, callTool) {
  if (name !== "write_note" || !result || result.isError || options.closesPlanning === true || !runsHere(store, session)) return;
  if (NOT_A_SAVE.some((key) => args?.[key] !== undefined)) return;
  const folder = folderOf(normalizePath(args?.path));
  if (folder === null) return;
  const work = closePlanning(store, session, folder, { by: "tool", callTool, isOn });
  if (!behind(store, work)) await work;
}

/** The three facts as one value to compare. */
const factsOf = (text) => {
  const { priority, estimate, builder } = noteProperties(text);
  return JSON.stringify([priority, estimate, builder].map(wordsOf));
};

/**
 * After the app saves a note (`live/collaborationRoute.js`, `live/noteWriteRoute.js`): a project's `about.md`, once
 * typing has paused. `text` is the note as that save left it; when one of the three facts was typed over since, the save
 * that did it has its own turn. Nothing else counts as typing on: a comment, or the id, owner and dates Context itself
 * adds, change the note in the same pause and start no run of their own.
 * Returns the work's promise, for tests; null when there is nothing to do.
 */
export function closePlanningAfterAppSave(store, session, path, text, callTool, { quietMs = DATE_QUIET_MS, isOn } = {}) {
  if (typeof text !== "string" || !path.endsWith(`/${ABOUT_FILE}`) || !runsHere(store, session)) return null;
  // Most saves of a project's note leave a fact out or are no project at all: those never wait or read.
  if (missingFact(noteProperties(text)) !== null) return null;
  const stillCurrent = (now) => factsOf(now) === factsOf(text);
  const work = new Promise((resolve) => setTimeout(resolve, quietMs)).then(() =>
    closePlanning(store, session, folderOf(path), { by: "app", callTool, isOn, stillCurrent }),
  );
  behind(store, work);
  return work;
}

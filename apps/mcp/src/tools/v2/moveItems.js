/**
 * `move_note` (`manage` action `move`): one move for notes and folders, one or many, in one call.
 *
 * Asked for by Dev on 2026-12-13, after Tex archived 29 finished project folders with 29 `move_folder` calls, one
 * model step each, and took two and a half minutes; and "why not one unified tool, move folders and notes, and
 * whatever in one go". `move_many` (notes only) and `move_folder` (one folder) stay as they were for clients that
 * learned them; `move` takes either a single `{ source, destination }`, a note or a folder, or a list under `moves`.
 * One note moved for real is `move_note` itself, untouched; this file takes a list, a folder or a dry run.
 *
 * It is not a second way to move anything: each item is handed back to `callToolForSession` as the ordinary call a
 * client would have made for it, `move_folder` for a folder and `move_notes` (or `move_note`) for the notes, so routing,
 * the scope gate, argument validation, the egress and widening gates, the bots-folder and built-in-folder refusals,
 * audit and activity see ordinary moves and decide them exactly as they would have. Nothing here decides access.
 *
 * A list is checked whole first (the notes as one `move_notes` dry run, each folder as a `move_folder` dry run); if
 * any item cannot move, nothing moves and the answer names each refusal. Then the notes move as one all-or-none
 * batch, and the folders one at a time, in order, never together: two moves that rewrite links in one note must not
 * race. A folder that fails after the check is reported beside the items that moved, which stay moved (each is its
 * own undoable move). A call that runs long stops starting folder moves and marks the rest NOT_STARTED.
 */

import { toolError } from "../results.js";
import { logCallFailure } from "../../mcp/publicError.js";
import { outcomeOf } from "../../mcp/outcome.js";
import { isNotePath } from "../../../../../packages/shared/src/texShared/fileKinds.cjs";

/** The most items one call moves: `move_many`'s limit. */
export const MOVE_ITEMS_MAX = 100;

/** Folder checks in flight at once: a dry run changes nothing, so a few run together. */
export const MOVE_CHECK_CONCURRENCY = 8;

/** How long one call keeps starting folder moves (`saveMany.js` `SAVE_MANY_BUDGET_MS`, the same reason). */
export const MOVE_ITEMS_BUDGET_MS = 20_000;

/**
 * The folders of a list moved in one workspace-object transaction, all or nothing (`ws.write.moveMany`, SUPA-220):
 * never listed and never a client's to call; only `callToolForSession`'s own fan-out reaches it, after every folder's
 * dry run passed every gate a real move meets. Its answer says `batched: false` when the object did not take the list,
 * and the folders then move one at a time as before.
 */
export const FOLDER_BATCH_TOOL = "move_folders";

/**
 * Whether a `move_note` call is fanned out here rather than run as itself: a list, a folder, or a dry run (which
 * `move_note` has none of). One note moved for real, also between workspaces, stays the one call it always was.
 */
export function fansOut(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  if (args.moves !== undefined || args.dry_run === true || args.kind === "folder") return true;
  return typeof args.source === "string" && kindOfItem(args) !== "note" && kindOfItem(args) !== "file";
}

/** What a single move may carry, as `move_note` and `move_folder` take it; `kind` says which when a name cannot. */
const SINGLE_FIELDS = new Set(["source", "destination", "kind", "expected_source_etag", "source_context", "destination_context", "dry_run"]);
/** What one entry of a list may carry: a move inside this workspace. */
const ENTRY_FIELDS = new Set(["source", "destination", "kind", "expected_source_etag"]);

const trimmed = (path) => path.trim().replace(/^\/+/, "").replace(/\/+$/, "");
const within = (path, folder) => path === folder || path.startsWith(`${folder}/`);

/** What an item is, as `kind` says, or else its name: a note, another file (its last part has an extension), or a folder. */
function kindOfItem(move) {
  if (move.kind === "folder" || move.kind === "note") return move.kind;
  const source = trimmed(move.source);
  if (isNotePath(source)) return "note";
  return source.split("/").at(-1).includes(".") ? "file" : "folder";
}
const isFolder = (move) => kindOfItem(move) === "folder";

/** The refusal for a malformed single move, or null. */
function singleRefusal(args) {
  const extra = Object.keys(args).find((key) => !SINGLE_FIELDS.has(key));
  if (extra !== undefined) return `move takes source, destination, kind, expected_source_etag, source_context, destination_context and dry_run, or moves: a list; not ${JSON.stringify(extra.slice(0, 40))}`;
  if (typeof args.source !== "string" || trimmed(args.source) === "") return "move needs args.source (a note or folder) and args.destination, or args.moves: a list of them";
  if (typeof args.destination !== "string" || trimmed(args.destination) === "") return "move needs args.destination";
  if (args.kind !== undefined && args.kind !== "note" && args.kind !== "folder") return 'kind is "note" or "folder"';
  if (isFolder(args) && (args.source_context !== undefined || args.destination_context !== undefined)) {
    return "a folder moves inside one workspace: pass context to say which, not source_context or destination_context";
  }
  return null;
}

/** The refusal for a malformed list, or null. */
export function moveListRefusal(moves) {
  if (!Array.isArray(moves) || moves.length === 0) return "move needs args.moves: a list of { source, destination }, each a note or a folder";
  if (moves.length > MOVE_ITEMS_MAX) return `move moves at most ${MOVE_ITEMS_MAX} notes and folders at a time; split the list`;
  const named = [];
  for (const [index, move] of moves.entries()) {
    if (!move || typeof move !== "object" || Array.isArray(move)) return `moves[${index}] has to be an object`;
    const extra = Object.keys(move).find((key) => !ENTRY_FIELDS.has(key));
    if (extra !== undefined) return `moves[${index}] takes only source, destination, kind and expected_source_etag, not ${JSON.stringify(extra.slice(0, 40))}; move between workspaces one item per call`;
    if (typeof move.source !== "string" || trimmed(move.source) === "") return `moves[${index}] needs a source`;
    if (typeof move.destination !== "string" || trimmed(move.destination) === "") return `moves[${index}] needs a destination`;
    if (move.kind !== undefined && move.kind !== "note" && move.kind !== "folder") return `moves[${index}].kind is "note" or "folder"`;
    if (move.expected_source_etag !== undefined && typeof move.expected_source_etag !== "string") return `moves[${index}].expected_source_etag has to be a string`;
    // `move_notes`, which carries a list's notes, takes Markdown notes only.
    if (kindOfItem(move) === "file") return `moves[${index}] ${move.source} is a file, not a note or folder; move it on its own (source and destination, no list)`;
    named.push({ path: trimmed(move.source), index, as: "source" }, { path: trimmed(move.destination), index, as: "destination" });
  }
  // The list is checked against the tree as it is now, so one move may not change what another names: nothing twice,
  // nothing inside another item's source or destination. Otherwise the check would pass a list the moves then break.
  for (const a of named) {
    for (const b of named) {
      if (a.index === b.index) continue;
      if (within(a.path, b.path)) {
        return `moves[${a.index}] ${a.as} ${a.path} overlaps moves[${b.index}] ${b.as} ${b.path}; list each thing once, or move those in separate calls`;
      }
    }
  }
  return null;
}

const firstLine = (result) => {
  const text = typeof result?.content?.[0]?.text === "string" ? result.content[0].text : "";
  return (text.split("\n").find((part) => part.trim() !== "") ?? "").slice(0, 200);
};

/** One item's answer as one line: `outcome: {...}`, with its paths, and the refusal's first line where refused. */
function lineOf(move, result, extra = {}) {
  const outcome = result?.isError ? { applied: false, error: outcomeOf("move_folder", result)?.error ?? "FAILED" } : { applied: true };
  const line = { ...outcome, kind: kindOfItem(move), source: move.source, destination: move.destination, ...extra };
  if (result?.isError) line.message = firstLine(result);
  return `outcome: ${JSON.stringify(line)}`;
}

const NOTHING_MOVED = "nothing was moved: ";

/** Whether this list's notes, moved before its folders in a transaction of their own, moved. */
const notesMoved = (noteIndexes, results) => noteIndexes.length > 0 && results[noteIndexes[0]] !== undefined && !results[noteIndexes[0]].isError;

/**
 * The folder lines' answer when the folder batch was refused or unconfirmed. A mixed list is two transactions, notes
 * then folders, so when the notes already moved, "nothing was moved" would be false on every folder line: it says the
 * folders did not move and the notes did (Bug Basher's QA, t_o45j).
 */
function folderBatchRefusal(batch, afterNotes) {
  if (!afterNotes) return batch;
  const text = (batch.content ?? []).map((part) => part?.text ?? "").join("\n");
  const worded = text.startsWith(NOTHING_MOVED)
    ? `no folder was moved, but this list's notes were: ${text.slice(NOTHING_MOVED.length)}`
    : `this list's notes moved; its folders: ${text}`;
  return { ...batch, content: [{ type: "text", text: worded }], isError: true };
}

/** Runs `run(index)` over `count` entries, `width` at a time. */
async function inParallel(count, width, run) {
  let next = 0;
  const worker = async () => {
    while (next < count) {
      const index = next;
      next += 1;
      await run(index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, count) }, worker));
}

/** Each note's etag, by its source, as a `move_notes` dry run lists them (`- <source> (etag <etag>) → ...`). */
function etagsFromPlan(result) {
  const etags = new Map();
  const text = (result?.content ?? []).map((part) => part?.text ?? "").join("\n");
  for (const match of text.matchAll(/^- (.+?) \(etag (\S+)\) → /gm)) etags.set(match[1], match[2]);
  return etags;
}

/**
 * Move what `args` names, each through `run(tool, toolArguments)`: an ordinary `move_note`, `move_notes` or
 * `move_folder` call → its answer. A single move is handed on as the one call it stands for; a list is checked, then moved.
 *
 * @param {{moves?: unknown, dry_run?: boolean, source?: string, destination?: string}} args
 * @param {(tool: "move_note" | "move_notes" | "move_folder" | "move_folders", toolArguments: object) => Promise<object>} run
 */
export async function moveItems(args, run, { budgetMs = MOVE_ITEMS_BUDGET_MS, now = Date.now } = {}) {
  const safely = async (action, actionArguments) => {
    try {
      return await run(action, actionArguments);
    } catch (error) {
      return toolError(`could not move that right now (error ${logCallFailure(error, { method: "tools/call", tool: action })})`);
    }
  };

  if (args?.moves === undefined) {
    const refused = singleRefusal(args ?? {});
    if (refused) return toolError(refused);
    const { kind, ...rest } = args;
    if (isFolder(args)) {
      const { expected_source_etag: _etag, ...folder } = rest;
      return await safely("move_folder", folder);
    }
    // One between workspaces is checked by the move itself (`moves/acrossComputer.js`): `move_notes` knows one workspace.
    if (rest.dry_run === true && (rest.source_context !== undefined || rest.destination_context !== undefined)) return await safely("move_note", rest);
    if (rest.dry_run === true) {
      // A note's dry run is `move_notes`': `move_note` has none.
      return await safely("move_notes", { moves: [{ source: rest.source, destination: rest.destination }], dry_run: true });
    }
    const { dry_run: _dry, ...note } = rest;
    return await safely("move_note", note);
  }

  if (Object.keys(args).some((key) => key !== "moves" && key !== "dry_run")) {
    return toolError("move takes either moves: a list, or one source and destination, not both");
  }
  const moves = args.moves;
  const refused = moveListRefusal(moves);
  if (refused) return toolError(refused);
  const dryRun = args.dry_run === true;
  const noteIndexes = moves.flatMap((move, index) => (isFolder(move) ? [] : [index]));
  const folderIndexes = moves.flatMap((move, index) => (isFolder(move) ? [index] : []));

  // Everything checked before anything moves: one refusal and nothing changes.
  const checks = new Array(moves.length);
  let notePlan = null;
  if (noteIndexes.length > 0) {
    notePlan = await safely("move_notes", { moves: noteIndexes.map((index) => ({ source: moves[index].source, destination: moves[index].destination })), dry_run: true });
    // `move_notes` answers for its batch as a whole; each note shares that answer.
    for (const index of noteIndexes) checks[index] = notePlan;
  }
  await inParallel(folderIndexes.length, MOVE_CHECK_CONCURRENCY, async (at) => {
    const index = folderIndexes[at];
    checks[index] = await safely("move_folder", { source: moves[index].source, destination: moves[index].destination, dry_run: true });
  });
  // Something in the list would open to somebody new: said whole, once each, before anything moves.
  const asks = [...new Set(checks.filter((result) => result?.asksPerson === true).map((result) => result.content[0].text))];
  const refusals = checks.filter((result) => result?.isError).length;
  if (asks.length > 0 && checks.every((result) => !result?.isError || result.asksPerson === true)) {
    return { ...toolError(`nothing moved\n${asks.join("\n")}`), ownOutcome: { applied: false, moved: 0, refused: refusals } };
  }
  if (refusals > 0 || dryRun) {
    const head = refusals > 0
      ? `nothing moved: ${refusals} of ${moves.length} items cannot move as asked; fix or drop those and send the list again`
      : `all ${moves.length} items can move (dry run; nothing changed)`;
    const lines = moves.map((move, index) => (checks[index]?.isError ? lineOf(move, checks[index]) : lineOf(move, {}, { applied: false, checked: true })));
    const outcome = { applied: false, moved: 0, refused: refusals, ...(refusals === 0 ? { dry_run: true } : {}) };
    return { content: [{ type: "text", text: `${head}\n${lines.join("\n")}` }], ...(refusals > 0 ? { isError: true } : {}), ownOutcome: outcome };
  }

  const results = new Array(moves.length);
  // The notes as one all-or-none batch, each at the etag the person gave, or else the one the check just read.
  if (noteIndexes.length > 0) {
    const etags = etagsFromPlan(notePlan);
    const batch = noteIndexes.map((index) => {
      const move = moves[index];
      const etag = move.expected_source_etag ?? etags.get(trimmed(move.source));
      return { source: move.source, destination: move.destination, ...(etag === undefined ? {} : { expected_source_etag: etag }) };
    });
    const moved = await safely("move_notes", { moves: batch });
    for (const index of noteIndexes) results[index] = moved;
  }
  // Then the folders: all of them in one object transaction where the workspace's object takes the list (SUPA-220),
  // else in order, one at a time.
  if (folderIndexes.length > 1) {
    const batch = await safely(FOLDER_BATCH_TOOL, { moves: folderIndexes.map((index) => ({ source: moves[index].source, destination: moves[index].destination })) });
    if (batch?.batched !== false) {
      const refused = batch?.isError ? folderBatchRefusal(batch, notesMoved(noteIndexes, results)) : null;
      for (const index of folderIndexes) {
        results[index] = refused ?? { content: [{ type: "text", text: `moved folder: ${moves[index].source} → ${moves[index].destination}` }] };
      }
    }
  }
  const started = now();
  for (const index of folderIndexes) {
    if (results[index] !== undefined) continue;
    if (now() - started >= budgetMs) break;
    results[index] = await safely("move_folder", { source: moves[index].source, destination: moves[index].destination });
  }
  const moved = results.filter((result) => result !== undefined && !result.isError).length;
  const lines = moves.map((move, index) =>
    results[index] === undefined
      ? lineOf(move, {}, { applied: false, error: "NOT_STARTED", message: "not moved: this call ran out of time before it; send it again" })
      : lineOf(move, results[index]),
  );
  const text = `${moved} of ${moves.length} items moved\n${lines.join("\n")}`;
  const outcome = { applied: moved > 0, moved, failed: moves.length - moved };
  return moved === 0 ? { content: [{ type: "text", text }], isError: true, ownOutcome: outcome } : { content: [{ type: "text", text }], ownOutcome: outcome };
}

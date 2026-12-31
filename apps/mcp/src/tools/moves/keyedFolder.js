/**
 * `move_folder` in a workspace whose notes are kept by id (`docs/decisions/storage-and-credentials/notes-by-id.md`).
 *
 * A note's bytes live at its id key and its name is a row in the workspace's object, so a folder moves as a row change
 * there: every row beneath it goes with it, each note keeping its id, its bytes and its access, and the nested folders
 * their shape (`keyedMoves.js`). Nothing is copied, flattened or left behind.
 *
 * A dry run answers from the tree (`tree/served.js`) with the same checks the move makes. The move itself is never made
 * the old way: where the object cannot be asked, nothing moves.
 */

import { canSee, effectiveVisibility, hasOverride, isPlumbing, narrowerVisibility, visibilityOf } from "../../privacy/engine.js";
import { listAllKeys } from "../../notes/storage.js";
import { servedListingStore, TreeUnavailable } from "../../tree/served.js";
import { nameTwinRefusal, protectedFolderRefusal } from "../../tree/twins.js";
import { destinationRefusal } from "./destination.js";
import { startKeyedFolderMove } from "./keyedMoves.js";
import { phase } from "../../mcp/phase.js";
import { isMainFolder, topLevelRole } from "../../../../../packages/shared/src/folderRoles.cjs";
import { objectServesMoves, startObjectMoveBatch } from "./objectMove.js";
import { toolError, toolText, writePermissionError } from "../results.js";

/**
 * One of the five main folders moves in a keyed workspace as it does in the app (owner, 2026-10-18: "renamed, moved
 * and nested like any folder"; `folderRoles.cjs`), keeping its job on its row (`workspaceStore/treeOps.js`), so every
 * reader finds it by job wherever it goes. Archiving or trashing one stays refused, as in the app's menu
 * (`menuBuiltIn.ts` `builtInLocks`). Tex's, the data folder's and the Inbox's own folders stay where they are.
 */
function mainFolderMayMove(source, destination) {
  if (source.includes("/") || !isMainFolder(source) || topLevelRole(source) === "archive") return false;
  const top = destination.split("/")[0];
  return top !== "" && !top.startsWith(".") && topLevelRole(top) !== "archive";
}

/** What the control plane says when the folder holds something this caller cannot see (`rowMoveStart.ts`). */
const NOT_IN_ONE_STEP = "conflict: That folder cannot move in one step.";

export async function toolMoveKeyedFolder(store, scope, rules, overrides, source, destination, dryRun, wholeFolder = false) {
  // The same two checks a move the old way makes first, asked of the tree (`tree/twins.js`).
  const locked = await phase(store, "move_locked", () => protectedFolderRefusal(store, scope, rules, overrides, source));
  if (locked && !mainFolderMayMove(source, destination)) return toolError(locked);
  // The object judges the names it moves to itself (`workspaceStore/moveDecisions.js`), so only a dry run asks here.
  if (!dryRun) return await startKeyedFolderMove(store, scope, source, destination, { rules, overrides }, { wholeFolder });
  const twin = await phase(store, "move_twins", () => nameTwinRefusal(store, scope, rules, overrides, destination, { kind: "folder", ignore: source }));
  return twin ? toolError(twin) : await keyedFolderPreflight(store, scope, rules, overrides, source, destination, wholeFolder);
}

/** The move as the tree has it now: every note and file under `source`, where each lands, and what it may be seen as. */
async function keyedFolderPreflight(store, scope, rules, overrides, source, destination, wholeFolder = false) {
  const sourcePrefix = `${source}/`;
  let listed;
  try {
    listed = (await listAllKeys(servedListingStore(store), sourcePrefix)).filter(({ key }) => !isPlumbing(key));
  } catch (error) {
    if (error instanceof TreeUnavailable) return toolError(error.message);
    throw error;
  }
  const visible = listed.filter(({ key }) => canSee(key, scope, rules, overrides));
  // A folder holding nothing this caller can see is "not found", as one that was never there.
  if (!visible.length) return toolError("not found");
  // A row move takes the whole folder, so one holding anything this caller cannot see is refused as the
  // control plane refuses it, in the same words, which name nothing of what is hidden. With whole-folder moves the
  // hidden objects travel with the folder, and the trial run counts and names only what the caller can see.
  if (!wholeFolder && visible.length !== listed.length) return toolError(NOT_IN_ONE_STEP);

  const moves = visible.map(({ key }) => {
    const to = `${destination}/${key.slice(sourcePrefix.length)}`;
    // The narrower of the two, as the move carries it: a folder move never widens a note inside it.
    const visibility = narrowerVisibility(effectiveVisibility(key, rules, overrides), visibilityOf(to, rules));
    return { source: key, destination: to, visibility };
  });
  if (scope !== "private" && moves.some(({ destination: to }) => visibilityOf(to, rules) !== "team")) {
    return writePermissionError("folder move destination");
  }
  if (scope === "team" && moves.some(({ destination: to }) => hasOverride(overrides, to))) {
    return writePermissionError("folder move destination");
  }
  const taken = await destinationRefusal(store, moves.map((move) => move.destination));
  if (taken) return taken;

  const notes = moves.filter((move) => move.source.endsWith(".md")).length;
  const folders = new Set(moves.map((move) => move.destination.slice(0, move.destination.lastIndexOf("/"))));
  return toolText(
    `preflight ok: folder ${source}/ → ${destination}/ (${moves.length} objects: ${notes} notes in ${folders.size} folders)\n` +
      "apply moves every note as itself: the same note ids, content and sharing, every nested folder kept, nothing copied; " +
      "links to and from the moved notes are updated\n" +
      moves.map((move) => `- ${move.source} → ${move.destination} [${move.visibility}]`).join("\n"),
  );
}

/** The answer (a fresh one: the gateway rewrites an answer's etags in place) that sends a folder list back to be moved one at a time (`moveItems.js` `FOLDER_BATCH_TOOL`). */
const notBatched = () => ({ content: [{ type: "text", text: "not batched: move the folders one at a time" }], batched: false });

/**
 * A list of folders moved in the workspace's object in one transaction, all or nothing (SUPA-220). Reached only from
 * `moveItems.js` after each folder's `move_folder` dry run passed (the protected-folder, twin, destination and bots
 * checks, and every gate in `callToolForSession`); the object judges each move again as the caller, in the same
 * transaction that makes it. Anything the object does not take answers `batched: false`, and nothing moved.
 */
export async function toolMoveFolderBatch(store, scope, rules, overrides, moves, wholeFolder = false) {
  if (!Array.isArray(moves) || moves.length === 0 || !objectServesMoves(store)) return notBatched();
  const items = moves.map((move) => ({ source: normalized(move?.source), destination: normalized(move?.destination) }));
  if (items.some((item) => item.source === "" || item.destination === "")) return notBatched();
  const batch = await startObjectMoveBatch(store, scope, items, { kind: "folder", action: "move_folder", privacy: { rules, overrides }, wholeFolder });
  if (batch === null) return notBatched();
  if (batch.isError === true) return batch;
  return toolText(`moved folders: ${batch.pairs.length}\n` + batch.pairs.map((pair) => `- ${pair.from}/ → ${pair.to}/`).join("\n"));
}

const normalized = (path) => (typeof path === "string" ? path.trim().replace(/^\/+/, "").replace(/\/+$/, "") : "");

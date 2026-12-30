/**
 * A move that would open something to people who can't open it now, as the sharing gate asks about it
 * (`tools/session.js` `judgedGate`). The app shows its person a notice before such a move; an AI client's person is
 * told in the chat, by name, and the move runs once their words cover it.
 *
 * Who it is comes from the control plane (`lib/nodes/opening.ts`, the app's own answer), asked only for a move that
 * could open anything: one that stays under the setting it is under isn't. A note with a setting of its own is asked
 * about too, because the rows there say whether it keeps it.
 *
 * It is told in the app's own sentence (`openingWords.cjs`). A move that will be refused is refused here, before anybody
 * is asked to agree to it, and before any of a list has moved.
 *
 * In a group chat the others there may not be able to see either folder or who is on its list, so none is named.
 *
 * The names are other people's own text, so the judge is never shown one: it reads how many there are. The asking
 * model gets them in the refusal, each as one short plain line.
 */

import { openingSentence } from "../../../../packages/shared/src/openingWords.cjs";
import { normalizePath } from "../notes/paths.js";
import { oneLine } from "./egress.js";
import { visibilityOf } from "./engine.js";

const MAX_NAME = 80;
const MOVES = new Set(["move_note", "move_notes", "move_folder"]);

const clean = (path) => normalizePath(path) ?? "";
const parentOf = (path) => path.split("/").slice(0, -1).join("/");

/** What the call moves, as `opening` takes it, or null for a call that moves nothing inside one workspace. */
function movesOf(name, args) {
  if (name === "archive_note") return { action: "archive", items: [{ from: clean(args.path) }] };
  if (!MOVES.has(name) || args.source_context !== undefined || args.destination_context !== undefined) return null;
  const moves = name === "move_notes" ? (Array.isArray(args.moves) ? args.moves : []) : [args];
  return { action: "move", items: moves.map((move) => ({ from: clean(move?.source), to: clean(move?.destination) })) };
}

/** The nearest rule above or at `path`, which is what a row there is seen by. */
function ruleOver(path, rules) {
  let nearest = "";
  for (const { prefix } of rules) if (prefix.length > nearest.length && (path === prefix || path.startsWith(`${prefix}/`))) nearest = prefix;
  return nearest;
}

function mayOpen({ from, to }, { rules }) {
  if (from === "" || to === "" || rules.some(({ prefix }) => prefix === from)) return false;
  if (to === undefined) return true;
  const [here, there] = [parentOf(from), parentOf(to)];
  return ruleOver(here, rules) !== ruleOver(there, rules) && visibilityOf(there, rules) !== "private";
}

/**
 * What this move would open, or null for nothing: `{action, tells}`, the line the judge reads and the one the asking
 * model passes on; or `{refused}`, why it can't be made.
 *
 * @typedef {{chat: boolean, names: string[] | null, others: number, all: boolean, leaves: {folder: string | null} | null}} Readers
 * @param {(asked: {action: string, items: {from: string, to?: string}[]}) => Promise<{readers: Readers | null, refused?: string} | null>} whoOpens
 * @param {boolean} [group] whether the answer is read by a group chat
 * @param {string} [scope] the connection's. One below `private` is told no name and no number, whoever its person is. Its
 *   notes move only into folders open to the whole team, so any other move of notes is left unasked for the tool to
 *   refuse (`tools/moves/note.js`, `notes.js`). Never a folder's: its tool leaves a real move to the workspace object
 */
export async function openingAsk(name, args, { privacy, whoOpens, group = false, scope = "private" }) {
  const moves = movesOf(name, args && typeof args === "object" ? args : {});
  if (moves === null || typeof whoOpens !== "function") return null;
  const rules = await privacy();
  const below = scope !== "private";
  if (below && (name === "move_note" || name === "move_notes") && moves.items.some(({ to }) => visibilityOf(to, rules.rules) !== "team")) return null;
  const items = moves.items.filter((item) => mayOpen(item, rules));
  if (items.length === 0) return null;
  const opening = await whoOpens({ action: moves.action, items });
  if (typeof opening?.refused === "string") return { refused: opening.refused };
  const readers = opening?.readers ?? null;
  if (readers === null) return null;
  const shape = moves.items.length > 1 ? "several" : name === "move_folder" ? "folder" : "one";
  // Some of a list may open to nobody new, and only the rest was asked about.
  const said = {
    ...readers,
    all: readers.all && items.length === moves.items.length,
    ...(group || below || readers.names === null ? { names: null, others: 0 } : { names: readers.names.map((one) => oneLine(String(one)).slice(0, MAX_NAME)) }),
  };
  const what = moves.items.length > 1 ? `${moves.items.length} notes` : items[0].from;
  const folders = [...new Set(items.map((item) => (item.to === undefined ? null : parentOf(item.to))))];
  const nameOf = (folder) => (folder === "" ? "the top level" : oneLine(folder).slice(0, MAX_NAME));
  const to = folders.length > 1 ? "other folders" : group ? "that folder" : nameOf(folders[0] ?? "");
  const moving = moves.action === "archive" ? `archive ${what}` : `move ${what} to ${to}`;
  const left = group || typeof readers.leaves?.folder !== "string" ? null : nameOf(readers.leaves.folder);
  const count = below || readers.names === null ? null : readers.names.length + readers.others;
  const unnamed = moves.action === "archive" ? "people who can open the Archive" : "people that folder is shared with";
  const who = readers.chat ? "everyone in that group chat" : count === null ? unnamed : count === 1 ? "1 more person or group" : `${count} more people or groups`;
  return {
    action: `${moving}, where ${who} will be able to open ${said.all || shape === "one" ? "it" : "some of it"}`,
    tells: `${moving}. ${openingSentence(moves.action, said, { shape, places: folders.length, left })}`,
  };
}

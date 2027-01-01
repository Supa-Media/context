/**
 * What may be asked of the Mac a workspace is kept on, and what is said when it doesn't answer (SUPA-544).
 *
 * Commands and answers pass through memory. What is kept is the Mac's name, so an owner can be told which computer to
 * open. It is told to that owner alone.
 */
import listingSort from "../../../../packages/shared/src/listingSort.cjs";
import { json } from "../http/responses.js";

/** The machine-readable reason every door gives when the Mac does not answer. */
export const MAC_ASLEEP = "mac_asleep";
/** A change was handed to the Mac and no answer came back: it may have been saved. */
export const MAC_UNCERTAIN = "mac_uncertain";
/** The Mac is on, with a Context app from before it answered anybody but its owner. */
export const MAC_OLD = "mac_old";
/** A note is one command, so a command is at most a large note. */
export const OWN_COMMAND_BYTES = 1_000_000;
/** A note people type in together goes with what its shared document needs, so it is let be larger. With a person's settings it still fits that frame. */
export const TOGETHER_BYTES = 1_900_000;
/** What one person may open, by id: about 20,000 places. With a note it fits the largest frame the Mac takes. */
export const PERSON_RULES_BYTES = 2_000_000;
/** The Mac says it is there every 25 seconds: two missed is asleep. */
export const OWN_STALE_MS = 60_000;
/** The Mac answers from its own disk. */
export const OWN_TIMEOUT_MS = 8_000;

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nodeId = (value) => typeof value === "string" && value.length > 0 && value.length <= 256;
const words = (value) => typeof value === "string";
const bytes = (value) => new TextEncoder().encode(value).length;

const CHANGES = new Set(["create", "save", "move", "trash", "file_piece", "file_keep", "together_save", "answers_save", "arrange", "sort", "icon"]);
/** What the Mac's engine keeps and cuts (`engine/src/files.rs`): a file crosses in pieces, each well inside one command. */
const LARGEST_FILE = 25 * 1024 * 1024;
const PIECE = 512 * 1024;
const count = (value, most) => Number.isSafeInteger(value) && value >= 0 && value <= most;
const leaf = (value) => words(value) && /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(value);
const hashed = ({ hash, size }) => words(hash) && /^[a-f0-9]{64}$/.test(hash) && count(size, LARGEST_FILE);
export const changesNotes = (command) => CHANGES.has(command?.op);

/** The console's own commands and nothing else. A note is never destroyed from here: Delete moves it to trash. */
export function validOwnCommand(command) {
  if (!record(command)) return false;
  const { op, id, expected, parent, name, kind, markdown, text, folder, path, attachment, at, data } = command;
  const only = (...keys) => Object.keys(command).every((key) => key === "op" || keys.includes(key));
  const under = parent === undefined || nodeId(parent);
  switch (op) {
    case "list": return only("parent") && under;
    case "find": return only("path") && words(path) && path.length > 0 && path.length <= 4096;
    case "read":
    case "history": return only("id") && nodeId(id);
    case "versions": return only("id", "revision") && nodeId(id) && (command.revision === undefined || (Number.isSafeInteger(command.revision) && command.revision > 0));
    case "query": return only("text", "folder") && (text === undefined || (words(text) && text.length <= 1000)) && (folder === undefined || nodeId(folder));
    case "create": return only("parent", "name", "kind", "private", "markdown") && under && nodeId(name) &&
      (command.private === undefined || typeof command.private === "boolean") &&
      (kind === "note" ? markdown === undefined || words(markdown) : kind === "folder" && markdown === undefined);
    case "save": return only("id", "expected", "markdown") && nodeId(id) && Number.isSafeInteger(expected) && expected > 0 && words(markdown);
    case "move": return only("id", "expected", "parent", "name") && nodeId(id) && Number.isSafeInteger(expected) && expected > 0 &&
      (parent === null || under) && nodeId(name);
    // How rows are drawn (`engine/src/looks.rs`): their order, a folder's Sort setting, an icon, and all of these at once.
    case "arrange": return only("parent", "ids") && under && Array.isArray(command.ids) && command.ids.length <= 500 && command.ids.every(nodeId);
    case "sort": return only("id", "sort", "inside") && (id === undefined || nodeId(id)) && (command.sort === null || listingSort.isListingSort(command.sort)) &&
      (command.inside === undefined || typeof command.inside === "boolean");
    case "icon": return only("id", "icon") && nodeId(id) && (command.icon === null || (words(command.icon) && command.icon.length > 0 && command.icon.length <= 66));
    case "looks": return only();
    case "file_read": return only("id", "attachment", "at") && (id === undefined ? leaf(attachment) : nodeId(id) && attachment === undefined) &&
      (at === undefined || count(at, LARGEST_FILE));
    case "file_piece": return only("hash", "size", "at", "data") && hashed(command) && count(at, LARGEST_FILE) &&
      words(data) && data.length <= Math.ceil(PIECE / 3) * 4 && /^[A-Za-z0-9+/]*={0,2}$/.test(data);
    // One place: beside the notes, over the version it was opened at, or a new file.
    case "file_keep": if (!hashed(command)) return false;
      if (attachment !== undefined) return only("hash", "size", "attachment") && leaf(attachment);
      if (id !== undefined) return only("hash", "size", "id", "expected") && nodeId(id) && Number.isSafeInteger(expected) && expected > 0;
      return only("hash", "size", "parent", "name") && under && nodeId(name);
    default: return false;
  }
}

/** Somebody else's: an owner's own but for a note's history, and a Delete that finds the trash itself. */
export function validPersonCommand(command) {
  if (command?.op !== "trash") return !["history", "versions"].includes(command?.op) && validOwnCommand(command);
  const { id, expected } = command;
  return Object.keys(command).length === 3 && nodeId(id) && Number.isSafeInteger(expected) && expected > 0;
}

const notePath = (value) => words(value) && value.length > 0 && value.length <= 4096;
/**
 * The gateway's own, for a note people type in together (`live/localTyping.js`) and for the answers of a form somebody
 * may read (`tools/localForms.js`). No client's command is let in here.
 */
export function validTogetherCommand(command) {
  if (!record(command)) return false;
  const only = (...keys) => Object.keys(command).every((key) => key === "op" || keys.includes(key));
  const { op, id, path, document, brief, expected, from, etag, record: kept, markdown } = command;
  const either = (value, right) => value === undefined || right(value);
  if (op === "together_read") return only("id", "path", "document", "brief") && (id !== undefined || path !== undefined) && either(id, nodeId) &&
    either(path, notePath) && either(document, nodeId) && either(brief, (value) => typeof value === "boolean");
  if (op === "answers_read") return only("form", "path") && nodeId(command.form) && notePath(path);
  if (op === "answers_save") return only("form", "path", "expected", "markdown") && nodeId(command.form) && notePath(path) && Number.isSafeInteger(expected) && expected > 0 && words(markdown);
  return op === "together_save" && only("id", "expected", "from", "etag", "document", "record", "markdown") && nodeId(id) &&
    Number.isSafeInteger(expected) && expected > 0 && Number.isSafeInteger(from) && from >= 0 && nodeId(etag) && nodeId(document) && words(kept) && either(markdown, words);
}

const reply = (value, status) => json(value, status, { "Cache-Control": "no-store" });
export const macTooLarge = () => reply({ error: "too_large" }, 413);
export const macUncertain = () => reply({ error: MAC_UNCERTAIN }, 504);

export const macBusy = () => reply({ error: "busy" }, 429);
export const macOld = () => reply({ error: MAC_OLD }, 503);
/** Said to anybody the Mac isn't their own: that it is not there, and not which computer it is. */
export const personAsleep = () => reply({ error: MAC_ASLEEP, mac: null, seen: true }, 503);

/** `{command}` too large to send, by the same measure at each door. */
export const ownTooLarge = (command, most = OWN_COMMAND_BYTES) => bytes(JSON.stringify(command)) > most;

/** The Mac's name, kept beside the workspace's other plumbing for its owner alone. */
export function macNames(storage) {
  const key = (actor) => `ownMac:${actor}`;
  return {
    async keep(actor, name) {
      await storage?.put?.(key(actor), { name }).catch(() => {});
    },
    /** 503 with the Mac's name, or `mac: null` when no Mac has connected since this began. */
    async asleep(actor) {
      const held = await storage?.get?.(key(actor)).catch(() => undefined);
      return reply({ error: MAC_ASLEEP, mac: typeof held?.name === "string" ? held.name : null, seen: held !== undefined }, 503);
    },
  };
}

/** What a header said a computer is called, as one short line, or null. */
export function macNameOf(header) {
  if (typeof header !== "string" || header.length > 1000) return null;
  try {
    const name = decodeURIComponent(header).replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 60);
    return name === "" ? null : name;
  } catch {
    return null;
  }
}

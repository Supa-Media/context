/**
 * The owner's own notes on their own Mac, for their other devices and connected AI apps (SUPA-544).
 *
 * A workspace hosted on a Mac keeps no notes, no rows and no member list in its object, so nothing here is decided from
 * rows. Every fact comes from the gateway's own session check, made again for each request: the workspace is hosted
 * locally and the caller owns it. The Mac's socket answers one account, the one that dialled it, so another owner of
 * the same workspace, a member and a stranger all find no connection.
 *
 * Commands and answers pass through memory. What is kept is the Mac's name, so an owner can be told which computer to
 * open. It is told to that owner alone.
 */
import { json } from "../http/responses.js";

/** The machine-readable reason every door gives when the Mac does not answer. */
export const MAC_ASLEEP = "mac_asleep";
/** A change was handed to the Mac and no answer came back: it may have been saved. */
export const MAC_UNCERTAIN = "mac_uncertain";
/** A note is one command, so a command is at most a large note. */
export const OWN_COMMAND_BYTES = 1_000_000;
/** The Mac says it is there every 25 seconds: two missed is asleep. */
export const OWN_STALE_MS = 60_000;
/** The Mac answers from its own disk. */
export const OWN_TIMEOUT_MS = 8_000;

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nodeId = (value) => typeof value === "string" && value.length > 0 && value.length <= 256;
const words = (value) => typeof value === "string";
const bytes = (value) => new TextEncoder().encode(value).length;

const CHANGES = new Set(["create", "save", "move"]);
export const changesNotes = (command) => CHANGES.has(command?.op);

/** The console's own commands and nothing else. A note is never destroyed from here: Delete moves it to trash. */
export function validOwnCommand(command) {
  if (!record(command)) return false;
  const { op, id, expected, parent, name, kind, markdown, text, folder, path } = command;
  const only = (...keys) => Object.keys(command).every((key) => key === "op" || keys.includes(key));
  const under = parent === undefined || nodeId(parent);
  switch (op) {
    case "list": return only("parent") && under;
    case "find": return only("path") && words(path) && path.length > 0 && path.length <= 4096;
    case "read":
    case "history": return only("id") && nodeId(id);
    case "query": return only("text", "folder") && (text === undefined || (words(text) && text.length <= 1000)) && (folder === undefined || nodeId(folder));
    case "create": return only("parent", "name", "kind", "private", "markdown") && under && nodeId(name) &&
      (command.private === undefined || typeof command.private === "boolean") &&
      (kind === "note" ? markdown === undefined || words(markdown) : kind === "folder" && markdown === undefined);
    case "save": return only("id", "expected", "markdown") && nodeId(id) && Number.isSafeInteger(expected) && expected > 0 && words(markdown);
    case "move": return only("id", "expected", "parent", "name") && nodeId(id) && Number.isSafeInteger(expected) && expected > 0 &&
      (parent === null || under) && nodeId(name);
    default: return false;
  }
}

const reply = (value, status) => json(value, status, { "Cache-Control": "no-store" });
export const macTooLarge = () => reply({ error: "too_large" }, 413);
export const macUncertain = () => reply({ error: MAC_UNCERTAIN }, 504);

/** `{command}` too large to send, by the same measure at each door. */
export const ownTooLarge = (command) => bytes(JSON.stringify(command)) > OWN_COMMAND_BYTES;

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

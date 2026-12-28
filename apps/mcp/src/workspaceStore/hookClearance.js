/**
 * What a bot's webhook call may say beyond names and paths (GB-276, approved by Seyi 2026-12-23): the message's own
 * words, and for a wake the ask it is for. A call goes to the bot's own address, so it carries only what the bot would
 * read with `fetch` at its own clearance. This object does not hold the scope of the bot's own grant, only whose bot it
 * is, so it asks for the narrowest clearance any member's connection reads with: the note is one the bot's person may
 * open (`commentReach.js` `handleSees`; a bot reads with its person's grant, as `mailReaders.js` judges it) AND one
 * every member reads at `team` scope with no granted names (the floor a folder link is held to). A private note, or
 * one reached only through a grant by name or group, never sends its words. Where any of it cannot be decided,
 * nothing is added: the call is what it was before, and the bot reads the note itself.
 *
 * This is the one gate every call from the workspace object passes (`workspaceStore.js` `tellBot` and the mail watch's
 * `tell`), so a sender that adds words never decides on its own that they may leave.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { handleSees } from "./commentReach.js";
import { canSee, effectiveVisibility, PrivacyOverrides } from "../privacy/engine.js";
import { HOMES } from "./api.js";

const { parseMail } = mail;
const { cardOwner } = botFolders;

/** The fields only a cleared call carries. */
const WORDS = ["text"];
/** A wake's ask fields: all of them go with the note they name. */
const WAKE_ASK = ["from", "note", "thread", "topic", "text", "urgent", "notes", "senders"];

/**
 * Whether `bot` reads `path` at its own clearance: true only when its card's person may open the note. False where
 * there is no card, no person, or nothing this object can decide.
 */
export function botReads(store, bot, path) {
  if (typeof bot !== "string" || bot === "" || typeof path !== "string" || path === "") return false;
  try {
    const card = store?.areaRoutines?.bots?.cardOfMail?.(bot) ?? null;
    const owner = card === null ? null : cardOwner(card);
    if (typeof owner !== "string" || owner === "" || !store.commentPings) return false;
    return teamFloor(store, path) && handleSees(store, store.commentPings, owner, path) === true;
  } catch {
    return false;
  }
}

/** The rules this object holds for a member, as the privacy engine takes them, or null where it holds none. */
function memberRules(store) {
  const held = store?.rows?.home?.() === HOMES.OBJECT && typeof store.rows.rules === "function" ? store.rows.rules("member") : null;
  if (held === null || held === undefined || !Array.isArray(held.folders) || !Array.isArray(held.notes)) return null;
  const overrides = new PrivacyOverrides();
  for (const note of held.notes) overrides.set(note.path, note.visibility);
  const rules = held.folders.map((folder) => ({ prefix: folder.prefix, vis: folder.visibility }));
  return { rules, overrides };
}

/** Whether every member reads `path` at `team` scope with no granted names, under this object's held rules. */
function teamFloor(store, path) {
  const held = memberRules(store);
  return held !== null && canSee(path, "team", held.rules, held.overrides, new Set()) === true;
}

/**
 * Whether a bot's card is private, open to the workspace's owners alone. A run Context starts for a bot reads at a
 * normal connection's scope, so it can't read such a card and never gets going. False wherever this object can't tell,
 * and for a card shared with a group or a person, which the bot's person may well be in. It only words a reason:
 * nothing is opened or refused on its answer.
 */
export function cardIsPrivate(store, path) {
  if (typeof path !== "string" || path === "") return false;
  try {
    const held = memberRules(store);
    return held !== null && effectiveVisibility(path, held.rules, held.overrides) === "private";
  } catch {
    return false;
  }
}

/**
 * The message as it may leave for `message.bot`'s webhook: words only with a note the bot reads, and a wake's ask only
 * when every note it names is one the bot reads. `reads(bot, path)` answers true only when it is sure.
 */
export function clearForHook(message, reads) {
  if (message === null || typeof message !== "object") return message;
  const ok = (path) => typeof path === "string" && path !== "" && reads(message.bot, path) === true;
  if (message.type === "wake") {
    const named = [message.note, ...(Array.isArray(message.notes) ? message.notes : [])].filter((each) => each !== undefined && each !== null);
    if (named.length > 0 && named.every(ok)) return message;
    const out = { ...message };
    for (const key of WAKE_ASK) delete out[key];
    return out;
  }
  if (WORDS.every((key) => !(key in message)) || ok(message.note)) return message;
  const out = { ...message };
  for (const key of WORDS) delete out[key];
  return out;
}

/** The message as Context's own bot runner takes it: exactly what it took before GB-276. */
export function forRunner(message) {
  if (message === null || typeof message !== "object") return message;
  if (message.type === "wake") return { type: "wake", bot: message.bot };
  if (!("text" in message)) return message;
  const { text: _text, ...rest } = message;
  return rest;
}

/**
 * The words of the newest mail line `ask.from` wrote in `ask.thread` of its note, and its thread's topic, read from this
 * object's own copy of the note: `{text?, topic?}`. Nothing for a note or line that is not there.
 */
export function askLine({ objects, rows }, ask) {
  try {
    const noteId = typeof ask?.noteId === "string" && ask.noteId !== "" ? ask.noteId : rows?.byPath?.(ask?.note)?.noteId;
    if (typeof noteId !== "string" || noteId === "") return {};
    const object = objects.get(`notes/${noteId}.md`);
    if (!object?.body) return {};
    const lines = parseMail(new TextDecoder().decode(object.body)).events.filter((event) => event.kind === "mail");
    const from = String(ask.from ?? "").toLowerCase();
    const inThread = lines.filter((line) => (ask.thread ? line.thread === ask.thread : true));
    const line = [...inThread].reverse().find((each) => String(each.from ?? "").toLowerCase() === from) ?? null;
    const topic = inThread.find((each) => each.replyTo === null && typeof each.topic === "string")?.topic;
    return { ...(typeof line?.text === "string" && line.text.trim() !== "" ? { text: line.text } : {}), ...(typeof topic === "string" && topic !== "" ? { topic } : {}) };
  } catch {
    return {};
  }
}

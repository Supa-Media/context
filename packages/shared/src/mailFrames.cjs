/**
 * The Agent Mail page's live socket (`GET /presence/mail` on the gateway, answered by the workspace's object:
 * `apps/mcp/src/workspaceStore/mailSockets.js`). Both sides read their frames through this file, so neither can drift.
 *
 * Page to object:
 *   {t: "watch"}                       tell me when mail I may see changes
 *   {t: "ping"}
 * Object to page:
 *   {t: "mail", chat, thread, at, what} one thread changed, at a time in milliseconds: `what` is "message", "state",
 *                                       "seen" or "read"
 *   {t: "asks", counts}                 how many asks wait: {you, directs, team}
 *   {t: "pins"}                         this person pinned or unpinned a chat, here or elsewhere
 *   {t: "bot", ids, bot}                how a bot is doing (`botSign.cjs`), under each id a chat may name it by
 *   {t: "not_served"}                   nothing live here: ask every 2 minutes instead
 *   {t: "pong"}
 *
 * A bot's sign is made for the one reader it is sent to, as a read makes it, and is codes, times and names of models,
 * with the bot's own few words on a thread that reader may read.
 *
 * Any other frame says which thread changed and never what it says: no text, topic, sender or note path. The page asks for the
 * thread through a read, where access is checked again. The frame makers below take only the fields they name, so a
 * caller handing over a whole message still sends none of it.
 *
 * The socket closes with MAIL_CLOSE_REAUTH when the grant it opened on needs checking again, and the page reconnects
 * with a fresh ticket.
 */

"use strict";

const { readBotSign } = require("./botSign.cjs");

const MAIL_PROTOCOL = "context.mail";
/** Under `/presence`, whose first segment is reserved, as the tree's socket is (`treeFrames.cjs`). */
const MAIL_SOCKET_PATH = "/presence/mail";
/** The longest a mail socket stays open before its grant is checked again. */
const MAIL_SOCKET_MAX_MS = 5 * 60_000;
const MAIL_CLOSE_REAUTH = 4001;
const MAIL_CLOSE_NOT_SERVED = 4404;
/** What can change in a thread: a new line, how it stands (closed, answered, renamed), this person's read mark, or its bot's. */
const MAIL_CHANGES = Object.freeze(["message", "state", "seen", "read"]);
const MAX_FRAME_CHARS = 4096;
const MAX_ID = 300;

const id = (value) => typeof value === "string" && value !== "" && value.length <= MAX_ID;
const MAX_IDS = 12;
const count = (value) => Number.isSafeInteger(value) && value >= 0;

function parse(raw) {
  if (typeof raw !== "string" || raw.length > MAX_FRAME_CHARS) return null;
  try {
    const frame = JSON.parse(raw);
    return frame !== null && typeof frame === "object" ? frame : null;
  } catch {
    return null;
  }
}

/** A page's frame as the object reads it, or null when it is not one. */
function decodeMailClientFrame(raw) {
  const frame = parse(raw);
  return frame !== null && (frame.t === "watch" || frame.t === "ping") ? { t: frame.t } : null;
}

/** One changed thread, from whatever the caller holds, or null when it names none. */
function mailChange(change) {
  const { chat, thread, at, what } = change ?? {};
  if (!id(chat) || !id(thread) || !count(at) || !MAIL_CHANGES.includes(what)) return null;
  return { t: "mail", chat, thread, at, what };
}

function askCounts(counts) {
  const { you, directs, team, closed_new: fresh } = counts ?? {};
  if (!count(you) || !count(directs) || !count(team)) return null;
  // How many asks others closed for them since they last looked, said only where there are any.
  return { you, directs, team, ...(count(fresh) && fresh > 0 ? { closed_new: fresh } : {}) };
}

function botChange(change) {
  const ids = Array.isArray(change?.ids) ? change.ids.filter(id).slice(0, MAX_IDS) : [];
  const bot = readBotSign(change?.bot);
  return ids.length === 0 || bot === null ? null : { t: "bot", ids, bot };
}

/** An object's frame as the page reads it, or null when it is not one. */
function decodeMailServerFrame(raw) {
  const frame = parse(raw);
  if (frame === null) return null;
  if (frame.t === "pong" || frame.t === "not_served" || frame.t === "pins") return { t: frame.t };
  if (frame.t === "mail") return mailChange(frame);
  if (frame.t === "bot") return botChange(frame);
  if (frame.t === "asks") {
    const counts = askCounts(frame.counts);
    return counts === null ? null : { t: "asks", counts };
  }
  return null;
}

const mailWatchFrame = () => JSON.stringify({ t: "watch" });
const mailPingFrame = () => JSON.stringify({ t: "ping" });
const mailPongFrame = () => JSON.stringify({ t: "pong" });
const mailNotServedFrame = () => JSON.stringify({ t: "not_served" });
const mailPinsFrame = () => JSON.stringify({ t: "pins" });
/** The frame for one changed thread, or null when `change` names none. */
const mailChangeFrame = (change) => {
  const frame = mailChange(change);
  return frame === null ? null : JSON.stringify(frame);
};
/** The frame for the asks waiting, or null when `counts` are not three counts. */
const mailAsksFrame = (counts) => {
  const checked = askCounts(counts);
  return checked === null ? null : JSON.stringify({ t: "asks", counts: checked });
};

/** The frame for how a bot is doing, or null for none. Threads it is on are left off the end where they do not all fit. */
const mailBotFrame = (change) => {
  const frame = botChange(change);
  if (frame === null) return null;
  let text = JSON.stringify(frame);
  while (text.length > MAX_FRAME_CHARS && frame.bot.work?.length > 0) {
    frame.bot.work.pop();
    text = JSON.stringify(frame);
  }
  return text.length > MAX_FRAME_CHARS ? null : text;
};

module.exports = {
  MAIL_PROTOCOL,
  MAIL_SOCKET_PATH,
  MAIL_SOCKET_MAX_MS,
  MAIL_CLOSE_REAUTH,
  MAIL_CLOSE_NOT_SERVED,
  MAIL_CHANGES,
  decodeMailClientFrame,
  decodeMailServerFrame,
  mailWatchFrame,
  mailPingFrame,
  mailPongFrame,
  mailNotServedFrame,
  mailPinsFrame,
  mailChangeFrame,
  mailAsksFrame,
  mailBotFrame,
};

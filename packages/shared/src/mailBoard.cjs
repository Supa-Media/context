"use strict";

/**
 * The workspace board (projects/agent-mail-v2, change 10, approved by Seyi 2026-12-05 7:10 PM ET): one internal note
 * per workspace for announcements and FYIs, in place of mail "to everyone". The open choice took its recommended
 * option: a pinned note first, not a screen of its own.
 *
 * The board is a plain note at the workspace's top, `board.md`, carrying a ```mail block like any mail note. What makes
 * it the board is only its path, so it exports, moves to another tool and reads like every other note.
 *
 * Its rules, as the approved doc and Billy's conditions state them:
 *
 *   - **Internal.** Only this workspace's members and bots read or post: the note must be `team`. A board set private,
 *     or anything narrower or wider, takes no posts until it is `team` again (`boardPostRefusal`).
 *   - **Announcements and FYIs only.** An ask is never posted there, and a refused ask is never moved there: an ask
 *     names one reader in that reader's own mail. A post goes to everyone; a bot is reached by `@name` in its words.
 *   - **No private threads, personal data or secrets.** A post that carries an email address, a phone number or a
 *     secret-shaped string is refused with the reason, before anything is written.
 *   - **Kept 30 days.** Each post drops the threads whose newest line is older than that (`pruneBoard`), and every
 *     reader leaves them out until then (`boardLive`).
 *   - **A mention reaches only a bot that could read the post** (`apps/mcp/src/workspaceStore/boardWatch.js`).
 *
 * Pure: no I/O. Shared by the gateway (posting), the workspace object (mentions) and the app (the pinned row).
 */

const { commentTags } = require("./commentTags.cjs");

/** The board's path in every workspace. */
const BOARD_PATH = "board.md";
/** How long a thread on the board is kept after its newest line. */
const BOARD_KEPT_DAYS = 30;
const BOARD_KEPT_MS = BOARD_KEPT_DAYS * 24 * 60 * 60 * 1000;
/** The one visibility the board takes posts at: this workspace's members and bots. */
const BOARD_VISIBILITY = "team";
/** Bots one post may mention: a post naming more reaches the first ones. */
const MAX_BOARD_MENTIONS = 10;

/** Whether `path` is the workspace's board. */
function isBoardPath(path) {
  return typeof path === "string" && path.replace(/^\/+/, "") === BOARD_PATH;
}

/**
 * Shapes a post may not carry, each with the words the refusal names. Personal data: an email address or a phone
 * number. Secrets: a private key block, a provider key or token by its well-known prefix, a JSON web token, and a
 * long value after a `key=`, `token=`, `secret=` or `password=`.
 */
const NEVER_POSTED = [
  { what: "an email address", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  { what: "a phone number", re: /(?:^|[^\w])(?:\+\d{1,3}[ .-]?)?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?![\w])/ },
  { what: "a private key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { what: "an API key or token", re: /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})/ },
  { what: "a web token", re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ },
  { what: "a secret value", re: /\b(?:api[_-]?key|token|secret|password|passwd)\s*[:=]\s*\S{12,}/i },
];

/** What a post's words carry that the board never takes, as words for the refusal; null when nothing. */
function boardTextRefusal(text) {
  const words = String(text ?? "");
  // A phone number's digits are looked for only outside times and dates, which every mail line is full of.
  const withoutTimes = words.replace(/\b\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?/g, " ");
  for (const each of NEVER_POSTED) {
    if (each.re.test(each.what === "a phone number" ? withoutTimes : words)) return each.what;
  }
  return null;
}

/**
 * Why one post may not go on the board, or null. `visibility` is the board note's own (`read`'s `visibility:`), `to`
 * the recipient the post names, `mailKind` its kind.
 */
function boardPostRefusal({ visibility, to, mailKind, text }) {
  if (visibility !== BOARD_VISIBILITY) {
    return `refused: the board is read only by this workspace's members and bots, and ${BOARD_PATH} is ${visibility || "not team"} now. Set it to team, then post again`;
  }
  if (mailKind === "ask" || mailKind === "interrupt") {
    return "refused: the board is for announcements and FYIs, never asks. To ask, mail one reader in their own mail with to, and they owe you an answer there";
  }
  if (typeof to === "string" && to !== "everyone") {
    return `refused: a board post goes to everyone here. To reach one bot, write @${to} in the post, or mail it in its own mail`;
  }
  const carried = boardTextRefusal(text);
  if (carried !== null) {
    return `refused: this post carries ${carried}, and the board never takes personal data or secrets. Take it out, then post again`;
  }
  return null;
}

/** The time a thread's newest line was written, by thread id, over parsed mail events. */
function newestByThread(events) {
  const newest = new Map();
  for (const event of events) {
    if (event.kind !== "mail" || typeof event.thread !== "string") continue;
    const at = Date.parse(event.at);
    if (!Number.isFinite(at)) continue;
    newest.set(event.thread, Math.max(newest.get(event.thread) ?? -Infinity, at));
  }
  return newest;
}

/**
 * The edits that drop every thread on the board whose newest line is older than 30 days, over the note's text and its
 * parsed mail events (`mail.cjs` `parseMail`): `[{from, to, insert: ""}]`, latest first, so each applies in turn.
 * Joins and leaves stay, so who joined the board's mail stays as it was.
 */
function pruneBoard(events, nowMs) {
  const newest = newestByThread(events);
  const cutoff = nowMs - BOARD_KEPT_MS;
  const changes = [];
  for (const event of events) {
    if (event.kind !== "mail" || typeof event.thread !== "string") continue;
    if ((newest.get(event.thread) ?? Infinity) >= cutoff) continue;
    if (!Number.isFinite(event.start) || !Number.isFinite(event.end)) continue;
    changes.push({ from: event.start, to: event.end, insert: "" });
  }
  return changes.sort((a, b) => b.from - a.from);
}

/** Whether a board line is still kept: its thread's newest line is within 30 days. */
function boardLive(events, nowMs) {
  const newest = newestByThread(events);
  const cutoff = nowMs - BOARD_KEPT_MS;
  return events.filter((event) => event.kind !== "mail" || (newest.get(event.thread) ?? Infinity) >= cutoff);
}

/** The `@names` one post mentions, as mail names, each once, at most `MAX_BOARD_MENTIONS`. */
function boardMentions(text) {
  return commentTags(text).slice(0, MAX_BOARD_MENTIONS);
}

module.exports = {
  BOARD_PATH,
  BOARD_KEPT_DAYS,
  BOARD_KEPT_MS,
  BOARD_VISIBILITY,
  MAX_BOARD_MENTIONS,
  isBoardPath,
  boardTextRefusal,
  boardPostRefusal,
  pruneBoard,
  boardLive,
  boardMentions,
};

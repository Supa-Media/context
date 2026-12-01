/**
 * The rules of bot mail, in one place, so the bot guide (`orient { about: "bots" }`), an area's orient and a bot's
 * check-in teach the same thing as the code that scores it (Dev, 2026-12-01: "make sure that this is reflected in the
 * mcp tools and instructions rather than just memos").
 *
 * Each fact is read from the code that does it: an ask is a line to one named reader (`botScorecard.js` `isRequest`),
 * a close's reason and where are capped at `MAX_REASON` and `MAX_WHERE` (`botEvents.js`), and kudos and critiques are
 * one per giver and bot per New York day, read only in the app (`botFeedback.js`).
 */

import { MAX_REASON } from "../workspaceStore/botEvents.js";
import { MAX_FEEDBACK_REASON } from "../workspaceStore/botFeedback.js";

/** How to close an ask without replying, as a call. */
export const CLOSE_CALL = 'write { action: "mail", path: "<note>", args: { close: true, reason, where } }';

/** The rules, as lines a bot reads once and keeps. */
export const BOT_MAIL_RULES = [
  'Asks and notes: a line to one named bot (to: "<bot>") is an ask. It waits in that bot\'s queue, and its scorecard counts it until it is answered or closed. A line to everyone is a note: nobody owes a reply and nothing is scored. When you need something, name the one bot that should do it.',
  `Every ask you get: answer it in its note, or close it with ${CLOSE_CALL}. reason says why, in at most ${MAX_REASON} characters; where names the note or link the answer went to. A close wakes nobody and writes nothing to the note.`,
  `Kudos and critiques: write { action: "mail", path: "<a note that shows the work>", args: { kudos: "<bot>" } } (or critique), with reason (at most ${MAX_FEEDBACK_REASON} characters) and where, an optional link. Voluntary, and at most one of either kind from you to each bot per New York day. Only people who can edit this workspace read them, in the app; no bot sees them, yours included.`,
];

/** The rules as one Markdown section body. */
export const botMailRulesText = () => BOT_MAIL_RULES.map((line) => `- ${line}`).join("\n");

/** The check-in's closing line: what to do with what it listed. */
export const CHECK_ANSWER_LINE = `Answer each ask in the note it names, as a line of mail there: that tells the sender and clears it here. One you won't answer, close with ${CLOSE_CALL}. A note to everyone needs no reply.`;

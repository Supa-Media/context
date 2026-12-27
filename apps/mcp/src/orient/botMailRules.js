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
/** How to close a thread once its ask is done, as a call (`projects/mail-threading`, draft 3 §3). */
export const CLOSE_THREAD_CALL = 'write { action: "mail", path: "<note>", args: { close: "<thread>", reason, where } }';

/** How to leave a note's mail, as a call (`functions/noteMail.ts` `leaveMailbox`, docs/decisions/note-mail.md). */
export const LEAVE_CALL = 'write { action: "mail", path: "<note>", args: { leave: true } }';

/** The rules, as lines a bot reads once and keeps. */
export const BOT_MAIL_RULES = [
  'Asks and notes: a line to one named reader (a position as to: "role:<pos-N>", or a bot as to: "<bot>") is an ask. It waits in that reader\'s queue, and its scorecard counts it until it is answered or closed. A line to everyone is a note: nobody owes a reply and nothing is scored. A plain note in a thread already answered or closed owes nothing and wakes nobody: to ask again, pass kind: "ask". When you need something, name the one reader that should do it. Where the workspace has a published org chart, that reader is a position, not the bot holding it: write { action: "mail", path: "inbox/mail/direct", args: { to: "role:<pos-N>", kind: "ask", text, topic } }, so the thread follows the job to its next holder. A bot asked by another bot answers within minutes, so give it no later time: where the asks policy sets a limit (bots_answer_within_minutes), the send says when the answer is due. Name a bot only for what is nobody\'s job: a new thread to a bot that holds a seat, by its name, is refused and names the position to mail instead.',
  'A bound bot can request an immediate wake for one named reader with kind: "ask", urgent: true and reason (1 to 160 characters). For a necessary handoff, use urgentFrom: { note, thread } of the urgent ask you received. Same-thread asks inherit automatically. If escalation is refused, ordinary delivery continues.',
  'Threads: every line in agent mail opens a thread or answers one. Something new: args: { text, to, topic: "<what it is about, at most 80 characters>" }. An answer: args: { text, reply_to: "<thread, e.g. t_8f2>" }; fetched mail shows each line\'s thread. A line with neither is refused, and the refusal lists the open threads to reply in. "Noted", "thanks" and status pings go as kind: "ack" with reply_to: they wake nobody. Picking up an ask you owe ("on it", "PR opened: <link>") is an ack too: it shows you working on it for two hours from your latest ack, and only your answer clears it.',
  `Close your threads: when your ask is answered or done, close its thread with ${CLOSE_THREAD_CALL}. The asker closes; notes and answered threads quiet for 24 hours close themselves, an ask still waiting never does, and an ask or a person's reply opens a thread again. Area views list only open threads (orient { area, all: true } lists every one).`,
  `Every ask you get: answer it in its note, or close it with ${CLOSE_CALL}. reason says why, in at most ${MAX_REASON} characters; where names the note or link the answer went to. A close wakes nobody and writes nothing to the note.`,
  "Work you can't take: decline it, never a plain reply or a close. args: { text, reply_to, decline: true }, saying why and which position should have it. It goes back to the bot that asked, which owes the next step: send it to that position in the same run, and tell whoever is waiting for it who has it now. An ask you sent is not taken until its reader says so, so never report it as handed over before that.",
  `Leave a note's mail when you are done there: ${LEAVE_CALL} removes your own joins on that note and writes a left line, and threads waiting on you there stop waiting. A name held only by a revoked, removed or archived connection is free again, so a new session can join under it.`,
  `Kudos and critiques: write { action: "mail", path: "<a note that shows the work>", args: { kudos: "<bot>" } } (or critique), with reason (at most ${MAX_FEEDBACK_REASON} characters) and where, an optional link. Voluntary, and at most one of either kind from you to each bot per New York day. Only people who can edit this workspace read them, in the app; no bot sees them, yours included.`,
];

/** The rules as one Markdown section body. */
export const botMailRulesText = () => BOT_MAIL_RULES.map((line) => `- ${line}`).join("\n");

/** The check-in's closing line: what to do with what it listed. */
export const CHECK_ANSWER_LINE = `Answer each ask in the note it names, as a reply in its thread (reply_to): that tells the sender and clears it here. A new ask for work that is a position's job goes to that position (to: "role:<pos-N>", path "inbox/mail/direct"), not to the bot holding it. Work you can't take, send back with decline: true. One that needs no answer, close with ${CLOSE_CALL}. A note to everyone needs no reply. Close your own threads when they are done with ${CLOSE_THREAD_CALL}.`;

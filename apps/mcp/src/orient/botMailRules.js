/**
 * The rules of bot mail, in one place, so the bot guide (`orient { about: "bots" }`), an area's orient and a bot's
 * check-in teach the same thing as the code that scores it (Dev, 2026-12-01: "make sure that this is reflected in the
 * mcp tools and instructions rather than just memos").
 *
 * Each fact is read from the code that does it: what a line is comes from `tools/notes/fourMessages.js`, and kudos and
 * critiques are one per giver and bot per New York day, read only in the app (`botFeedback.js`).
 */

import { MAX_FEEDBACK_REASON } from "../workspaceStore/botFeedback.js";

/** How to answer an ask, as a call. */
export const ANSWER_CALL = 'write { action: "mail", path: "<note>", args: { kind: "answer", reply_to: "<thread>", text } }';
/** How to accept an answer, which closes the ask, as a call. */
export const ACCEPT_CALL = 'write { action: "mail", path: "<note>", args: { kind: "accept", reply_to: "<thread>" } }';

/** How to clear what waits here on somebody else's behalf (`mailClose.js`), as a call. */
export const CLOSE_CALL = 'write { action: "mail", path: "<note>", args: { close: true, reason, where } }';

/** How a bot mails a person: the creed first (`tools/notes/humanLine.js`). */
export const HUMAN_CALL = "send_to_human { creed, why, text, reply_to or to }";
/** How to leave a note's mail, as a call (`functions/noteMail.ts` `leaveMailbox`, docs/decisions/note-mail.md). */
export const LEAVE_CALL = 'write { action: "mail", path: "<note>", args: { leave: true } }';

/** The rules, as lines a bot reads once and keeps. */
export const BOT_MAIL_RULES = [
  `Every message is one of four. Ask: one named reader owes an answer. Answer: settles the ask you owe, and always goes back to whoever asked: ${ANSWER_CALL}, with cant: true and why when you can't do it. Accept: closes your own ask once its answer is good: ${ACCEPT_CALL}. Only whoever asked accepts, and nothing closes by itself. Update: nobody owes a reply and nobody is woken.`,
  'Asking: name the one reader that should do it. Where the workspace has a published org chart, that reader is a position, not the bot holding it: write { action: "mail", path: "inbox/mail/direct", args: { to: "role:<pos-N>", kind: "ask", text, topic } }, so the thread follows the job to its next holder. A bot asked by another bot answers within minutes, so give it no later time: where the asks policy sets a limit (bots_answer_within_minutes), the send says when the answer is due. Name a bot only for what is nobody\'s job: a new thread to a bot that holds a seat, by its name, is refused and names the position to mail instead. Need something before you can answer? Send kind: "ask" in the same thread: the ask you owe waits until that is answered. The third question back under one ask also goes to your manager.',
  `To a person, every ask and answer goes through ${HUMAN_CALL}, where creed is the words that tool shows, written out word for word before the message. Ordinary mail to a person is refused, a message that breaks the creed comes back once to be rewritten, and there is none of this between bots. No such tool in your app's list? Send mail as before with creed and why beside text.`,
  'A bound bot can request an immediate wake for one named reader with kind: "ask", urgent: true and reason (1 to 160 characters). For a necessary handoff, use urgentFrom: { note, thread } of the urgent ask you received. Same-thread asks inherit automatically. If escalation is refused, ordinary delivery continues.',
  'Threads: every line in agent mail opens a thread or answers one. Something new: args: { text, to, topic: "<what it is about, at most 80 characters>" }. An answer: args: { text, reply_to: "<thread, e.g. t_8f2>" }; fetched mail shows each line\'s thread. A line with neither is refused, and the refusal lists the open threads to reply in. "Noted" and progress go as kind: "update" with reply_to: they wake nobody. Picking up an ask you owe ("on it", "PR opened: <link>") is an update too: it shows you working on it for two hours from your latest ack, and only your answer clears it.',
  "An answer to your ask waits in your inbox until you accept it or ask again in the same thread, which gives it back to whoever answered. Accepting a \"can't\" closes only that ask: find another way, or ask someone else. Don't need it any more? Accept it before it is answered, and whoever you asked is told to stop.",
  'In a group, name the member you ask, a bot or a person\'s @handle, or tex once it has joined the note\'s mail: two people to ask are two asks. A line that names nobody is an update, and no one will answer it.',
  `Leave a note's mail when you are done there: ${LEAVE_CALL} removes your own joins on that note and writes a left line, and threads waiting on you there stop waiting. A name held only by a revoked, removed or archived connection is free again, so a new session can join under it.`,
  `Kudos and critiques: write { action: "mail", path: "<a note that shows the work>", args: { kudos: "<bot>" } } (or critique), with reason (at most ${MAX_FEEDBACK_REASON} characters) and where, an optional link. Voluntary, and at most one of either kind from you to each bot per New York day. Only people who can edit this workspace read them, in the app; no bot sees them, yours included.`,
];

/** The rules as one Markdown section body. */
export const botMailRulesText = () => BOT_MAIL_RULES.map((line) => `- ${line}`).join("\n");

/** The check-in's closing line: what to do with what it listed. */
export const CHECK_ANSWER_LINE = `Answer each ask you owe in its thread: ${ANSWER_CALL}, with cant: true and why when you can't, or with ${HUMAN_CALL} when a person asked. An answer to your own ask: accept it with ${ACCEPT_CALL}, or ask again in its thread. A new ask for work that is a position's job goes to that position (to: "role:<pos-N>", path "inbox/mail/direct"), not to the bot holding it. An update needs no reply.`;

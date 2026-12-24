/**
 * What the Agent Mail page tells a person when an act doesn't go through (`mailActRoute.js`, `asks/closeAsks.js`): plain
 * words, never the mail tool's own, which are written for an agent.
 */

import mail from "../../../../packages/shared/src/mail.cjs";

const { MAX_TOPIC } = mail;

/** The longest message a note's mail takes (`mail.cjs`). */
export const MAX_TEXT = 4000;

export const SAY = {
  unreadable: "That didn't go through. Reload and try again.",
  subject: "Add a subject.",
  longSubject: `Keep the subject under ${MAX_TOPIC} characters.`,
  message: "Write a message.",
  longMessage: `Keep the message under ${MAX_TEXT} characters.`,
  missing: "That conversation isn't here any more, or you can't open it.",
  readOnly: "You can read this mail but not write in it.",
  busy: "That didn't go through. Try again in a moment.",
  pinsFull: "You've pinned 50 chats. Unpin one first.",
  nobody: "Pick a position or a bot to write to.",
  noSeat: "You hold no position in the org chart, so write to the bot instead.",
  badSeat: "That position can't take mail right now. Check the org chart.",
  left: "They aren't in this conversation any more.",
  notIn: "You aren't in this conversation. Start one with either side instead.",
};

/** The mail tool's refusal, as the page says it. Its own words are for an agent, and name arguments a page has none of. */
export function sayRefusal(text) {
  const first = String(text ?? "").split("\n")[0].trim();
  if (/already open as/.test(first)) return ["There's already an open thread with that subject. Reply there, or pick another subject.", 409];
  if (/not yours to|only the thread's opener/.test(first)) return [/opener/.test(first) ? "Only the person who started this thread can rename it." : "This thread isn't yours to change. You can rename mail you, or a position you hold, is in.", 403];
  if (/^conflict/.test(first)) return [SAY.busy, 503];
  if (/not found|names no thread|closed and was moved/i.test(first)) return [SAY.missing, 404];
  if (/^permission denied|read-only|read only|insufficient/i.test(first)) return [SAY.readOnly, 403];
  if (/in the last hour/.test(first)) return ["You've sent a lot here in the last hour. Try again later.", 429];
  if (/no verified destination|mail folder note for position mail|no position in the org chart|no role here/.test(first)) return [SAY.badSeat, 409];
  if (/left this note's mail|nobody joined|is not a member of this note's mail/.test(first)) return [SAY.left, 409];
  // The workspace's own asks policy is written for people too (`asks/askPolicy.js`); its note's path is for an agent.
  const policy = /^refused: (.*\bask\b.*?) \([^()]*asks\.md: \w+\)$/.exec(first);
  if (policy) return [`${policy[1]}.`, 403];
  return [SAY.busy, 400];
}

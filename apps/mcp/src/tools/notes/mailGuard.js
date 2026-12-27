/** The loop guards of note mail: who may interrupt, how many lines an hour, how deep asks go. `mail.js` runs them on each line. */
import mail from "../../../../../packages/shared/src/mail.cjs";
import { rootOf } from "./mailThread.js";

const { EVERYONE, MAX_ASK_DEPTH, MAX_PER_PAIR_PER_HOUR, SILENT_KINDS, askDepth, pairCount } = mail;

/** One save's lines are a millisecond apart (`moreLines.js`), which no two sends are: they count as the one send they were. */
const sends = (events) => events.filter((event, index) => event.kind !== "mail" || events[index - 1]?.from !== event.from || Date.parse(event.at) - Date.parse(events[index - 1].at) !== 1);

/** How many lines a sender may add to a thread after a person's newest line there, whatever the hourly count: a reply, its answer and a correction. */
const REPLIES_PER_PERSON_LINE = 3;

/**
 * Whether a line answering `replyTo` is a reply a person is waiting for: it goes to them or to everyone, never to another
 * agent, a person wrote in the thread within the hour, and `from` has sent fewer than `REPLIES_PER_PERSON_LINE` there
 * since. A person's lines are the ones signed `@handle`, which `mailName` lets no agent join as, so agents alone never
 * pass the hourly count this way.
 */
function answersPerson({ events, from, to, replyTo, now }) {
  const root = replyTo && (to === EVERYONE || to.startsWith("@")) ? rootOf(events, replyTo) : null;
  if (!root) return false;
  const thread = events.filter((event) => event.kind === "mail" && (event.at === root || event.replyTo === root));
  const newest = thread.findLastIndex((event) => event.from.startsWith("@") && event.from !== from && !SILENT_KINDS.includes(event.mailKind) && Date.parse(event.at) > now - 60 * 60_000);
  return newest !== -1 && thread.slice(newest + 1).filter((event) => event.from === from).length < REPLIES_PER_PERSON_LINE;
}

/**
 * Whether one line may be sent, from the note's own mail: null, or why not.
 *
 * - An interrupt only from Tex's own turn (`role: "tex"`, set by the gateway
 *   from the grant, never an argument), and only to one name. A person
 *   interrupts from the app or by texting Tex; another agent's words vouch
 *   for nothing, so an agent never stops another.
 * - Loop guards: at most `MAX_PER_PAIR_PER_HOUR` lines from one sender to
 *   one recipient an hour, and asks at most `MAX_ASK_DEPTH` deep, so two
 *   agents answering or asking each other forever stop here. A reply a person
 *   is waiting for is never held by the count (`answersPerson`).
 */
export function mailGuard({ events, from, to, mailKind, role, now, settles = false, replyTo = null }) {
  if (mailKind === "interrupt" && role !== "tex") return "only Tex or the person can interrupt an agent; send this as a note or an ask instead";
  if (mailKind === "interrupt" && to === EVERYONE) return "an interrupt goes to one name that joined, never to everyone";
  // A close is not counted: it asks nobody, and thirty old asks in one note may be closed at once.
  if (mailKind !== "close" && !settles && !answersPerson({ events, from, to, replyTo, now }) && pairCount(sends(events), from, to, now) >= MAX_PER_PAIR_PER_HOUR) {
    return `you already sent ${MAX_PER_PAIR_PER_HOUR} messages to ${to} on this note in the last hour; wait, or tell the person what you need`;
  }
  if (mailKind === "ask" && askDepth(events, from) > MAX_ASK_DEPTH) {
    return `asks go at most ${MAX_ASK_DEPTH} deep: answer the ask you were sent, or send this as a note`;
  }
  return null;
}

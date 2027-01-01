/** What the page says and in what order: pure, so each rule has its own test. */

import { interactionOf } from "@context/sdk/interactions";
import { baseName, displayName } from "../../../files/paths";
import type { Answered, AskRow, AsksPage, ChatRow, ClosedRow, MessageRow, PeopleMap, ThreadRow } from "./types";
import { shownName } from "./names";
import { chatPlainText } from "../../../../tex/chat/appChatMarkdown";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Put together here: `toLocaleTimeString` builds a formatter each call, a quarter of the time a list took to draw. */
const clockOf = (date: Date) => `${date.getHours() % 12 || 12}:${String(date.getMinutes()).padStart(2, "0")} ${date.getHours() < 12 ? "AM" : "PM"}`;

function dayOf(date: Date, now: number): "Today" | "Yesterday" | string {
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return "Today";
  const before = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (date.toDateString() === before.toDateString()) return "Yesterday";
  const day = `${MONTHS[date.getMonth()]} ${date.getDate()}`;
  return date.getFullYear() === today.getFullYear() ? day : `${day}, ${date.getFullYear()}`;
}

/** Beside a row: the clock today, else the day. */
export function rowTime(at: string, now: number): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const day = dayOf(date, now);
  return day === "Today" ? clockOf(date) : day;
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The heading a done topic sits under: this week, earlier this month, or the month it was last written in. */
export function doneGroup(at: string, now: number): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "Earlier";
  const today = new Date(now);
  if (now - date.getTime() < 7 * 24 * 60 * 60 * 1000) return "This week";
  const month = MONTH_NAMES[date.getMonth()]!;
  if (date.getFullYear() !== today.getFullYear()) return `${month} ${date.getFullYear()}`;
  return date.getMonth() === today.getMonth() ? `Earlier in ${month}` : month;
}

/** Over a message: the clock today, else the day and the clock. */
export function messageTime(at: string, now: number): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const day = dayOf(date, now);
  return day === "Today" ? clockOf(date) : `${day}, ${clockOf(date)}`;
}

/** "1:12 PM", under a day's own heading. */
export function clockAt(at: string): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : clockOf(date);
}
export const dayAt = (at: string, now: number): string => dayOf(new Date(at), now);

/** "noon", "3 PM", or "yesterday" for a deadline already past. */
export function dueWords(at: string, now: number): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "Late";
  const day = dayOf(date, now);
  if (day !== "Today") return `Was due ${day === "Yesterday" ? "yesterday" : day}`;
  const clock = clockOf(date);
  return `Was due at ${clock === "12:00 PM" ? "noon" : clock.replace(":00", "")}`;
}

/** The name an id has, or "someone" when the answer did not name it. Never the id itself. */
export const nameOf = (id: string | null | undefined, people: PeopleMap): string => {
  const party = id ? people[id] : undefined;
  return party === undefined ? "someone" : shownName(party);
};

/** A page by its file's name, or by its folder's where the file is only "about": "bot-characters/about.md" is Bot characters. */
export function pageName(path: string): string {
  const parts = path.split("/").filter((each) => each !== "");
  const front = /^(about|index|readme)\.md$/i.test(parts[parts.length - 1] ?? "") && parts.length > 1;
  const name = displayName(front ? parts[parts.length - 2]! : baseName(path)).replace(/[-_]+/g, " ").trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * Whether a message was written by an app for its person: "Claude · @ada" is Claude's. What a person sends from this
 * page is signed too, "Context this app · @ada", and those are their own words.
 */
export function appOf(app: string | null | undefined): string | null {
  const first = (app ?? "").split(" · ")[0]?.trim() ?? "";
  if (/^context \(?this app\)?$/i.test(first)) return null;
  return /^claude\b/i.test(first) ? "Claude" : first === "" ? null : first;
}

/** How many of a chat's open threads are not read, as its row says it: "3", "99+", or null for none or a chat not counted. */
export const unreadWords = (row: Pick<ChatRow, "unread" | "unread_count">): string | null =>
  !row.unread || !row.unread_count ? null : row.unread_count > 99 ? "99+" : String(row.unread_count);

/** Waiting ones first, then the newest; the order inside each stays what the server sent when times tie. */
export function orderChats(chats: readonly ChatRow[]): ChatRow[] {
  const first = (row: ChatRow) => (row.waiting_on_you || row.overdue === true ? 0 : 1);
  return [...chats].sort((a, b) => first(a) - first(b) || b.last_at.localeCompare(a.last_at));
}

/**
 * The saved list with the current answers in it: a row on screen keeps its place and new ones go under the last, so
 * nothing moves under a finger. The page is put in order the next time it is opened.
 */
export function keepOrder<T>(shown: readonly T[], fresh: readonly T[], key: (each: T) => string): T[] {
  const now = new Map(fresh.map((each) => [key(each), each]));
  const kept = shown.flatMap((each) => {
    const current = now.get(key(each));
    now.delete(key(each));
    return current === undefined ? [] : [current];
  });
  return [...kept, ...now.values()];
}

/** Rows joined with the next page, each once: mail arriving mid-scroll can send one again. */
export function join<T>(have: readonly T[], more: readonly T[], key: (each: T) => string): T[] {
  const known = new Set(have.map(key));
  return [...have, ...more.filter((each) => !known.has(key(each)))];
}

/** Those that wait first, but for one the reader put off (`off`), then the newest. */
export function orderThreads(threads: readonly ThreadRow[], off: (row: ThreadRow) => boolean = () => false): ThreadRow[] {
  const first = (row: ThreadRow) => (row.waiting_on !== null && !off(row) ? 0 : 1);
  return [...threads].sort((a, b) => first(a) - first(b) || b.last_at.localeCompare(a.last_at));
}

/** Late first, then the newest. */
export const orderAsks = (asks: readonly AskRow[]): AskRow[] =>
  [...asks].sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.since.localeCompare(a.since));

/** Answers first, then sign-offs. Within each section keep the assistant's picks first.
 * Keyboard focus and the list must use the same order. */
export const mineGroups = (asks: readonly AskRow[]) => {
  const rows = orderAsks(asks);
  const answers: AskRow[] = [];
  const accepts: AskRow[] = [];
  const stale: AskRow[] = [];
  for (const row of rows.sort((a, b) => Number(b.looked != null) - Number(a.looked != null))) {
    const request = interactionOf(row);
    (request.stale ? stale : request.next === "accept" ? accepts : answers).push(row);
  }
  return { answers, accepts, stale };
};
export const orderMine = (asks: readonly AskRow[]): AskRow[] => {
  const { answers, accepts, stale } = mineGroups(asks);
  return [...answers, ...accepts, ...stale];
};

/** What was put off, the first back first. */
export const orderLater = (asks: readonly AskRow[]): AskRow[] => [...asks].sort((a, b) => (a.back_at ?? "").localeCompare(b.back_at ?? ""));

/** Every ask as the page lists them. */
export const asksInOrder = ({ you, directs, team, later }: Pick<AsksPage, "you" | "directs" | "team" | "later">): AskRow[] => [...orderMine(you), ...orderLater(later), ...orderAsks([...directs, ...team])];

/** What a message asks: its last question, or all of it where it has none. */
export function questionOf(said: string): string {
  const text = chatPlainText(said).trim();
  const asks = text.match(/[^.!?]*\?(?=\s|$)/g)?.map((each) => each.trim()).filter((each) => each.length > 1) ?? [];
  // "All right?" alone says nothing, so a very short one keeps what is before it.
  const last = asks.at(-1);
  return last === undefined || last.length < 16 ? text : last;
}

/** "Marlow answered: the slip is clear", or "Marlow can’t do this: no crane until Friday". */
const answeredWords = (name: string, answer: Answered, said: string): string => {
  const words = chatPlainText(said).replace(/\s+/g, " ").trim();
  return `${name === "someone" ? "Someone" : name} ${answer === "cant" ? "can’t do this" : "answered"}${words === "" ? "" : `: ${words}`}`;
};

/** "Steve Jobs asked: see the brief now?", and in which chat where it is a named group. */
export const askedWords = ({ from, title, excerpt = "", answer, by, interaction }: AskRow, people: PeopleMap): string =>
  answer !== undefined && by === "finished" ? `${nameOf(from, people).replace(/^someone$/, "Someone")} ${excerpt === "" ? "marked it done" : excerpt}` :
  answer !== undefined ? answeredWords(nameOf(from, people), answer, interaction?.body || excerpt) :
  `${nameOf(from, people)} asked${title == null ? "" : ` in ${title}`}: ${questionOf(excerpt)}`;

/** Whoever is waited on has sent an update, and still owes the answer (Dev, 2026-12-24). */
function updatedWords(id: string, people: PeopleMap): string {
  const name = nameOf(id, people);
  return `${name === "someone" ? "Someone" : name} replied, not done yet`;
}

/** "Marlow owes Juniper an answer", for an ask on somebody else. */
export function owesWords({ from, waiting_on, progress, answer }: AskRow, me: string, people: PeopleMap): string {
  if (answer !== undefined) return acceptWords(waiting_on, people);
  if (progress === true) return updatedWords(waiting_on, people);
  if (from === "" || from === waiting_on || people[from] === undefined) return `Waiting on ${nameOf(waiting_on, people)}`;
  return `${nameOf(waiting_on, people)} owes ${from === me ? "you" : nameOf(from, people)} an answer`;
}

const acceptWords = (id: string, people: PeopleMap): string => `Waiting for ${nameOf(id, people)} to accept`;

/** A thread's second line, and whether it is a wait (drawn with the waiting mark). */
export function threadLine(row: ThreadRow, me: string, people: PeopleMap, two: boolean): { words: string; waiting: boolean } {
  if (row.refused === true) return { words: NOT_GONE, waiting: true };
  if (row.state === "closed") return { words: closedWords(row, me, people), waiting: false };
  if (row.archived === true) return { words: row.waiting_on === null ? "Archived" : `Archived. ${threadLine({ ...row, archived: undefined }, me, people, two).words}`, waiting: false };
  if (row.answer !== undefined && row.waiting_on !== null) return { words: row.waiting_on === me ? answeredWords(nameOf(row.last_from, people), row.answer, row.excerpt) : acceptWords(row.waiting_on, people), waiting: true };
  if (row.waiting_on === me) return { words: "Waiting on you", waiting: true };
  if (row.waiting_on !== null && row.progress === true) return { words: updatedWords(row.waiting_on, people), waiting: true };
  if (row.waiting_on !== null) return { words: `Waiting on ${nameOf(row.waiting_on, people)}`, waiting: true };
  const app = appOf(row.last_app);
  const by = row.last_from === me ? (app === null ? "You: " : `${app}, for you: `) : two ? `${nameOf(row.last_from, people)}: ` : "";
  return { words: by + row.excerpt, waiting: false };
}

export function closedWords(row: Pick<ThreadRow, "closed_by" | "reason">, me: string, people: PeopleMap): string {
  if (row.closed_by === null) return "Done after a quiet day";
  const how = row.reason === null ? "Marked done" : TAKEN_BACK.test(row.reason) ? "Taken back" : row.reason === "Accepted" ? "Accepted" : "Marked done";
  return `${how} by ${row.closed_by === me ? "you" : nameOf(row.closed_by, people)}`;
}
/** How the close of an ask its asker took back starts (`apps/mcp/src/workspaceStore/mailStanding.js`). */
const TAKEN_BACK = /^Taken back(?:: |$)/;

/** What a close line says for its reason, or null: with none given, the line is the word "closed" (`mailThread.js`). */
export const closeReason = (text: string): string | null => (/^(closed|accepted|taken back)?$/i.test(text.trim()) ? null : text.trim().replace(TAKEN_BACK, ""));

/** A topic that was handed over: who has it, and the link to where, or null for any other close (`mailHand.js` writes it). */
export function handedTo(text: string): { name: string; href: string | null } | null {
  const found = /^Handed to ([^\n]{1,80}?)(?: \(answer: ((?:https?:\/\/|\/)\S+)\))?$/.exec(text.trim());
  return found === null ? null : { name: found[1]!, href: found[2] ?? null };
}

/** Whose ask it was, who closed it and why: "From Bram. Juniper closed it: the berth is booked." A rule of theirs signs as them, and is said as the rule. */
export function closedLine(row: Pick<ClosedRow, "from" | "closed_by" | "reason" | "rule">, me: string, people: PeopleMap): string {
  const closer = row.rule !== null && row.closed_by === me ? "Your rule" : whoOf(row.closed_by, me, people);
  const own = row.from === row.closed_by;
  // Nobody chose this one: whoever it is signed as, it closed for want of a reply.
  const by = row.rule?.company === true ? `${row.from === "" ? "" : `From ${nameOf(row.from, people)}. `}Closed by itself` : own ? `${closer} closed their own ask` : `${row.from === "" ? "" : `From ${nameOf(row.from, people)}. `}${closer} closed it`;
  const why = chatPlainText(row.reason ?? "").replace(/\s+/g, " ").trim();
  return why === "" ? by : `${by}: ${why}`;
}
/** Who opened it again. What they said is drawn under it. */
export const reopenedLine = (how: NonNullable<ClosedRow["reopened"]>, me: string, people: PeopleMap): string =>
  how.by === me ? "Open again, back in Needs you" : `${whoOf(how.by, me, people)} opened it again. Back in Needs you`;

function whoOf(id: string, me: string, people: PeopleMap): string {
  const name = id === me ? "you" : nameOf(id, people);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

/** The words of a snippet around `q`, split so the match can be marked. */
export function marked(text: string, q: string): { before: string; hit: string; after: string } {
  const at = q === "" ? -1 : text.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return { before: text, hit: "", after: "" };
  const cut = at > 24;
  const before = cut ? `… ${text.slice(at - 24, at).replace(/^\S*\s/, "")}` : text.slice(0, at);
  return { before, hit: text.slice(at, at + q.length), after: text.slice(at + q.length) };
}

/** Under a thread's last question: who it waits on and since when, or when it was answered. */
export function tailWords(thread: Pick<ThreadRow, "state" | "waiting_on" | "since" | "progress" | "answer">, me: string, people: PeopleMap, now: number): string | null {
  if (thread.state === "closed" || thread.waiting_on === null) return null;
  if (thread.answer !== undefined) return thread.waiting_on === me ? "Accept it, or ask again" : acceptWords(thread.waiting_on, people);
  if (thread.waiting_on !== me && thread.progress === true) return updatedWords(thread.waiting_on, people);
  const who = thread.waiting_on === me ? "you" : nameOf(thread.waiting_on, people);
  return `Waiting on ${who}${thread.since === null ? "" : ` since ${messageTime(thread.since, now)}`}`;
}

/** The message a wait is about: the last ask to whoever it waits on, never their own line opening it again. `messages` is oldest first. */
export function waitedMessage(messages: readonly MessageRow[], waitingOn: string | null): MessageRow | null {
  if (waitingOn === null) return null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const each = messages[i]!;
    if (each.kind === "ask" && each.to === waitingOn && each.from !== waitingOn) return each;
  }
  return null;
}

/** For each of `from`'s questions `me` has since answered: when. `messages` is oldest first. */
export function answeredAt(messages: readonly MessageRow[], me: string): Record<string, string> {
  const out: Record<string, string> = {};
  let open: string[] = [];
  for (const each of messages) {
    if (each.from === me && each.kind !== "topic" && each.kind !== "close") {
      if (open.length > 0) out[open[open.length - 1]!] = each.at;
      open = [];
    } else if (each.kind === "ask" && each.to === me) open.push(each.message);
  }
  return out;
}

/** On a thread or a chat holding something the server would not take. */
export const NOT_GONE = "Didn’t send";
/** What is said of a send that gave no reason of its own. */
export const NOT_SENT = "Couldn’t send. Try again in a moment.";
/** What is said when no answer came: it may have gone, so it is never called unsent. */
export const MAY_HAVE_SENT = "We can’t tell if that sent. Check the thread before you try again.";
/** What is said offline when the device has no room to keep a message until it can go. */
export const OFFLINE_AND_FULL = "You’re offline and this device is full. Send this when you’re back online.";
/** Under a message the server refused: why, or only that it did not go where it gave no reason. */
export const refusedWords = (problem: string, tabOnly = false): string => `${problem === NOT_SENT ? `${NOT_GONE}.` : `${NOT_GONE}. ${problem}`}${tabOnly ? " Keep this tab open until you send it again." : ""}`;

/** Under a message that has not gone yet. It is only "sending" once there is something to send it over. */
export const unsentWords = (offline: boolean, tabOnly = false): string =>
  tabOnly ? `${offline ? "Waiting to send" : "Sending"}. Keep this tab open until it goes.` : offline ? "Waiting to send. It goes when you’re back online." : "Sending";

/** Under each question the reader has answered: when, or that the answer has not gone yet. */
export function answerWords(messages: readonly MessageRow[], me: string, now: number, offline = true): Record<string, string> {
  const gone = answeredAt(messages.filter((each) => each.unsent === undefined), me);
  const all = answeredAt(messages.filter((each) => each.unsent === undefined || each.unsent.problem === null), me);
  return Object.fromEntries(Object.keys(all).map((id) => [id, gone[id] === undefined ? (offline ? "Your answer is waiting to send" : "Sending your answer") : `You answered at ${messageTime(gone[id]!, now)}`]));
}

/** Why Send did nothing, and which field needs words. A subject is the writer's to give or leave (Dev, 2026-12-24). */
export function missing(mail: { subject: string | null; words: string }): { field: "subject" | "words"; say: string } | null {
  if (mail.words.trim() !== "") return null;
  return { field: "words", say: mail.subject !== null && mail.subject.trim() !== "" ? "Write a message to send this." : "" };
}

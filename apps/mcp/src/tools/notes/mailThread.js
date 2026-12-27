/**
 * Threads in agent mail, where a line is sent (`projects/mail-threading/about.md`, draft 3, approved 2026-12-02; the
 * states are `packages/shared/src/texShared/mailThreads.cjs`).
 *
 * In a bot's or an area's mail (`<folder>/mail/<sender>.md`) every line opens a thread with a `topic` or answers one
 * with `reply_to`. A bot's line with neither is refused, and the refusal names the fix and the newest open threads to
 * reply in. Never refused (§2): a reply and a close. Elsewhere a topic is welcome and never needed: a job note's mail
 * stays as it was.
 *
 * Mail from people and their own AI clients (any connection not bound as a bot) was never refused either, and its
 * thread was named by its first words (Q7). With new Agent Mail on (`subjects`, SUPA-292) it is held to the same rule,
 * and a new thread needs a message as well as a subject (Seyi, 2026-12-22: "this should enforce having a mail subject
 * and body like regular mail does"). Tex's own connections are exempt by name: its chat has no subject.
 *
 *   write { action: "mail", path, args: { text, to, topic } }                 opens a thread
 *   write { action: "mail", path, args: { text, reply_to: "t_8f2" } }         answers one (a message's time works too)
 *   write { action: "mail", path, args: { text, reply_to, kind: "ack" } }     noted: wakes nobody, changes nothing
 *   write { action: "mail", path, args: { close: "t_8f2", reason?, where? } } closes it
 *   write { action: "mail", path, args: { rename: "t_8f2", topic } }          its opener renames it
 *   write { action: "mail", path, args: { text, topic, standing: true } }     a scheduled job's one thread: opened the
 *                                                                              first time, answered in after that
 *
 * Since launch (`THREADS_ENFORCED`, 2026-12-03), a bot's line with neither a topic nor a thread is refused, and the
 * refusal and the sender's next try are counted for the first-retry fix rate.
 */

import projectMail from "../../../../../packages/shared/src/projectMail.cjs";
import mail from "../../../../../packages/shared/src/mail.cjs";
import threads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import { AGENT_MAIL_NOTE as DIRECT_OR_FOLDER_NOTE } from "../../mail/botPairs.js";

/**
 * New lines grouped by their thread, each group headed by the thread's id, name and how it stands, threads in the
 * order their newest line came; the lines inside keep the note's order.
 */
export function byThread(lines, events, now = Date.now(), path = null) {
  const states = new Map(threads.threadsOf(events, now, path).map((thread) => [thread.id, thread]));
  const groups = new Map();
  for (const line of lines) {
    const key = typeof line.thread === "string" ? line.thread : "";
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  const ordered = [...groups.entries()].sort((a, b) => Date.parse(a[1].at(-1).at) - Date.parse(b[1].at(-1).at));
  return ordered
    .map(([id, group]) => {
      const thread = states.get(id);
      const stands = thread === undefined ? "" : thread.state === "waiting" ? `waiting on ${thread.waitingOn}` : thread.state;
      const head = thread === undefined ? "Not in a thread:" : `${id} ${threads.titleOf(thread)} (${stands}):`;
      return [head, ...group.map(describeThreaded)].join("\n");
    })
    .join("\n");
}

/**
 * Whether a bot's line with neither a topic nor a thread is refused. On since launch (Dev2, 2026-12-03), once the
 * dry run read no scripted sender without a topic (§5); chat bots are refused and retry.
 */
export const THREADS_ENFORCED = true;

/** What a person, or their own AI app, is told when a new thread has no subject, or no message. */
export const NEEDS_SUBJECT = 'refused: a new thread needs a subject. Add topic: "<what this is about>", or answer a thread with reply_to: "<thread id>", then send again';
export const NEEDS_MESSAGE = "refused: a new thread needs a message as well as a subject. Add text, then send again";

const { isProjectMailNote } = projectMail;
/**
 * A note directly in a `mail/` folder, or a direct conversation (`mail/direct/pos-A--pos-B.md`, SUPA-234, or
 * `inbox/mail/direct/bot-a--bot-b.md`, `mail/botPairs.js`).
 */
const FOLDER_OR_DIRECT = DIRECT_OR_FOLDER_NOTE;
/**
 * Agent mail, where threads are required and every agent line says what it used: a note directly in a `mail/` folder,
 * a position conversation, or a project's own `mail.md` (`packages/shared/src/projectMail.cjs`). Kept as `{test}` so
 * every reader of the old pattern reads the same.
 */
export const AGENT_MAIL_NOTE = Object.freeze({ test: (path) => typeof path === "string" && (FOLDER_OR_DIRECT.test(path) || isProjectMailNote(path)) });

/** Whether `args.mail` is a thread close (`close: "t_8f2"`), as against a bot's won't-reply (`close: true`). */
export const isThreadClose = (request) => request !== null && typeof request === "object" && typeof request.close === "string";

/** A `close` or `rename` request as the line it writes: `{ request }` for the ordinary send, or `{ error }`. */
export function threadLineRequest(request) {
  if (isThreadClose(request)) {
    const extra = ["join", "text", "to", "kind", "reply_to", "topic", "standing", "rename", "wait", "read_only", "device"].find((key) => request[key] !== undefined);
    if (extra) return { error: `mail.close with a thread id goes alone with reason and where: drop ${extra}, then close again` };
    const reason = optionalWords(request.reason, 200, "mail.reason is a short phrase saying why, such as \"shipped\"");
    if (reason.error) return reason;
    const where = optionalWords(request.where, 300, "mail.where is where the answer went: a note path or a link");
    if (where.error) return where;
    const text = [reason.value ?? "closed", ...(where.value ? [`(answer: ${where.value})`] : [])].join(" ");
    return { request: { text, reply_to: request.close, kind: "close", ...(request.cant === true ? { cant: true } : {}), ...(request.used === undefined ? {} : { used: request.used }), ...(request.as === undefined ? {} : { as: request.as }) } };
  }
  if (request.rename !== undefined) {
    if (typeof request.rename !== "string") return { error: 'mail.rename is the id of your thread, such as "t_8f2", with topic: the new one' };
    const extra = ["join", "text", "kind", "reply_to", "close", "standing", "wait", "read_only", "device"].find((key) => request[key] !== undefined);
    if (extra) return { error: `mail.rename goes alone with topic: drop ${extra}, then try again` };
    const cleaned = threads.cleanTopic(request.topic);
    if (cleaned.error) return cleaned;
    return { request: { text: cleaned.topic, reply_to: request.rename, kind: "topic", ...(request.used === undefined ? {} : { used: request.used }), ...(request.as === undefined ? {} : { as: request.as }) } };
  }
  return { request };
}

function optionalWords(value, max, error) {
  if (value === undefined) return { value: null };
  if (typeof value !== "string" || value.trim() === "" || value.length > max || /[\u0000-\u001f]/.test(value)) return { error };
  return { value: value.trim() };
}

/** The opener's time a `reply_to` names, by thread id (`t_8f2`) or by any message's time; or null when it names none. */
export function rootOf(events, replyTo) {
  const lines = events.filter((event) => event.kind === "mail");
  const named = /^t_[a-z0-9]{4}$/.test(replyTo) ? lines.find((event) => event.thread === replyTo && event.replyTo === null) : lines.find((event) => event.at === replyTo);
  if (named === undefined) return null;
  return named.replyTo ?? named.at;
}

/**
 * Where one new line goes: `{ replyTo, text }` to send (its root's time, and the text with its topic in front), or
 * `{ error }`, or, for a line launch would refuse, `{ replyTo: null, text, wouldRefuse }` while the dry run lasts.
 *
 * `standing` (with `topic`) is a scheduled job's standing thread (draft 3 §5: "a sender that runs on a schedule reuses
 * one standing thread per job"): the open thread of that topic gets the line as a reply, and only when there is none
 * does the line open it, so a daily run never opens a thread a day.
 *
 * A `reply_to` that names no thread here answers `unknown: true` beside its error, for a thread that was moved to the
 * archive (`mailArchived.js`).
 *
 * `subjects` holds everyone but Tex (`tex`) to the rule bots are held to: a new thread has a subject and a message.
 *
 * @param {{ events: any[], path: string, from: string, mailKind: string, text: string, topic?: unknown, standing?: boolean, replyTo: string|null, bot: boolean, tex?: boolean, subjects?: boolean, now?: number, enforced?: boolean }} line
 */
export function fileLine({ events, path, from, mailKind, text, topic, standing = false, replyTo, bot, tex = false, subjects = false, now = Date.now(), enforced = THREADS_ENFORCED }) {
  const listed = threads.threadsOf(events, now, path);
  const silent = mail.SILENT_KINDS.includes(mailKind);
  if (replyTo !== null) {
    if (topic !== undefined && mailKind !== "topic") return { error: "pass topic or reply_to, not both: a reply is in its thread's topic already" };
    const root = rootOf(events, replyTo);
    if (root === null) {
      return { error: `mail.reply_to names no thread in this note: pass a thread id such as "t_8f2" or a message's time, as fetch { args: { mail: "all" } } lists them, then send again`, unknown: true };
    }
    if (mailKind === "topic") {
      const opener = events.find((event) => event.kind === "mail" && event.at === root);
      if (opener?.from !== from) return { error: `refused: only the thread's opener (${opener?.from ?? "its sender"}) renames it; reply in it instead` };
      const clash = threads.openWithTopic(listed.filter((thread) => thread.at !== root), text);
      if (clash) return { error: `the topic "${text}" is already open as ${clash.id}; pick another, or reply there` };
    }
    return { replyTo: root, text };
  }
  if (silent) return { error: `${mailKind === "ack" ? "an" : "a"} ${mailKind} line answers a thread: pass reply_to: "<thread id>", then send again` };
  const held = subjects && !tex && AGENT_MAIL_NOTE.test(path);
  if (held && text.trim() === "") return { error: NEEDS_MESSAGE };
  if (topic !== undefined) {
    const cleaned = threads.cleanTopic(topic);
    if (cleaned.error) return cleaned;
    const clash = threads.openWithTopic(listed, cleaned.topic);
    if (clash && standing) return { replyTo: clash.at, text };
    if (clash) return { error: `the topic "${cleaned.topic}" is already open as ${clash.id}: reply there with reply_to: "${clash.id}", or pick another topic` };
    return { replyTo: null, text: `[topic: ${cleaned.topic}] ${text}` };
  }
  if (!AGENT_MAIL_NOTE.test(path)) return { replyTo: null, text };
  // Until `subjects` is on, people's mail is not refused (Q7): a thread with no topic is named by its first words
  // wherever it is listed (`mailThreads.cjs` `titleOf`), so nothing is added to their line.
  if (!bot || from.startsWith("@")) return held ? { error: NEEDS_SUBJECT } : { replyTo: null, text };
  const refusal = threads.refusalText(listed, text);
  if (enforced) return { error: refusal, refused: true };
  return { replyTo: null, text, wouldRefuse: refusal };
}

/**
 * One line as an agent reads it, with the thread it is in (`[t_8f2]` on an opener, `[in t_8f2]` on a reply), so a bot
 * that resumes from this answer can reply without another read (draft 3 §2). The rest is `describeEntry`'s, which
 * mirrors the note's own line.
 */
export function describeThreaded(event) {
  const line = mail.describeEntry(event);
  if (event.kind !== "mail" || typeof event.thread !== "string") return line;
  const cut = line.indexOf(": ");
  if (cut < 0) return line;
  return `${line.slice(0, cut)} [${event.replyTo ? "in " : ""}${event.thread}]${line.slice(cut)}`;
}

/**
 * `read_note`'s `mail` argument: a note's mail instead of its text. It lived at the foot of `mail.js`, the send path;
 * it is its own file so the reads can change without touching a send (SUPA-292, "Load mail fast for the page and
 * bots").
 *
 *   mail: true | "new"   what is new for the caller's mailbox, by thread
 *   mail: "all"          every message
 *   mail: "threads"      the note's threads, open ones (or closed, with `closed: true`), a page at a time
 *   mail: "t_…"          one thread's messages, the newest page first to come (`next` for earlier ones)
 *
 * New mail, threads and one thread are answered from the workspace's mail rows where they are on and up to date with
 * the note (`mail/rowsRead.js`), so the note is not read. Anywhere else the note itself is read, and says the same.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import { askMailRows } from "../../mail/rowsRead.js";
import { showed } from "../../mail/threadsShown.js";
import { mailRowsOn } from "../../workspaceStore/mailRows/switch.js";
import { normalizePath } from "../../notes/paths.js";
import { attachedLine } from "../../notes/noteFiles.js";
import { toolError, toolText } from "../results.js";
import { parseRead } from "./comment.js";
import { toolReadNote } from "./read.js";
import { effectiveVisibility } from "../../privacy/engine.js";
import { mailboxFor, members } from "./mail.js";
import { byThread, describeThreaded } from "./mailThread.js";

const { newFor, parseMail } = mail;
const { excerptOf, threadsOf, titleOf } = mailThreads;

/** The most entries one read returns: the newest ones. */
export const READ_LIMIT = 100;
const THREAD_ID = /^t_[0-9a-z]{1,16}$/;

const iso = (at) => new Date(at).toISOString();
/** A thread's id as its note writes it: a row's names its note first. */
const short = (id) => id.slice(id.lastIndexOf(":") + 1);
const stands = (thread) => (thread.state === "waiting" && thread.waiting_on ? `waiting on ${thread.waiting_on}` : thread.state);
const headOf = (thread) => `${short(thread.thread)} ${thread.topic || thread.excerpt || "(no topic)"} (${stands(thread)})`;

/** A row's message as one line of the note's mail reads (`mail.cjs` `describeEntry`), its words indented under it. */
function lineOf(message) {
  const who = message.app ? `${message.from} (${message.app})` : message.from;
  const kind = ["ask", "ack", "close", "topic"].includes(message.kind) ? ` [${message.kind}]` : "";
  const used = typeof message.used === "number" ? ` [used ${message.used}%]` : "";
  return `- ${iso(message.at)} ${who} to ${message.to ?? "everyone"}${kind}${used}: ${message.text.split("\n").join("\n  ")}`;
}

const threadLine = (thread) => `- ${headOf(thread)}, ${thread.count} message${thread.count === 1 ? "" : "s"}, last ${iso(thread.last_at)} from ${thread.last_from}${thread.topic && thread.excerpt ? `: ${thread.excerpt}` : ""}`;

/** The rows' answer to one ask by this note's path, or null: off, behind, not there, or not this reader's to see. */
async function fromRows(store, scope, rules, overrides, asked) {
  const { answer } = await askMailRows(store, store.actor, asked, { scope, rules, overrides, names: store.objectReading?.names }).catch(() => ({}));
  return answer ?? null;
}

/** How to open the pictures and files these messages carry, when they do. */
const attached = (body, path) => attachedLine(body, path, { pictures: true });

const markRead = async (store, mailbox, through) => await store.mail.read(mailbox.mailboxId, through).catch(() => {});

/** What is new for `mailbox`, from the rows; null where the note has to be read. */
async function newFromRows(store, scope, rules, overrides, path, mailbox) {
  const answer = await fromRows(store, scope, rules, overrides, { ask: "new", path, name: mailbox.name, since: mailbox.readThrough ?? undefined });
  if (answer === null) return null;
  const { messages, threads } = answer;
  const groups = new Map();
  for (const message of messages) groups.set(message.thread, [...(groups.get(message.thread) ?? []), message]);
  const body = [...groups.entries()]
    .sort((a, b) => a[1].at(-1).at - b[1].at(-1).at)
    .map(([id, lines]) => [`${headOf({ thread: id, ...(threads[id] ?? { topic: null, state: "open" }) })}:`, ...lines.map(lineOf)].join("\n"))
    .join("\n");
  showed(store, path, messages);
  await markRead(store, mailbox, iso(answer.read_through));
  const heading = messages.length === 0 ? 'Nothing new for you. Pass mail: "threads" for the open threads, or mail: "all" to read everything.' : `New for you (${answer.more ? `the newest ${messages.length}` : messages.length}), by thread:`;
  const joined = answer.joined.length ? answer.joined.join(", ") : "nobody yet";
  return toolText(`etag: ${answer.etag}\npath: ${path}\nmail: joined: ${joined}\nyou: ${mailbox.name}${attached(body, path)}\n\n${heading}${body ? `\n${body}` : ""}`);
}

/** The note's open or closed threads, and one thread's messages, as the rows' answer or as read from the note. */
function threadsText(path, { threads, closed_count: closedCount, next }, closed) {
  const which = closed ? "closed" : "open";
  const heading = threads.length === 0 ? `No ${which} threads${next === undefined ? "" : " here"}.` : `${closed ? "Closed" : "Open"} threads, newest first. Read one with mail: "<its id>":`;
  const more = next ? `\n\nmore: pass next: ${JSON.stringify(next)}` : "";
  const others = !closed && closedCount > 0 ? `; ${closedCount} closed (closed: true lists them)` : "";
  return toolText(`path: ${path}\nmail: ${which} threads${others}\n\n${heading}${threads.length ? `\n${threads.map(threadLine).join("\n")}` : ""}${more}`);
}

function threadText(path, thread, messages, next) {
  const more = next ? `\n\nearlier messages: pass next: ${JSON.stringify(next)}` : "";
  const body = messages.map(lineOf).join("\n");
  return toolText(`path: ${path}\nthread: ${headOf(thread)}${attached(body, path)}\n\n${body}${more}`);
}

/** Threads or one thread off the note's own mail: the same answer, its newest `READ_LIMIT`, for a note with no rows. */
function fromNote(store, path, events, args) {
  const threads = threadsOf(events, Date.now(), path).map((thread) => {
    const lines = events.filter((event) => event.kind === "mail" && event.thread === thread.id);
    const last = lines.at(-1);
    return { thread: thread.id, topic: thread.topic, excerpt: excerptOf(last?.text ?? ""), state: thread.state, waiting_on: thread.waitingOn, last_at: Date.parse(thread.lastAt), last_from: last?.from ?? thread.from, count: lines.length, name: titleOf(thread), lines };
  });
  if (args.mail === "threads") {
    const closed = args.closed === true;
    const listed = threads.filter((thread) => (thread.state === "closed") === closed).sort((a, b) => b.last_at - a.last_at).slice(0, READ_LIMIT);
    return threadsText(path, { threads: listed, closed_count: threads.filter((thread) => thread.state === "closed").length }, closed);
  }
  const thread = threads.find((each) => each.thread === args.mail);
  if (thread === undefined) return toolError(`no thread ${args.mail} in this note's mail: list them with mail: "threads", then pass one's id`);
  const messages = thread.lines.slice(-READ_LIMIT).map((event) => ({ at: Date.parse(event.at), from: event.from, to: event.to, app: event.app, used: event.used, kind: event.mailKind, text: event.text }));
  showed(store, path, messages.map((message) => ({ thread: thread.thread, at: message.at })));
  return threadText(path, { ...thread, topic: thread.name }, messages, null);
}

/** Threads, or one thread, a page at a time. */
async function readThreads(store, scope, rules, overrides, args) {
  const path = typeof args.path === "string" ? normalizePath(args.path) : null;
  const closed = args.closed === true;
  const next = args.next ?? undefined;
  if (path !== null) {
    if (args.mail === "threads") {
      const answer = await fromRows(store, scope, rules, overrides, { ask: "threads", path, closed, next });
      if (answer !== null) return threadsText(path, answer, closed);
    } else {
      const answer = await fromRows(store, scope, rules, overrides, { ask: "thread", path, thread: args.mail, next });
      if (answer !== null) {
        showed(store, path, answer.messages.map((message) => ({ thread: answer.thread.thread, at: message.at })));
        return threadText(path, answer.thread, [...answer.messages].reverse(), answer.next);
      }
    }
  }
  if (next !== undefined) return toolError("that next is no longer good here: call it again without next");
  const read = await toolReadNote(store, scope, rules, overrides, args.path);
  if (read?.isError) return read;
  const parsed = parseRead(read);
  if (!parsed || !parsed.fields.etag) return toolError("this note has no mail: read it without mail, or join its mail first with mail { join }");
  return fromNote(store, parsed.fields.path, parseMail(parsed.body).events, args);
}

/**
 * `read_note`'s `mail` argument: the note's mail instead of its text. Every answer says who can open the note, right
 * under its path, as a read of the text does: Tex answers colleagues only from what the whole workspace can read, and
 * takes a read that does not say so as private (`checkInAsks.js` in Tex, SUPA-367).
 */
export async function toolReadMail(store, scope, rules, overrides, args) {
  const answer = await readMail(store, scope, rules, overrides, args);
  if (answer.isError) return answer;
  const [text, ...rest] = answer.content;
  const said = text.text.replace(/^path: (.+)$/m, (line, path) => `${line}\nvisibility: ${effectiveVisibility(path, rules, overrides)}`);
  return { ...answer, content: [{ ...text, text: said }, ...rest] };
}

async function readMail(store, scope, rules, overrides, args) {
  if (args.mail === "true") args = { ...args, mail: true };
  if (args.mail !== true && args.mail !== "all" && args.mail !== "new") {
    if (args.mail === "threads" || (typeof args.mail === "string" && THREAD_ID.test(args.mail))) return await readThreads(store, scope, rules, overrides, args);
    return toolError('mail must be true (new mail, or all of it without a mailbox), "new", "all", "threads", or a thread\'s id such as "t_8f2": pass one of those');
  }
  // New mail for a mailbox of this note, off the rows. Whatever they can't answer is read from the note below.
  const asked = args.mail !== "all" && typeof args.path === "string" && mailRowsOn(store.env) ? normalizePath(args.path) : null;
  const known = asked === null ? null : await mailboxFor(store, args, asked);
  if (known?.mailbox) {
    const answer = await newFromRows(store, scope, rules, overrides, asked, known.mailbox);
    if (answer !== null) return answer;
  }
  const read = await toolReadNote(store, scope, rules, overrides, args.path);
  if (read?.isError) return read;
  const parsed = parseRead(read);
  if (!parsed || !parsed.fields.etag) return toolError("this note has no mail: read it without mail, or join its mail first with mail { join }");
  const path = parsed.fields.path;
  const found = known !== null && asked === path ? known : await mailboxFor(store, args, path);
  if (found.error) return toolError(found.error);
  const { events } = parseMail(parsed.body);
  const mailbox = found.mailbox;
  const all = args.mail === "all" || !mailbox;
  if (args.mail === "new" && !mailbox) return toolError('mail: "new" needs your mailbox; pass mailbox, or mail: "all"');
  const chosen = all ? events : newFor(events, mailbox.name, mailbox.readThrough);
  const shown = chosen.slice(-READ_LIMIT);
  showed(store, path, shown.filter((event) => event.kind === "mail").map((event) => ({ thread: event.thread, at: Date.parse(event.at) })));
  const lines = [`etag: ${parsed.fields.etag}`, `path: ${path}`];
  const names = members(events);
  lines.push(`mail: ${events.filter((event) => event.kind === "mail").length} messages; joined: ${names.length ? names.join(", ") : "nobody yet"}`);
  if (mailbox) lines.push(`you: ${mailbox.name}`);
  const heading = all
    ? shown.length
      ? `All mail${chosen.length > shown.length ? ` (the newest ${shown.length} of ${chosen.length})` : ""}:`
      : "No mail on this note yet."
    : shown.length
      ? `New for you (${chosen.length}), by thread:`
      : `Nothing new for you. Pass mail: "all" to read everything.`;
  // New mail comes grouped by thread, each headed by how it stands (draft 3 §3); all of it stays in the note's order.
  const body = all ? shown.map(describeThreaded).join("\n") : byThread(shown, events, Date.now(), path);
  // Read through the newest entry this answer covered, so the footer goes
  // quiet until somebody writes again.
  if (mailbox && events.length) {
    const newest = events.reduce((max, event) => (Date.parse(event.at) > Date.parse(max) ? event.at : max), events[0].at);
    await markRead(store, mailbox, newest);
  }
  return toolText(`${lines.join("\n")}${attached(body, path)}\n\n${heading}${body ? `\n${body}` : ""}`);
}

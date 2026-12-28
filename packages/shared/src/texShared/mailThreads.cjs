/**
 * Mail threads: where each thread in one mail note stands (`projects/mail-threading/about.md`, draft 3, approved
 * 2026-12-02 by Sayo through Billy and by Seyi through Grok Bot).
 *
 * A thread is an opener and its replies (`[re <opener's time>]`, one level, `mail.cjs`). Its id is `t_` and four
 * characters taken from the opener's time (`mail.cjs` `threadIdOf`), so nothing is stored beside the note: every
 * state below is read again from the note's own lines, and the note stays the record.
 *
 * - An opener to one named reader is an **ask**: it waits on that reader. An opener to everyone is a **note**: nobody
 *   owes a reply and it is never scored (Billy's rule, 2026-12-01).
 * - A reply from the reader the thread waits on, back to the asker or to everyone, sets it **answered**.
 * - A reply that names another reader (`to: <bot>`) sets it **waiting** on that reader.
 * - A `close` line sets it **closed**; a later reply (not an ack) opens it again.
 * - A bot's plain note to a named reader in a thread already **answered** or **closed** asks nothing (SUPA-459:
 *   "Approved", "Merged" and "No answer needed" sent it back to waiting and woke the other bot). Only an ask or an
 *   interrupt asks again; a person's line is as before.
 * - An `ack` reply changes nothing and wakes nobody. A `topic` line from the opener renames the thread, the old topic
 *   kept in the note above it (Q1).
 * - A note thread, or an answered one, with no new line for 24 hours is closed by itself (Q2). An ask still waiting
 *   never is: it shows as the longest wait instead.
 *
 * - At launch, old mail is sorted (Dev2, 2026-12-03: "categorize old messages and rethread them, or archive them"): an
 *   ask with no topic, opened before `THREADS_LAUNCH_AT` and quiet for a day (`ARCHIVE_QUIET_MS`, as notes close themselves), is **closed as archived**
 *   (`archived: true`); one that moved more recently is carried over and keeps waiting as a thread. The note's lines
 *   are never changed: this is a reading, so the whole history stays in the note.
 *
 * - An **Answer** (`mail.cjs` `answerOf`, SUPA-493) settles only the ask it answers. The thread then waits on whoever
 *   asked, to accept it or ask again: it stays **waiting**, on them, with `answer` saying what came of the ask, and never
 *   closes by itself. An ask under another one (a question back) goes back to whoever still owes the one above.
 *
 * Every state carries the time it was reached (`since`), so a roll-up can say how long a thread has waited.
 *
 * Pure, CommonJS with its types beside it, read by the gateway, the app and Tex's copy of the shared code.
 */

"use strict";

const mail = require("./mail.cjs");
const { conversationSides } = require("./mailConversation.cjs");

const { EVERYONE, MAX_TOPIC, SILENT_KINDS } = mail;

/** How long a note thread or an answered one stays open with nothing new (Seyi, 2026-12-02: was 7 days). */
const AUTO_CLOSE_MS = 24 * 60 * 60 * 1000;
/** When threads launched: an untitled ask opened before this is old mail, sorted by `archiveOld`. */
const THREADS_LAUNCH_AT = "2026-12-03T15:47:00.000Z";
/** How long an old untitled ask must have been quiet to be archived rather than carried over. */
const ARCHIVE_QUIET_MS = 24 * 60 * 60 * 1000;
/** How many open threads a refusal names, newest first, before "N more" (Hermes, 2026-12-02). */
const REFUSAL_LIST = 5;

/** The kinds that ask somebody for something. */
const ASKING = ["ask", "interrupt"];

const isName = (to) => typeof to === "string" && to !== "" && to !== EVERYONE;

/**
 * A bot's plain note (no ask tag, not an interrupt) in a position conversation, addressed to a person's side. A person's
 * side is one a sender signed with an @handle writes from. Between two bots a named plain line still waits on the one
 * it names, as before. A person's own lines are never this: what a person writes to the bot's side still waits on it.
 */
function botNoteToPerson(sides, event) {
  if (sides === null || typeof event.from !== "string" || event.from.startsWith("@")) return false;
  if ((event.mailKind ?? "note") !== "note" || !isName(event.to)) return false;
  const to = sides.positionOf(event.to);
  if (to === null) return false;
  for (const [name, position] of sides.sides) if (position === to && name.startsWith("@")) return true;
  return false;
}

/**
 * A bot's plain note to one named reader in a thread already answered or closed, a note thread that closed itself
 * (`quietSince`, its line before this one) among them: nobody owes it an answer, and nobody is woken for it
 * (SUPA-459). Not so where an answer is still to come from its writer, though the thread reads answered: an ask to them
 * they have not written since (a question back), or their first line in a thread whose opener named several positions
 * (`also`). A line that itself names more (`also`) is for each of them.
 */
function settledNote(thread, event, sides, open, quietSince) {
  const quiet = thread.state === "open" && Date.parse(event.at) - Date.parse(quietSince) >= AUTO_CLOSE_MS;
  if (thread.state !== "answered" && thread.state !== "closed" && !quiet) return false;
  if ((event.mailKind ?? "note") !== "note" || !isName(event.to) || event.also?.length) return false;
  if (typeof event.from !== "string" || event.from.startsWith("@") || botNoteToPerson(sides, event)) return false;
  const { asked, writers } = open.get(thread);
  if (asked.some((name) => sameName(sides, name, event.from))) return false;
  return writers === null || writers.has(event.from);
}

const sameName = (sides, a, b) => (sides === null ? a === b : sides.same(a, b));

/** Keeps who was asked and has not written since, and, for a thread with `also`, who has written. */
function noteOpen(open, thread, event, sides) {
  if (SILENT_KINDS.includes(event.mailKind)) return;
  const entry = open.get(thread);
  entry.writers?.add(event.from);
  entry.asked = entry.asked.filter((name) => !sameName(sides, name, event.from));
  if (["ask", "interrupt"].includes(event.mailKind) && isName(event.to)) entry.asked.push(event.to);
}

/** Every such note in `events` (`parseMail(...).events`), where it stands (`settledNote`). */
function settledLines(events, place = null) {
  const found = new Set();
  // No time passes here (`NaN`): only what the lines before each one say.
  threadsOf(events, Number.NaN, place, found);
  return found;
}

/** Whether `line`, one of `events`, is such a note. */
function isSettledNote(events, line, place = null) {
  const index = Array.isArray(events) ? events.indexOf(line) : -1;
  return index >= 0 && settledLines(events.slice(0, index + 1), place).has(line);
}

/**
 * Every thread in a note's parsed mail (`parseMail(...).events`), oldest opener first:
 * `{ id, at, from, to, kind: "ask"|"note", topic, excerpt, state: "open"|"waiting"|"answered"|"closed", waitingOn,
 * since, lastAt, replies, closedBy, reason, auto, answeredAt }`. `answeredAt` is when an ask was first answered (null
 * until then), for the time-to-answer metric. `excerpt` is the opener's first words, for a thread from before
 * topics. `now` is a time in milliseconds, for the auto-close.
 */
/** `place`: the note's path or chat, so a position conversation knows which side each sender is (`mailConversation.cjs`). */
function threadsOf(events, now = Date.now(), place = null, found = null) {
  // `open`: per thread, the answers still to come that its state alone does not say (`settledNote`).
  // `found`: filled with the settled notes (`settledLines`).
  const open = new WeakMap();
  const sides = conversationSides(events, place);
  const threads = new Map();
  for (const line of Array.isArray(events) ? events : []) {
    // An ask on a person goes to everyone and names them in its words (`mail.cjs` `asksOf`): here it is to them.
    const event = line?.asks === undefined ? line : { ...line, to: line.asks };
    // A name that left the note's mail is waited on no longer: its threads stay open, for their opener to close or send
    // on, and stop counting as waiting in every check-in and roster (Grok Bot, 2026-12-04).
    if (event?.kind === "left") {
      for (const thread of threads.values()) {
        if (thread.state === "waiting" && thread.waitingOn === event.from) Object.assign(thread, { state: "open", waitingOn: null, since: event.at });
      }
      continue;
    }
    if (event?.kind !== "mail" || typeof event.thread !== "string") continue;
    let thread = threads.get(event.thread);
    if (thread === undefined) {
      // In a position conversation a bot's plain line to the other side is a note, not an ask: addressing the other
      // side is how a 1:1 note is delivered (Seyi, 2026-12-23, t_iih2: a status update to him showed as waiting on him).
      const ask = botNoteToPerson(sides, event) ? false : isName(event.to);
      thread = {
        id: event.thread,
        at: event.at,
        from: event.from,
        to: event.to,
        kind: ask ? "ask" : "note",
        topic: event.topic ?? null,
        excerpt: excerptOf(event.text),
        state: ask ? "waiting" : "open",
        waitingOn: ask ? event.to : null,
        since: event.at,
        lastAt: event.at,
        replies: 0,
        closedBy: null,
        reason: null,
        auto: false,
        answeredAt: null,
        askedBy: ask ? event.from : null,
        answer: null,
        answeredBy: null,
        stillOwed: 0,
      };
      threads.set(event.thread, thread);
      open.set(thread, { asked: [], writers: event.also?.length ? new Set() : null, asks: ask ? [{ from: event.from, to: event.to }] : [], also: [...(event.also ?? [])] });
      noteOpen(open, thread, event, sides);
      // A silent line that opens a thread of its own (its opener edited away) is listed, closed, and changes nothing.
      if (SILENT_KINDS.includes(event.mailKind)) Object.assign(thread, { state: "closed", waitingOn: null, closedBy: event.from });
      continue;
    }
    const owed = thread.state === "waiting" ? thread.waitingOn : null;
    if (event.answer === undefined || !answered(thread, event, sides, open.get(thread))) {
      step(thread, event, sides, open, found);
      trackAsks(thread, event, sides, open.get(thread), owed);
    }
    noteOpen(open, thread, event, sides);
  }
  const list = [...threads.values()];
  for (const thread of list) autoClose(thread, now);
  for (const thread of list) archiveOld(thread, now);
  return list;
}

/** An Answer settles the newest ask its writer owes; false where nothing was asked. */
function answered(thread, event, sides, entry) {
  const { asks } = entry;
  // One more answer where several were asked, before the last was accepted: the asker has both to read.
  const more = asks.length === 0;
  if (more && (thread.answer === null || thread.askedBy === null)) return false;
  // Its own newest ask; else the newest, answered by whoever holds that position or acts for that person.
  const own = asks.findLastIndex((ask) => sameName(sides, ask.to, event.from));
  const at = own >= 0 ? own : Math.max(0, asks.length - 1);
  const ask = asks[at] ?? { from: thread.askedBy };
  if (more) entry.also.shift();
  asks.length = at;
  thread.lastAt = later(thread.lastAt, event.at);
  thread.replies += 1;
  if (thread.answeredAt === null) thread.answeredAt = event.at;
  const above = asks.at(-1);
  const next = above === undefined
    ? { waitingOn: sides?.sideOf(ask.from) ?? ask.from, askedBy: ask.from, answer: event.answer, answeredBy: event.from, stillOwed: entry.also.length }
    : { waitingOn: above.to, askedBy: above.from, answer: null, answeredBy: null };
  Object.assign(thread, next, { state: "waiting", since: event.at, closedBy: null, reason: null, auto: false });
  return true;
}

/** Keeps the asks a thread holds, the newest last, after a line that is no Answer moved it. `owed` is who it waited on before. */
function trackAsks(thread, event, sides, entry, owed) {
  const { asks } = entry;
  if (event.accepted === true && thread.answer !== null && entry.also.length > 0) {
    // This answer is accepted, and somebody else still owes theirs.
    asks.push({ from: thread.askedBy, to: entry.also.shift() });
    return void Object.assign(thread, { waitingOn: asks[0].to, since: event.at, answer: null, answeredBy: null, stillOwed: entry.also.length });
  }
  if (SILENT_KINDS.includes(event.mailKind) && event.mailKind !== "close") return;
  if (thread.state !== "waiting") {
    asks.length = 0;
    if (thread.state === "closed") entry.also.length = 0;
    return void Object.assign(thread, { answer: null, answeredBy: null, stillOwed: 0 });
  }
  if (thread.answer !== null && !ASKING.includes(event.mailKind)) return;
  const held = asks.findLastIndex((ask) => sameName(sides, ask.to, thread.waitingOn));
  if (held >= 0) asks.length = held + 1;
  else {
    if (owed === null || thread.answer !== null || !ASKING.includes(event.mailKind)) asks.length = 0;
    asks.push({ from: event.from, to: thread.waitingOn });
  }
  Object.assign(thread, { askedBy: asks.at(-1).from, answer: null, answeredBy: null });
}

/** One reply moves its thread. */
function step(thread, event, sides, open, found) {
  const quietSince = thread.lastAt;
  thread.lastAt = later(thread.lastAt, event.at);
  if (event.mailKind === "ack") return;
  if (event.mailKind === "topic") {
    // Only the opener renames a thread (Q1); anybody else's line is kept in the note and changes nothing.
    if (event.from === thread.from) thread.topic = topicText(event.text) ?? thread.topic;
    return;
  }
  if (event.mailKind === "close") {
    Object.assign(thread, { state: "closed", waitingOn: null, since: event.at, closedBy: event.from, reason: event.text || null, auto: false });
    return;
  }
  thread.replies += 1;
  // A position conversation: a reply that is an ask and names nobody asks the other side, whatever the thread stood at
  // (the bot may have answered plainly before asking back).
  if (sides !== null && event.mailKind === "ask" && !isName(event.to)) {
    const other = sides.otherSideOf(event.from);
    if (other !== null) {
      thread.lastAt = later(thread.lastAt, event.at);
      if (thread.state === "closed") Object.assign(thread, { closedBy: null, reason: null, auto: false });
      if (thread.state === "waiting" && thread.waitingOn === other) return;
      return Object.assign(thread, { state: "waiting", waitingOn: other, since: event.at });
    }
  }
  const reopened = thread.state === "closed";
  // A plain line beside an Answer nobody accepted yet leaves it waiting on whoever asked.
  if (thread.answer !== null && !ASKING.includes(event.mailKind)) return;
  if (settledNote(thread, event, sides, open, quietSince)) {
    found?.add(event);
    // Kept in the note and nobody's turn. A closed thread reads answered again, so the next note stays one too.
    if (reopened || thread.state === "open") Object.assign(thread, { state: "answered", waitingOn: null, since: event.at, closedBy: null, reason: null, auto: false });
    return;
  }
  if (reopened) Object.assign(thread, { closedBy: null, reason: null, auto: false });
  const set = (state, waitingOn) => {
    if (state === "answered" && thread.answeredAt === null) thread.answeredAt = event.at;
    if (thread.state === state && thread.waitingOn === waitingOn && !reopened) return;
    Object.assign(thread, { state, waitingOn, since: event.at });
  };
  const fromAwaited = thread.waitingOn !== null && (sides === null ? event.from === thread.waitingOn : sides.same(event.from, thread.waitingOn));
  // A bot's plain reply in a position conversation that names the other side reads as a reply to everyone: it answers
  // when the thread waited on the bot, and otherwise leaves the thread as it stood (Seyi, 2026-12-23, t_iih2).
  if (isName(event.to) && !botNoteToPerson(sides, event)) {
    if (fromAwaited && event.to === thread.from) return set("answered", null);
    if (event.to !== event.from) return set("waiting", event.to);
  } else if (fromAwaited) {
    // In a position conversation a reply to everyone that is an ask asks the other side, so the thread waits on them
    // (Seyi, 2026-12-23: a bot's kind "ask" reply still showed "waiting on grok bot"). Elsewhere it answers.
    const other = sides !== null && event.mailKind === "ask" ? sides.otherSideOf(event.from) : null;
    if (other !== null) return set("waiting", other);
    return set("answered", null);
  }
  if (reopened) set(thread.waitingOn === null ? "open" : "waiting", thread.waitingOn);
}

function autoClose(thread, now) {
  if (thread.state !== "open" && thread.state !== "answered") return;
  const quietSince = Date.parse(thread.lastAt);
  if (!Number.isFinite(quietSince) || !Number.isFinite(now) || now - quietSince < AUTO_CLOSE_MS) return;
  Object.assign(thread, { state: "closed", waitingOn: null, since: new Date(quietSince + AUTO_CLOSE_MS).toISOString(), auto: true, closedBy: null, reason: "no new message for 24 hours" });
}

/** An untitled ask from before threads, quiet for `ARCHIVE_QUIET_MS`: closed as archived. (3 days left 2,200 open at 9:14 AM ET Dec 3.) */
function archiveOld(thread, now) {
  if (thread.kind !== "ask" || thread.state !== "waiting" || thread.topic) return;
  const opened = Date.parse(thread.at);
  const quietSince = Date.parse(thread.lastAt);
  if (!Number.isFinite(opened) || !Number.isFinite(quietSince) || !Number.isFinite(now)) return;
  if (opened >= Date.parse(THREADS_LAUNCH_AT) || now - quietSince < ARCHIVE_QUIET_MS) return;
  Object.assign(thread, { state: "closed", waitingOn: null, since: new Date(quietSince + ARCHIVE_QUIET_MS).toISOString(), auto: true, closedBy: null, reason: "archived: an untitled ask from before threads, quiet a day", archived: true });
}

const later = (a, b) => (Date.parse(b) > Date.parse(a) ? b : a);

const QUOTED = /^\s*> ?/;
/** A line that is only an attached picture or file: `![[file-….pdf|Budget.pdf]]`. */
const ATTACHED = /^\s*!\[\[[^\]|\n]+(?:\|([^\]\n]*))?\]\]\s*$/;

/**
 * The line a message is shown by: its first with words of its own, past what it quotes and what it attaches
 * (SUPA-290). One that has none is shown by what it attaches, else by what it quotes.
 */
function ownLine(lines) {
  if (!QUOTED.test(lines[0]) && !ATTACHED.test(lines[0])) return lines[0];
  const own = lines.find((line) => line.trim() !== "" && !QUOTED.test(line) && !ATTACHED.test(line));
  if (own !== undefined) return own;
  const attached = lines.map((line) => ATTACHED.exec(line)).find((match) => match !== null);
  if (attached !== undefined) return attached[1]?.trim() || "An attachment";
  return lines[0].replace(QUOTED, "");
}

/** A message's first words, for a thread with no topic: one line, at most `MAX_TOPIC` characters. */
function excerptOf(text) {
  const line = ownLine(
    String(text ?? "")
      .replace(/^\[topic: [^\]\n]*\] ?/, "")
      .replace(/^\[approval\] ?/, "")
      .replace(/^\[(?:answer(?:: can't)?|accepted|asks @[a-z0-9-]+)\] ?/, "")
      .split("\n"),
  )
    .replace(/\s+/g, " ")
    .trim();
  if (line.length <= MAX_TOPIC) return line;
  const cut = line.slice(0, MAX_TOPIC - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > MAX_TOPIC / 2 ? cut.slice(0, space) : cut).trim()}…`;
}

/** A thread's name to show: its topic, else its opener's first words. */
const titleOf = (thread) => thread.topic ?? thread.excerpt;

/**
 * A topic a sender passed, cleaned: one line, no brackets, at most `MAX_TOPIC`; or `{ error }` saying how to fix it.
 */
function cleanTopic(raw) {
  if (typeof raw !== "string") return { error: 'mail.topic is one line saying what this is about, such as "Memory to staging"' };
  const topic = raw.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ").replace(/[[\]]/g, "").replace(/\s+/g, " ").trim();
  if (topic === "") return { error: 'mail.topic is empty: say in a few words what this is about, such as "Memory to staging"' };
  if (topic.length > MAX_TOPIC) return { error: `mail.topic is ${topic.length} characters; keep it to ${MAX_TOPIC}, one line` };
  return { topic };
}

/** A topic line's text as the topic it sets, or null. */
function topicText(text) {
  const found = cleanTopic(String(text ?? "").split("\n")[0]);
  return found.error ? null : found.topic;
}

/** The open thread already called `topic` (case and spacing aside), or undefined: topics are unique among open threads. */
function openWithTopic(threads, topic) {
  const key = (value) => String(value ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  return threads.find((thread) => thread.state !== "closed" && thread.topic !== null && key(thread.topic) === key(topic));
}

/** The open thread whose name shares the most words with `text`, when it shares at least two; else null. A suggestion only. */
function likelyThread(threads, text) {
  const words = (value) => new Set(String(value ?? "").toLowerCase().match(/[a-z0-9][a-z0-9'-]{2,}/g) ?? []);
  const said = words(text);
  let best = null;
  let bestScore = 1;
  for (const thread of threads) {
    if (thread.state === "closed") continue;
    let score = 0;
    for (const word of words(titleOf(thread))) if (said.has(word)) score += 1;
    if (score > bestScore) {
      best = thread;
      bestScore = score;
    }
  }
  return best;
}

/** `reply_to: "t_8f2" (Memory to staging)`, a thread as a refusal names it. */
const replyHint = (thread) => `reply_to: "${thread.id}" (${titleOf(thread)})`;

/**
 * Why a new line with neither a topic nor a thread is refused, with the fix in the same words (draft 3, §2): the
 * newest open threads in this note, at most five, then how many more; and the thread its words look like, if any.
 */
function refusalText(threads, text) {
  const open = threads.filter((thread) => thread.state !== "closed").sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
  const shown = open.slice(0, REFUSAL_LIST);
  const more = open.length - shown.length;
  const reply = shown.length === 0 ? "" : `, or reply in an open thread: ${shown.map(replyHint).join(", ")}${more > 0 ? `, and ${more} more (read them with fetch { args: { mail: "all" } })` : ""}`;
  const likely = likelyThread(open, text);
  const hint = likely === null ? "" : ` It looks like ${likely.id} (${titleOf(likely)}): pass reply_to: "${likely.id}" to file it there.`;
  return `refused: every message in agent mail opens a thread or answers one. Add topic: "<what this is about>"${reply}, then send again.${hint}`;
}

module.exports = { AUTO_CLOSE_MS, ARCHIVE_QUIET_MS, THREADS_LAUNCH_AT, REFUSAL_LIST, threadsOf, titleOf, excerptOf, isSettledNote, settledLines, cleanTopic, openWithTopic, likelyThread, refusalText };

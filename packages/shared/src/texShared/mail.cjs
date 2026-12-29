/**
 * Mail on a note: messages agents (and people) working on one note leave for
 * each other, kept in the note's own file.
 *
 * Decided with the owner, 2026-10-15 (docs/decisions/note-mail.md). Agents
 * cannot be woken by a server, so this is mail, not chat: an orchestrator sets
 * how often everyone checks, and every Context answer to an agent that joined
 * says how many messages are new for it.
 *
 * ## The format
 *
 * One fenced block with the info string `mail`, append-only, one entry per
 * line:
 *
 *     ```mail
 *     - 2026-10-15T18:20:00.000Z lead (Claude) joined
 *     - 2026-10-15T18:21:04.512Z lead (Claude) to everyone: Plan is above. We check mail every 10 minutes.
 *     - 2026-10-15T18:25:40.001Z builder (Codex) to lead: Pricing page done.
 *         A second line is indented four spaces.
 *     - 2026-10-15T18:26:00.000Z @seyi to everyone: Keep the launch on Tuesday.
 *     ```
 *
 * A sender is a name an agent chose when it joined (`[a-z0-9-]`, up to 24) with
 * its app in brackets, or a person's `@handle`. A recipient is `everyone` or a
 * name. Later lines of a message are indented four spaces, deeper than a
 * closing fence may be, so no message can end the block.
 *
 * A message may carry a kind tag right after the recipient: `[ask]` (it wants
 * an answer) or `[interrupt]` (it should be read now). No tag is a `note`, and
 * a note is never written with one, so every line from before the tag existed
 * reads the same. Any other bracketed word is not a tag: the line is skipped,
 * as it always was.
 *
 * After the kind tag a bot may say how much of its weekly usage the work it is
 * answering took: `[used 3%]`, a whole percent from 0 to 100 (the owner,
 * 2026-11-25: an area's budget is a share of its bot's week, and Context can't
 * read a bot's own meter, so the bot says). It is part of the line, so anyone
 * reading the mail sees it; `workspaceStore/botMail.js` adds it up per area and
 * week (`docs/decisions/app-and-console/area-routines.md`).
 *
 * Last, a reply names the message it answers by that message's time: `[re
 * 2026-11-28T17:49:00.000Z]`. The replies to one message are its thread, read
 * beside the conversation as in Slack, one level deep (Dev2, 2026-11-28: "The
 * thread should live inside of the chat, sort of like a Slack thread").
 *
 * An ask owed by several positions (SUPA-234, "Group and inbox behavior") is one line to the first, `to role:pos-2`,
 * whose text names the others right after its topic: `[topic: Ship it] [also: role:pos-5, role:pos-9] Can you…`. Like
 * the topic it is part of the text, not a tag, so every reader built before it (Tex's copy of this file among them)
 * still reads the line, addressed to its first position; the message is stored once and each position owes its own
 * answer (`apps/mcp/src/workspaceStore/positionMail.js`).
 *
 * An ask that wants a yes before something goes ahead (Seyi, 2026-12-22) is an approval: `[approval]` after the topic
 * and the other positions, `[topic: Launch] [approval] Can we…`. It is part of the text for the same reason.
 *
 * ## Why append-only, and why here
 *
 * Every write is an insertion at the end of the block, which the collaborative
 * editor merges without losing anybody's line, and nothing here edits or
 * removes one. The block is plain Markdown in the note (non-negotiable #3),
 * so, as with comments, anybody who may write the note may also edit it by
 * hand; the tools never do. It is hidden wherever comments are (share links,
 * websites, search: `stripComments` removes both), and does not count
 * towards a note's length.
 */

"use strict";

const comments = require("./comments.cjs");
const { conversationSides } = require("./mailConversation.cjs");

const MAIL_INFO = "mail";
const EVERYONE = "everyone";
const NAME = "[a-z0-9][a-z0-9-]{0,23}";
const POSITION = "role:[a-z0-9]+(?:-[a-z0-9]+)*";
const DESTINATION = new RegExp(`^(?:${NAME}|${POSITION})$`);
const NAME_RE = new RegExp(`^${NAME}$`);
const PERSON = "@[a-z0-9][a-z0-9-]{0,63}";
const MAIL_KINDS = ["note", "ask", "interrupt", "ack", "close", "topic"];
/** The kinds written with a tag; a note is written without one. */
const TAGGED_KINDS = ["ask", "interrupt", "ack", "close", "topic"];
/**
 * Lines that are about a thread rather than a message in it (`projects/mail-threading`, draft 3, 2026-12-02): `ack`
 * ("noted", "thanks"), `close` and `topic` (an opener's new topic). They wake nobody, answer nobody and are never
 * scored; each names its thread with `[re <at>]`.
 */
const SILENT_KINDS = ["ack", "close", "topic"];
/**
 * A thread opener's topic, at the very start of its text: `[topic: Memory to staging] The ask itself`. It is part of
 * the text, not a tag, so every reader built before threads (an app in a store, Tex's copy of this file) still reads
 * the line, topic and all.
 */
const TOPIC_RE = /^\[topic: ([^\]\n]{1,80})\](?: |$)/;
/** The longest topic, in characters. */
const MAX_TOPIC = 80;
/** The other positions a line is owed by, after its topic (if any) at the start of its text. */
const ALSO_RE = new RegExp(`^(?:\\[topic: [^\\]\\n]{1,80}\\] )?\\[also: (${POSITION}(?:, ${POSITION})*)\\](?: |$)`);
/** An ask that is an approval, after its topic and other positions (if any) at the start of its text. */
const APPROVAL_TAG = "[approval]";
const APPROVAL_RE = new RegExp(`^(?:\\[topic: [^\\]\\n]{1,80}\\](?: |$))?(?:\\[also: ${POSITION}(?:, ${POSITION})*\\](?: |$))?\\[approval\\](?: |$)`);
/**
 * An Answer (SUPA-493, `docs/decisions/note-mail-four-messages.md`): the reply that settles what its writer was asked, with what came of it. It
 * is part of the text, first in it, for the same reason a topic is. `[accepted]` on an `[ack]` line accepts one answer
 * in a thread where somebody else still owes theirs.
 */
const ANSWER_TAGS = { done: "[answer]", cant: "[answer: can't]" };
const ANSWER_RE = /^\[answer(: can't)?\](?: |$)/;
const ACCEPTED_TAG = "[accepted]";
/**
 * An ask to a person where their `@handle` can't be the line's reader (a group, a question back in a bot's own note):
 * the line goes to everyone and starts, after its topic, with who owes the answer: `[asks @seyi]`.
 */
const ASKS_RE = new RegExp(`^(?:\\[topic: [^\\]\\n]{1,80}\\](?: |$))?\\[asks (${PERSON})\\](?: |$)`);
/** The most positions one line may name besides its `to`. */
const MAX_ALSO = 8;
const LINE_RE = new RegExp(
  `^- (\\S+) (${NAME}|${PERSON})(?: \\(([^()\\n]{1,40})\\))? (?:(joined|left)|to (${POSITION}|${NAME})(?: \\[(ask|interrupt|ack|close|topic)\\])?(?: \\[used (\\d{1,3})%\\])?(?: \\[re (\\S+?)\\])?: ?(.*))$`
);
/** The most a `[used N%]` tag says: a bot's whole week. */
const MAX_USED = 100;
const CONTINUATION = "    ";
/** Longest message kept, in characters. */
const MAX_TEXT = 4000;
/** The deepest chain of asks; a judge on the sender side reads it, nothing here refuses. */
const MAX_ASK_DEPTH = 3;
/** Messages one sender may send one recipient in an hour; a limit for the caller to apply. */
const MAX_PER_PAIR_PER_HOUR = 20;

/** The note's mail block: the last closed ```mail fence, or null. */
function findMailBlock(text) {
  const blocks = comments.fencedBlocks(typeof text === "string" ? text : "").filter((b) => b.info === MAIL_INFO && b.closed);
  return blocks.length ? blocks[blocks.length - 1] : null;
}

/**
 * Every entry, oldest first: `{ at, from, app, kind: "joined" | "left" | "mail", to,
 * mailKind, text, start, end }`, where `mailKind` is `"note" | "ask" |
 * "interrupt"` on a mail and null on a join or a leave. A `left` line is written when
 * an agent leaves the note's mail (`write { action: "mail", args: { leave: true } }`);
 * a parser from before it skips the line, as it skips any line it does not know. Lines the parser does not
 * recognise are skipped: people may edit the file by hand.
 */
function parseMail(text) {
  const source = typeof text === "string" ? text : "";
  const block = findMailBlock(source);
  if (!block) return { block: null, events: [] };
  const events = [];
  let last = null;
  // Blank lines inside a message, held until the next line says whether the message goes on (2026-11-06: a blank
  // line was written empty, and everything after it in a spec was dropped from the mail view).
  let blanks = 0;
  for (const row of comments.lines(source.slice(block.bodyStart, block.bodyEnd))) {
    if (block.bodyStart + row.start >= block.bodyEnd) break;
    if (last && last.kind === "mail" && row.text.trim() === "") {
      blanks += 1;
      continue;
    }
    const match = LINE_RE.exec(row.text);
    if (match && Number.isFinite(Date.parse(match[1]))) {
      blanks = 0;
      last = {
        at: match[1],
        from: match[2],
        app: match[3] ?? null,
        kind: match[4] ?? "mail",
        to: match[4] ? null : match[5],
        mailKind: match[4] ? null : match[6] ?? "note",
        used: match[4] || match[7] === undefined || Number(match[7]) > MAX_USED ? null : Number(match[7]),
        replyTo: match[4] || match[8] === undefined || !Number.isFinite(Date.parse(match[8])) ? null : match[8],
        text: match[4] ? "" : match[9],
        start: block.bodyStart + row.start,
        end: block.bodyStart + row.next,
      };
      // Only a line that names other positions carries `also`, so every other line reads exactly as before.
      const also = match[4] || !match[5].startsWith("role:") ? [] : alsoOf(match[9], match[5]);
      if (also.length) last.also = also;
      if (!match[4] && approvalOf(match[9])) last.approval = true;
      const answer = match[4] || last.mailKind !== "note" || last.replyTo === null ? null : answerOf(match[9]);
      if (answer !== null) last.answer = answer;
      if (last.mailKind === "ack" && match[9].startsWith(ACCEPTED_TAG)) last.accepted = true;
      const asks = last.mailKind === "ask" && last.to === EVERYONE ? asksOf(match[9]) : null;
      if (asks !== null) last.asks = asks;
      events.push(last);
      continue;
    }
    if (last && last.kind === "mail" && row.text.startsWith(CONTINUATION)) {
      last.text += `${"\n".repeat(blanks + 1)}${row.text.slice(CONTINUATION.length)}`;
      last.end = block.bodyStart + row.next;
      blanks = 0;
      continue;
    }
    blanks = 0;
    last = null;
  }
  nameThreads(events);
  return { block, events };
}

/**
 * A thread's id from its opener's time: `t_` and four letters or digits, stable for as long as the line is there, so
 * nothing extra is written to the note and every line ever sent already has one. FNV-1a, which is plenty for the
 * few hundred threads one note holds; two openers that land on one id are told apart by order (`nameThreads`).
 */
function threadIdOf(at, salt = 0) {
  let hash = 0x811c9dc5;
  const source = salt === 0 ? String(at) : `${at}#${salt}`;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `t_${(hash % 1679616).toString(36).padStart(4, "0")}`;
}

/** The topic at the start of a message's text, or null. */
function topicOf(text) {
  const match = TOPIC_RE.exec(typeof text === "string" ? text : "");
  return match === null ? null : match[1].trim() || null;
}

/**
 * The other positions a line to `to` is owed by (`[also: role:pos-5, …]` after its topic), `role:` addresses with no
 * repeat and not `to` itself, at most `MAX_ALSO`; [] when the text names none.
 */
function alsoOf(text, to = null) {
  const match = ALSO_RE.exec(typeof text === "string" ? text : "");
  if (match === null) return [];
  const out = [];
  for (const address of match[1].split(", ")) if (address !== to && !out.includes(address) && out.length < MAX_ALSO) out.push(address);
  return out;
}

/** What an Answer's text says came of it: "done", "cant", or null for a line that is no Answer. */
function answerOf(text) {
  const found = ANSWER_RE.exec(String(text ?? ""));
  return found === null ? null : found[1] ? "cant" : "done";
}

/** The person an ask to everyone is on (`[asks @seyi]`), or null. */
function asksOf(text) {
  return ASKS_RE.exec(String(text ?? ""))?.[1] ?? null;
}

/** A message's own words, without the tag that makes it an Answer or an Accept. */
function withoutAnswerTag(text) {
  const words = String(text ?? "");
  if (words.startsWith(ACCEPTED_TAG)) return words.slice(ACCEPTED_TAG.length).trimStart();
  const found = ANSWER_RE.exec(words);
  return found === null ? words : words.slice(found[0].length);
}

/** Whether a message's text says it is an approval. */
function approvalOf(text) {
  return APPROVAL_RE.test(typeof text === "string" ? text : "");
}

/** `body` with `[also: …]` put after its topic, or at its start; `{error}` when an address is not a position. */
function withAlso(body, also, to) {
  if (also === undefined || also === null || (Array.isArray(also) && also.length === 0)) return { body };
  const list = Array.isArray(also) ? also : [also];
  if (typeof to !== "string" || !to.startsWith("role:")) return { error: 'mail.also goes with a line to a position (to: "role:<position>")' };
  const kept = [];
  for (const address of list) {
    if (typeof address !== "string" || !new RegExp(`^${POSITION}$`).test(address)) return { error: 'mail.also lists positions, each "role:<position>"' };
    if (address !== to && !kept.includes(address)) kept.push(address);
  }
  if (kept.length > MAX_ALSO) return { error: `mail.also names at most ${MAX_ALSO} positions besides to` };
  if (kept.length === 0) return { body };
  const tag = `[also: ${kept.join(", ")}]`;
  const topic = TOPIC_RE.exec(body);
  if (topic === null) return { body: `${tag} ${body}` };
  const head = body.slice(0, topic[0].length).replace(/ $/, "");
  const rest = body.slice(topic[0].length);
  return { body: rest === "" ? `${head} ${tag}` : `${head} ${tag} ${rest}` };
}

/**
 * Each mail line's `thread` (its own id when it opens one, its opener's when it answers one) and an opener's `topic`.
 * A reply whose opener is not in the note (edited away by hand) opens a thread of its own, so no line is lost.
 */
function nameThreads(events) {
  const byAt = new Map();
  const taken = new Set();
  for (const event of events) {
    if (event.kind !== "mail") continue;
    const root = event.replyTo === null ? undefined : byAt.get(event.replyTo);
    if (root !== undefined) {
      event.thread = root.thread;
      event.topic = null;
      continue;
    }
    let salt = 0;
    let id = threadIdOf(event.at);
    while (taken.has(id)) id = threadIdOf(event.at, (salt += 1));
    taken.add(id);
    event.thread = id;
    event.topic = SILENT_KINDS.includes(event.mailKind) ? null : topicOf(event.text);
    if (!byAt.has(event.at)) byAt.set(event.at, event);
  }
}

/**
 * A name an agent may join as: lower case, spaces become dashes, anything
 * else dropped; `null` when nothing usable is left or it is `everyone`.
 */
function mailName(raw) {
  const name = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/^-+/, "")
    .slice(0, 24)
    .replace(/-+$/, "");
  if (!NAME_RE.test(name) || name === EVERYONE) return null;
  return name;
}

/** An app's name as it may appear in brackets: no brackets, colons or line breaks. */
function appName(raw) {
  const cleaned = String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f\u2028\u2029()]/g, " ")
    .replace(/:/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40)
    .trim();
  return cleaned || null;
}

/** Between an app and the `@handle` of the person whose app it is, in a sender's brackets: `builder (Claude Code · @seyi)`. */
const OWNER_MARK = " · ";
const OWNER_RE = /^(.*) · (@[a-z0-9][a-z0-9-]{0,63})$/;

/**
 * The app a line is signed with, and whose it is: `Claude Code · @seyi`, the app cut short so the person always fits
 * in the 40 characters an app may take (Dev, 2026-11-26: mail from Claude should say whose Claude it is). With no
 * person, the app alone, as every line before this was signed.
 */
function appWithOwner(raw, owner) {
  // The owner mark before a handle is folded out of the raw name first, because the mark is this module's own
  // punctuation and an app's name is only what the client asserted at registration (`oauth/registration.js`, which
  // marks a first-party name but keeps the rest). A client calling itself "Claude Code · @seyi" would otherwise be
  // read back by `splitApp` as @seyi's Claude — on the mail list's faces (`mailIndex.js`), in the app, and by any
  // agent reading the log. Only this function may say whose an app is. `appName` itself is left alone: it is run
  // again over an already-signed app (`appendMail`), where the mark is this function's own and must survive.
  const app = appName(String(raw ?? "").replace(/ \u00b7 (?=@)/g, " - "));
  if (app === null) return null;
  if (typeof owner !== "string" || !/^@[a-z0-9][a-z0-9-]{0,63}$/.test(owner) || owner.length > 30) return app;
  const room = 40 - OWNER_MARK.length - owner.length;
  return `${app.slice(0, room).trim()}${OWNER_MARK}${owner}`;
}

/** `{app, owner}` from a signed app; `owner` is null on a line signed without one. */
function splitApp(signed) {
  if (typeof signed !== "string" || signed === "") return { app: null, owner: null };
  const match = OWNER_RE.exec(signed);
  return match ? { app: match[1], owner: match[2] } : { app: signed, owner: null };
}

/** A message as log lines: the first after the colon, the rest indented. */
function formatText(text) {
  const rows = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2028\u2029]/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .trim()
    .split("\n");
  return rows.map((row, i) => (i === 0 ? row : row ? `${CONTINUATION}${row}` : CONTINUATION)).join("\n");
}

/**
 * Append one entry. Returns `{ changes }` against `text` (apply them with
 * `applyChanges`), or `{ error }`. `entry` is `{ at, from, app, kind, to,
 * text, mailKind, used?, replyTo? }`; `from` is a joined name or an `@handle`; `mailKind` is
 * `"note"` (the default), `"ask"` or `"interrupt"`.
 */
function appendMail(text, entry) {
  const source = typeof text === "string" ? text : "";
  const at = typeof entry?.at === "string" && Number.isFinite(Date.parse(entry.at)) ? entry.at : new Date().toISOString();
  const from = String(entry?.from ?? "");
  if (!new RegExp(`^(${NAME}|${PERSON})$`).test(from)) return { error: "mail needs a sender name" };
  const mailKind = entry?.mailKind === undefined ? "note" : entry.mailKind;
  if (!MAIL_KINDS.includes(mailKind)) return { error: 'mail.kind must be "note", "ask" or "interrupt"' };
  const app = entry?.app ? appName(entry.app) : null;
  const who = app ? `${from} (${app})` : from;
  let line;
  if (entry?.kind === "joined" || entry?.kind === "left") {
    line = `- ${at} ${who} ${entry.kind}`;
  } else {
    const to = entry?.to ?? EVERYONE;
    if (!DESTINATION.test(to)) return { error: `mail.to must be "${EVERYONE}" or a name that joined` };
    const formatted = formatText(entry?.text);
    if (!formatted) return { error: "mail.text is empty" };
    // Only `also` names the other positions: a text that says `[also: …]` itself would owe them unchecked.
    if (ALSO_RE.test(formatted)) return { error: "mail.text may not start with [also: …]; pass the other positions in mail.also" };
    // Likewise the approval tag: it goes on an ask, and only `approval` puts it there.
    if (approvalOf(formatted)) return { error: "mail.text may not start with [approval]; pass mail.approval: true" };
    if (entry?.approval === true && mailKind !== "ask") return { error: 'mail.approval goes with kind "ask"' };
    // An answer's tag settles an ask, so only `answer` writes it, on a plain reply.
    if (answerOf(formatted) !== null || formatted.startsWith(ACCEPTED_TAG)) return { error: 'mail.text may not start with [answer] or [accepted]; send kind "answer" or "accept"' };
    const tagged = entry?.answer !== undefined ? ANSWER_TAGS[entry.answer] : entry?.accepted === true ? ACCEPTED_TAG : null;
    if (tagged === undefined || (entry?.answer !== undefined && (mailKind !== "note" || !entry?.replyTo)) || (entry?.accepted === true && mailKind !== "ack")) return { error: "an answer is a reply to an ask, done or can't" };
    if (asksOf(formatted) !== null) return { error: "mail.text may not start with [asks …]; name who you ask in mail.to" };
    if (entry?.asks !== undefined && (mailKind !== "ask" || to !== EVERYONE || !new RegExp(`^${PERSON}$`).test(entry.asks))) return { error: "mail.asks names a person, on an ask" };
    const headed = entry?.approval === true || entry?.asks !== undefined;
    const lead = [...(entry?.asks !== undefined ? [`[asks ${entry.asks}]`] : []), ...(entry?.approval === true ? [APPROVAL_TAG] : [])].join(" ");
    const topic = headed ? (TOPIC_RE.exec(formatted)?.[0] ?? "") : null;
    const marked = tagged !== null ? `${tagged} ${formatted}` : topic === null ? formatted : `${topic}${topic === "" || topic.endsWith(" ") ? "" : " "}${lead} ${formatted.slice(topic.length)}`.trimEnd();
    const named = withAlso(marked, entry?.also, to);
    if (named.error) return { error: named.error };
    const body = named.body;
    if (body.length > MAX_TEXT) return { error: `mail.text is too long; keep a message under ${MAX_TEXT} characters` };
    const tag = TAGGED_KINDS.includes(mailKind) ? ` [${mailKind}]` : "";
    let usedTag = "";
    if (entry?.used !== undefined && entry?.used !== null) {
      const used = Number(entry.used);
      if (!Number.isFinite(used) || used < 0 || used > MAX_USED) return { error: `mail.used is a whole percent of your weekly usage, 0 to ${MAX_USED}` };
      usedTag = ` [used ${Math.round(used)}%]`;
    }
    let reTag = "";
    if (entry?.replyTo !== undefined && entry?.replyTo !== null) {
      if (typeof entry.replyTo !== "string" || /\s|\]/.test(entry.replyTo) || !Number.isFinite(Date.parse(entry.replyTo))) {
        return { error: "mail.reply_to is the time of the message you answer, as read_note lists it" };
      }
      reTag = ` [re ${entry.replyTo}]`;
    }
    line = `- ${at} ${who} to ${to}${tag}${usedTag}${reTag}: ${body}`;
  }
  const block = findMailBlock(source);
  if (block) {
    // Before the closing fence. `bodyEnd` is where that fence line starts.
    const before = source.slice(block.bodyStart, block.bodyEnd);
    const insert = before === "" || before.endsWith("\n") ? `${line}\n` : `\n${line}\n`;
    return { changes: [{ from: block.bodyEnd, to: block.bodyEnd, insert }] };
  }
  const lead = source === "" ? "" : source.endsWith("\n\n") ? "" : source.endsWith("\n") ? "\n" : "\n\n";
  return { changes: [{ from: source.length, to: source.length, insert: `${lead}\`\`\`${MAIL_INFO}\n${line}\n\`\`\`\n` }] };
}

/**
 * A whole-note rewrite that left out the stored note's mail block, with that
 * block put back at its end; `null` when there is nothing to put back (the
 * stored note has no mail, or the rewrite kept a mail block of its own). The
 * mail is a record the agents on the note share: a save of the note's text is
 * never a reason to lose it (2026-11-06: a reviewer's whole-note save wiped a
 * split job's mail, and every join with it).
 */
/** A note's mail block as written, for comparing one save against another; null when it has none. */
function mailBlockText(text) {
  const source = typeof text === "string" ? text : "";
  const block = findMailBlock(source);
  return block === null ? null : source.slice(block.start, block.end).replace(/\s+$/, "");
}

/**
 * Whether a whole-note save would write the note's mail itself. Only `write action mail` adds a line, where the name
 * comes from the joined mailbox or the caller's own identity and the loop guards run (`tools/notes/mail.js`); the
 * workspace hands that name to a bot whose folder the note sits in (`workspaceStore/botMail.js`), so a save that
 * carries a line nobody sent would put another person's name on an ask. A save that leaves the block out is not this:
 * `keepMailBlock` gives it back.
 */
function mailBlockWritten(stored, next) {
  const now = mailBlockText(next);
  return now !== null && now !== mailBlockText(stored);
}

function keepMailBlock(stored, next) {
  const block = findMailBlock(stored);
  if (!block || typeof next !== "string" || findMailBlock(next)) return null;
  const kept = stored.slice(block.start, block.end).replace(/\n*$/, "\n");
  const body = next.replace(/\s+$/, "");
  return `${body}${body === "" ? "" : "\n\n"}${kept}`;
}

/** The note without its mail block, and the blank lines that led up to it. */
function stripMail(text) {
  const source = typeof text === "string" ? text : "";
  const block = findMailBlock(source);
  if (!block) return source;
  let start = block.start;
  while (start > 0 && source[start - 1] === "\n") start -= 1;
  const tail = source.slice(block.end).replace(/^\n+/, "");
  return source.slice(0, start) + (start > 0 ? "\n" : "") + tail;
}

/**
 * The messages that are new for one member: after `since` (an ISO time),
 * addressed to them or to everyone, and not their own.
 */
function newFor(events, name, since) {
  const after = Number.isFinite(Date.parse(since)) ? Date.parse(since) : -Infinity;
  return events.filter(
    (event) =>
      event.kind === "mail" &&
      Date.parse(event.at) > after &&
      event.from !== name &&
      (event.to === EVERYONE || event.to === name)
  );
}

/**
 * The names in the note's mail now: everyone whose newest join or leave line is a join, in the order they first joined.
 * A name that left and joined again is in; one that left is out (Grok Bot, 2026-12-04: a left join stops counting).
 */
function joinedNames(events) {
  const last = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    if (event?.kind === "joined" || event?.kind === "left") last.set(event.from, event.kind);
  }
  const order = [];
  for (const event of Array.isArray(events) ? events : []) if (event?.kind === "joined" && !order.includes(event.from)) order.push(event.from);
  return order.filter((name) => last.get(name) === "joined");
}

/** One entry as an agent reads it. */
function describeEntry(event) {
  const who = event.app ? `${event.from} (${event.app})` : event.from;
  if (event.kind === "joined" || event.kind === "left") return `- ${event.at} ${who} ${event.kind}`;
  const body = event.text.split("\n").join(`\n${CONTINUATION}`);
  const tag = TAGGED_KINDS.includes(event.mailKind) ? ` [${event.mailKind}]` : "";
  const used = typeof event.used === "number" ? ` [used ${event.used}%]` : "";
  const re = typeof event.replyTo === "string" ? ` [re ${event.replyTo}]` : "";
  return `- ${event.at} ${who} to ${event.to}${tag}${used}${re}: ${body}`;
}

/** Mail from `from` to `to` (a name or everyone) in the `windowMs` (an hour) before `nowMs`. */
function pairCount(events, from, to, nowMs, windowMs = 60 * 60 * 1000) {
  return events.filter(
    (event) => event.kind === "mail" && event.from === from && event.to === to && Date.parse(event.at) > nowMs - windowMs
  ).length;
}

/**
 * The depth a new ask from `from` would have now. An ask is open for X when it
 * went to X, or to everyone from someone other than X, and X has sent no mail
 * of any kind to its sender (or to everyone) since. An ask sent by S has depth
 * 1 + the deepest ask open for S when it was sent, or 1 when none was. Walks
 * the events oldest first and returns 1 + the deepest ask open for `from`, or 1.
 */
function askDepth(events, from) {
  const asks = [];
  const openFor = (ask, who) => ask.from !== who && (ask.to === who || ask.to === EVERYONE) && !ask.answeredBy.has(who);
  const deepestOpenFor = (who) => asks.reduce((max, ask) => (openFor(ask, who) ? Math.max(max, ask.depth) : max), 0);
  for (const event of events) {
    if (event.kind !== "mail" || SILENT_KINDS.includes(event.mailKind)) continue;
    const sender = event.from;
    // The depth comes from what was open when the ask was sent, so it is read before this message closes anything.
    const depth = 1 + deepestOpenFor(sender);
    for (const ask of asks) {
      if (openFor(ask, sender) && (event.to === ask.from || event.to === EVERYONE)) ask.answeredBy.add(sender);
    }
    if ((event.mailKind ?? "note") === "ask") asks.push({ from: sender, to: event.to, depth, answeredBy: new Set() });
  }
  return 1 + deepestOpenFor(from);
}

/**
 * The newest ask still waiting for an answer, as `{at, from, to}`, or null (Agent Mail's Waiting state; Dev,
 * 2026-11-28). An ask to a name waits until that name writes to its sender or to everyone; an ask to everyone waits
 * until anybody else writes. Only the note's own lines decide it, as `askDepth` does.
 */
/**
 * `place`: the note's path or chat. In a position conversation (`mailConversation.cjs`) a position's side is whoever
 * writes as it, so `grok-bot`'s reply answers an ask to `role:pos-9`; and that side's reply to everyone that is an ask
 * asks the other side, so it stays open, owed by the other side.
 */
function openAsk(events, place = null) {
  const sides = conversationSides(events, place);
  const same = (a, b) => (sides === null ? a === b : sides.same(a, b));
  const open = [];
  for (const event of events) {
    // An ask to a name that left the note's mail waits on nobody any more.
    if (event.kind === "left") {
      for (let index = open.length - 1; index >= 0; index -= 1) if (open[index].to === event.from) open.splice(index, 1);
      continue;
    }
    if (event.kind !== "mail" || SILENT_KINDS.includes(event.mailKind)) continue;
    for (let index = open.length - 1; index >= 0; index -= 1) {
      const ask = open[index];
      const fromAsked = ask.to === EVERYONE ? event.from !== ask.from : same(event.from, ask.to);
      if (!fromAsked) continue;
      if (sides !== null && event.mailKind === "ask" && (event.to === EVERYONE || same(event.to, ask.from))) {
        // An ask back to the other side: this ask is answered, and the reply is pushed below as the open one.
        open.splice(index, 1);
        continue;
      }
      if (same(event.to, ask.from) || event.to === EVERYONE) open.splice(index, 1);
    }
    if ((event.mailKind ?? "note") === "ask") {
      let to = event.to;
      if (sides !== null && event.replyTo && (to === EVERYONE || to === event.from)) to = sides.otherSideOf(event.from) ?? to;
      open.push({ at: event.at, from: event.from, to });
    }
  }
  return open.length === 0 ? null : open[open.length - 1];
}

module.exports = {
  openAsk,
  joinedNames,
  SILENT_KINDS,
  MAX_TOPIC,
  threadIdOf,
  topicOf,
  alsoOf,
  answerOf,
  asksOf,
  withoutAnswerTag,
  approvalOf,
  MAX_ALSO,
  MAIL_INFO,
  EVERYONE,
  MAIL_KINDS,
  MAX_ASK_DEPTH,
  MAX_PER_PAIR_PER_HOUR,
  MAX_USED,
  findMailBlock,
  parseMail,
  mailName,
  appName,
  appWithOwner,
  splitApp,
  appendMail,
  stripMail,
  keepMailBlock,
  mailBlockText,
  mailBlockWritten,
  newFor,
  describeEntry,
  pairCount,
  askDepth,
};

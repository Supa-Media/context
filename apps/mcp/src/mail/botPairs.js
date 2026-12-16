/**
 * Bot-to-bot mail, one note per pair (Dev2, 2026-12-16: "right now bot to bot lives in 2 places, causing issues, i'd
 * like to migrate it so that it lives in one place"; `docs/decisions/note-mail.md`, "Bot-to-bot mail, one note per pair").
 *
 * Before, a bot wrote to another in the other's folder, under its own name (`bots/<owner>/<b>/mail/<a>.md`), and the
 * other answered in the first one's folder (`bots/<owner>/<a>/mail/<b>.md`), so one conversation was two notes and a
 * reply often sat in the half the asker was not reading. Now a conversation between two bots is one note beside the
 * position conversations (SUPA-234): `inbox/mail/direct/bot-<a>--bot-<b>.md`, the two mail names sorted, so either side
 * writes to the same note whichever path it names.
 *
 * Pure: paths, names and the merge of two halves. Nothing here reads or writes a note.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import { GROUP_FOLDER } from "./botGroups.js";

const { parseMail } = mail;

/** The folder a bot pair's conversation lives in (Dev2, 2026-12-16: "inbox/mail/direct"). */
export const DIRECT_FOLDER = "inbox/mail/direct";
/** Where position conversations were first kept (SUPA-234), still read as direct mail. */
const POSITION_FOLDER = "mail/direct";
const esc = (text) => text.replace(/[/.]/g, (c) => `\\${c}`);
/** A bot's mail name: lower case letters, digits and single dashes (`mail.cjs` `mailName`). */
const NAME = "[a-z0-9]+(?:-[a-z0-9]+)*";
const NAME_RE = new RegExp(`^${NAME}$`);
const BOT_PAIR = new RegExp(`^${esc(DIRECT_FOLDER)}/bot-(${NAME})--bot-(${NAME})\\.md$`);
/** A direct conversation note: two positions (`pos-A--pos-B`) or two bots (`bot-a--bot-b`). */
export const DIRECT_NOTE = new RegExp(`^(?:(?:${esc(POSITION_FOLDER)}|${esc(DIRECT_FOLDER)})/pos-[1-9]\\d*--pos-[1-9]\\d*|${esc(DIRECT_FOLDER)}/bot-${NAME}--bot-${NAME})\\.md$`);
/**
 * A note an agent's line in says what it used, and every reader of agent mail reads: directly in a `mail/` folder, or a
 * direct conversation.
 */
export const AGENT_MAIL_NOTE = new RegExp(`(^|/)mail/[^/]+$|${DIRECT_NOTE.source}|^${esc(GROUP_FOLDER)}/[a-z0-9]+(?:-[a-z0-9]+)*\\.md$`);

/** Whether `name` can be one side of a pair: a mail name, with no double dash to blur where one side ends. */
export const isPairName = (name) => typeof name === "string" && name.length <= 40 && NAME_RE.test(name);

/** The note for two bots' mail names, sorted, or null (not two different mail names). */
export function botPairPath(a, b) {
  if (!isPairName(a) || !isPairName(b) || a === b) return null;
  const [x, y] = [a, b].sort();
  return `${DIRECT_FOLDER}/bot-${x}--bot-${y}.md`;
}

/** The two bots a pair note is between, sorted, or null for any other path (an unsorted pair is no pair note). */
export function botPairNames(path) {
  const match = typeof path === "string" ? BOT_PAIR.exec(path) : null;
  if (match === null || match[1] >= match[2]) return null;
  return [match[1], match[2]];
}

export const isBotPair = (path) => botPairNames(path) !== null;

/**
 * A note in a bot's own mail folder, as its two sides: `{folder, name}` for `bots/<owner>/<bot>/mail/<name>.md` (and the
 * older `bots/<bot>/mail/<name>.md`), or null. `folder` is the bot's folder (`bots/seyi/grok-bot`), whose card names
 * the bot; `name` is the note's own name, the other side's mail name by convention.
 */
export function botFolderMail(path) {
  const match = typeof path === "string" ? /^(bots\/(?:[a-z0-9][a-z0-9_.-]{0,39}\/)?[a-z0-9][a-z0-9-]{0,39})\/mail\/([^/]+)\.md$/.exec(path) : null;
  if (match === null || !isPairName(match[2])) return null;
  return { folder: match[1], name: match[2] };
}

/** The mail lines of a note as written, each its own text (continuations included), with its parsed entry. */
export function entriesOf(text) {
  const source = typeof text === "string" ? text : "";
  const { events } = parseMail(source);
  return events.map((event) => ({ event, raw: source.slice(event.start, event.end).replace(/\n+$/, "") }));
}

const markOf = (event) => `${event.at}|${event.from}`;

/**
 * Two (or more) notes' mail as one: every line kept as written (same time, sender, recipient, tags and reply, so each
 * thread keeps its id and every `[re …]` still finds its opener), ordered by time, a line already in an earlier text
 * kept once. Ties keep the order of `texts`, then each note's own order. Answers the lines, the senders, and the marks
 * the watcher keeps for the newest mail line and the newest join (`botMail.js`, `mailRedeliver.js`), so a merged note
 * wakes nobody for lines that were already told.
 */
export function mergeMail(texts) {
  const seen = new Set();
  const all = [];
  texts.forEach((text, source) => {
    entriesOf(text).forEach(({ event, raw }, index) => {
      if (seen.has(raw)) return;
      seen.add(raw);
      all.push({ event, raw, source, index, time: Date.parse(event.at) });
    });
  });
  all.sort((p, q) => p.time - q.time || p.source - q.source || p.index - q.index);
  const mails = all.filter((each) => each.event.kind === "mail");
  const joins = all.filter((each) => each.event.kind === "joined");
  return {
    lines: all.map((each) => each.raw),
    count: mails.length,
    senders: [...new Set(mails.map((each) => each.event.from))],
    mailMark: mails.length ? markOf(mails[mails.length - 1].event) : null,
    joinMark: joins.length ? markOf(joins[joins.length - 1].event) : null,
  };
}

/** The pair note's text: a heading, where its mail came from, and the merged lines in one mail block. */
export function pairNoteText([a, b], merged, { from = [], on = null } = {}) {
  const head = `# Mail between ${a} and ${b}\n`;
  const said = from.length ? `\nMerged${on ? ` on ${on}` : ""} from ${from.map((path) => `[[${path}]]`).join(" and ")}: one note for this conversation now.\n` : "";
  if (merged.lines.length === 0) return `${head}${said}`;
  return `${head}${said}\n\`\`\`mail\n${merged.lines.join("\n")}\n\`\`\`\n`;
}

/** What an old half says once its mail moved: where it went, so a reader or a link still finds it. */
export function pointerText(title, pairPath, on, others = []) {
  const also = others.length ? ` Threads with more bots moved to their groups: ${others.map((path) => `[[${path}]]`).join(", ")}.` : "";
  // The empty block is what empties the half: a save that leaves a note's mail block out is given it back
  // (`mail.cjs` `keepMailBlock`), so a pointer with no block kept every line (the first live run, 2026-12-16).
  return `# ${title}\n\nThis conversation moved to [[${pairPath}]] on ${on}: mail between two bots is one note now. Write there, or write here and it lands there.${also}\n\n\`\`\`mail\n\`\`\`\n`;
}

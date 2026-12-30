/**
 * Agent Mail's search (SUPA-292): messages whose words or thread's topic hold every word asked for, newest first, off the
 * FTS5 table keyed by each message's `seq` (`schema.js`), so the newest page needs no sort. The last word may be half
 * typed. `from:<name>` and `to:<name>` narrow it, as they did (`mailIndex.js` `mailQueryOf`), and may stand alone.
 *
 * The first page also names who matches: the positions and mail names holding the words. With no words at all it is
 * everyone the reader could write to, and no messages. A name kept only in mail the reader may not see is never said.
 */

import { mailQueryOf } from "../mailIndex.js";
import { MAIL_ROW_TABLES as T, PAGE } from "./schema.js";
import { headOf } from "./chatSides.js";
import { spoken } from "./words.js";
import { all, cursorOf, merged, nextOf, pageOf, START, walk } from "./walk.js";

const MAX_QUERY = 200;
const SNIPPET = 200;
/** Different mail names looked at for who matches. */
const NAMES_LOOK = 500;

/** The words as an FTS5 expression, each a quoted term so nothing typed is an operator; null when none is a word. */
export function wordsMatch(words) {
  const terms = words.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (terms.length === 0) return null;
  return terms.map((term, index) => (index === terms.length - 1 ? `"${term}"*` : `"${term}"`)).join(" ");
}

/** The message's words around the first one asked for, on one line. */
export function snippetOf(text, words) {
  const line = spoken(text).replace(/\s+/g, " ").trim();
  if (line.length <= SNIPPET) return line;
  const first = (words.match(/[\p{L}\p{N}]+/gu) ?? []).map((term) => line.toLowerCase().indexOf(term)).filter((at) => at >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.min(Math.max(0, first - 60), line.length - SNIPPET);
  return `${start > 0 ? "…" : ""}${line.slice(start, start + SNIPPET)}${start + SNIPPET < line.length ? "…" : ""}`;
}

const COLUMNS = "m.seq AS at, m.id, m.thread, m.note_id, m.chat, m.at AS sent, m.sender, m.recipient, m.text, m.archived";

/** Every way a line writes a name someone typed: as it is, and as the position it may be. */
function formsOf(ctx, name) {
  const id = ctx.reader.idOf(name) ?? name;
  return [...new Set([name, `@${name}`, id, `role:${name}`, `role:${id}`])];
}

/** Messages matching, newest first, by whichever index names the fewest. */
function matches(ctx, { from, to, words }, cursor) {
  const { sql } = ctx;
  const expression = words === "" ? null : wordsMatch(words);
  if (words !== "" && expression === null) return [];
  if (expression !== null) {
    return walk((at, limit) => all(sql.exec(`SELECT ${COLUMNS} FROM ${T.words} w CROSS JOIN ${T.messages} m ON m.seq = w.rowid WHERE ${T.words} MATCH ? AND w.rowid < ? ORDER BY w.rowid DESC LIMIT ?`, expression, at.at, limit)), cursor);
  }
  const [column, names] = from !== null ? ["sender", from] : ["recipient", to];
  return merged(names.map((name) => walk((at, limit) => all(sql.exec(`SELECT ${COLUMNS} FROM ${T.messages} m WHERE m.${column} = ? AND m.seq < ? ORDER BY m.seq DESC LIMIT ?`, name, at.at, limit)), cursor)));
}

/** The positions and mail names holding `words` (all of them, for none), each once. */
function whoMatches(ctx, words) {
  const { sql, reader, judge } = ctx;
  const found = new Map();
  const holds = (person) => words === "" || [person.id, person.name, person.seat].some((each) => typeof each === "string" && each.toLowerCase().includes(words));
  const add = (id) => {
    if (found.size >= PAGE || found.has(id) || id === "everyone" || reader.isMe(id)) return false;
    const person = reader.describe(id);
    // An app or a one-off helper, a bot that is gone among them, reads no mail, so nobody writes to it.
    if (person.kind === "app" || !holds(person)) return false;
    found.set(id, person);
    return true;
  };
  for (const seat of reader.seats) if (judge.sees({ path: seat.path })) add(seat.id);
  /** The one id a side is listed by: a bot whose position the reader can't open is offered as the bot, never by both. */
  const listedAs = (side) => {
    const id = reader.idOf(side);
    const seat = reader.seatFor(id);
    if (seat === null || judge.sees({ path: seat.path })) return id;
    return seat.kind === "human" || !seat.actor ? (seat.id === id ? null : id) : seat.actor;
  };
  let side = "";
  for (let looked = 0; looked < NAMES_LOOK && found.size < PAGE; looked += 1) {
    side = all(sql.exec(`SELECT side FROM ${T.sides} WHERE side > ? ORDER BY side LIMIT 1`, side))[0]?.side;
    if (side === undefined) break;
    const id = listedAs(side);
    if (id === null) continue;
    // A position is listed by its seat above, and a bot that holds one by that seat.
    if (reader.seatFor(id) !== null && found.has(reader.seatFor(id).id)) continue;
    if (!holds(reader.describe(id)) || found.has(id)) continue;
    const name = side;
    for (const row of walk((at, limit) => all(sql.exec(`SELECT note_id, last_at AS at, note_id AS id FROM ${T.sides} WHERE side = ? AND (last_at, note_id) < (?, ?) ORDER BY last_at DESC, note_id DESC LIMIT ?`, name, at.at, at.id, limit)), START, 8)) {
      if (!ctx.sees({ note_id: row.note_id })) continue;
      if (add(id)) ctx.uses(row.note_id);
      break;
    }
  }
  return [...found.values()];
}

/** Words as a search takes them: a short plain line, or null for what no search here is asked with. */
export const searchable = (q) => typeof q === "string" && q.length <= MAX_QUERY && !q.includes("\0");

/**
 * The threads of one note with a message, or a topic, that holds every word: their ids. A message the reader may not
 * see, its words moved to an archive copy held back from them, finds nothing.
 */
export function threadsWith(ctx, noteId, q) {
  const expression = wordsMatch(q.toLowerCase());
  if (expression === null) return [];
  const rows = all(ctx.sql.exec(`SELECT DISTINCT m.thread, m.archived FROM ${T.words} w CROSS JOIN ${T.messages} m ON m.seq = w.rowid WHERE ${T.words} MATCH ? AND m.note_id = ?`, expression, noteId));
  return [...new Set(rows.filter((row) => ctx.sees({ note_id: noteId, archived: row.archived })).map((row) => row.thread))];
}

export function readSearch(ctx, { q, next }) {
  const cursor = cursorOf(next);
  if (!searchable(q) || cursor === null) return { served: true, error: "invalid_request" };
  const asked = mailQueryOf(q);
  const first = cursor === START;
  const who = first && asked.from === null && asked.to === null ? whoMatches(ctx, asked.words) : [];
  if (asked.words === "" && asked.from === null && asked.to === null) return { found: who, hits: [], next: null };
  const query = { words: asked.words, from: asked.from === null ? null : formsOf(ctx, asked.from), to: asked.to === null ? null : formsOf(ctx, asked.to) };
  const { items, last, more } = pageOf(matches(ctx, query, cursor), (row) => {
    if (query.from !== null && !query.from.includes(row.sender)) return null;
    if (query.to !== null && !query.to.includes(row.recipient)) return null;
    return ctx.sees(row) ? row : null;
  });
  return {
    found: who,
    hits: items.map((row) => {
      ctx.draws(row);
      const topic = all(ctx.sql.exec(`SELECT topic FROM ${T.threads} WHERE id = ?`, row.thread))[0]?.topic ?? null;
      const chat = ctx.reader.chats.of(row.note_id, row.chat);
      return { thread: row.thread, chat, ...headOf(ctx, chat), note: ctx.uses(row.note_id), message: row.id, at: row.sent, from: ctx.id(row.sender), topic, snippet: snippetOf(row.text, asked.words) };
    }),
    next: more ? nextOf(last.at, "") : null,
  };
}

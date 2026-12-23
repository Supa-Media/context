/**
 * Asks written in a document, not mailed (agent mail v2 change 6, "Asks from docs", approved by Seyi 2026-12-05
 * 7:10 PM ET in @supa `projects/agent-mail-v2/doc.md`: "A line or comment with @name and a time ('@workhorse by Sat
 * 3 PM') becomes a real ask"). Pure: the watch (`docAsks.js`) hands it a note's text and who the tags are, and keeps
 * what it answers.
 *
 * An ask is one line of the note's body, or one comment, that tags a bot (`@workhorse`, read as comments read tags,
 * `packages/shared/src/commentTags.cjs`) and says when: `by`, `due`, `due by` or `before`, then a day, a date, a time
 * or several (`by Sat 3 PM`, `due Dec 6 9:00 AM ET`, `before 5 AM`, `by tomorrow`, `by 2026-12-07 12:00`). Times are
 * Eastern unless the line names another zone (the doc keeps due times in ET).
 *
 * Not an ask: a line in a fenced block (a table, code, the note's own comments block) or in an inline code span, the
 * front matter, a ticked task (`- [x]`) or a struck line (`~~…~~`). A comment in a resolved thread, or one its bot has
 * answered later in the same thread, is no longer asked.
 *
 * What it answers: per ask, a key (a short hash of the bot and the line, or of the comment), the bot, the due time and
 * the comment thread; never the words.
 */

import commentTagsModule from "../../../../packages/shared/src/commentTags.cjs";

const { commentTags } = commentTagsModule;

/** Text read for asks at most: a huge note is read for its start. */
export const MAX_SCAN_CHARS = 200_000;
/** Asks one note holds at most. */
export const MAX_ASKS_PER_NOTE = 50;
/** The zone a time with none named is read in. */
export const DEFAULT_ZONE = "America/New_York";

const ZONES = {
  et: DEFAULT_ZONE, est: DEFAULT_ZONE, edt: DEFAULT_ZONE, eastern: DEFAULT_ZONE,
  ct: "America/Chicago", cst: "America/Chicago", cdt: "America/Chicago",
  mt: "America/Denver", mst: "America/Denver", mdt: "America/Denver",
  pt: "America/Los_Angeles", pst: "America/Los_Angeles", pdt: "America/Los_Angeles",
  utc: "UTC", gmt: "UTC",
};
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY = 24 * 60 * 60 * 1000;

const WEEKDAY = "(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)";
const MONTH = "(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)";
/**
 * After the trigger word: an optional relative day, weekday, date (ISO, month and day, or M/D), time and zone, in that
 * order. Each group is optional here; `dueOf` needs at least one of them.
 */
const WHEN = new RegExp(
  "\\b(?:due\\s+by|due|by|before)\\s+" +
    "(?:(today|tonight|tomorrow)\\b[\\s,]*)?" +
    `(?:${WEEKDAY}\\b\\.?[\\s,]*)?` +
    `(?:(\\d{4})-(\\d{2})-(\\d{2})(?:T|\\s+|\\b)|${MONTH}\\b\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b,?(?:\\s+(\\d{4})\\b)?[\\s,]*|(\\d{1,2})\\/(\\d{1,2})(?:\\/(\\d{2,4}))?\\b\\s*)?` +
    "(?:(?:at\\s+)?(?:(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)|(\\d{1,2}):(\\d{2})\\b|(noon|midnight|eod))\\s*)?" +
    "(et|est|edt|eastern|ct|cst|cdt|mt|mst|mdt|pt|pst|pdt|utc|gmt)?(?![a-z])",
  "i",
);

/** The wall-clock parts of `ms` in `zone`. */
function partsIn(ms, zone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(new Date(ms))
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour % 24, minute: parts.minute, second: parts.second };
}

/** The instant a wall-clock time in `zone` names (the earlier one in a DST overlap). */
export function zonedTime(year, month, day, hour, minute, zone) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (ms) => {
    const p = partsIn(ms, zone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  };
  const first = wall - offsetAt(wall);
  return wall - offsetAt(first);
}

/** `{year, month, day}` that many days after the given date. */
function addDays({ year, month, day }, days) {
  const at = new Date(Date.UTC(year, month - 1, day + days));
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() };
}

/**
 * The due time a line names, as epoch ms, or null when it names none. `now` is when the ask was first seen: a weekday
 * alone is the nearest one from yesterday to five days on, a time alone is today's unless that passed over two hours
 * ago (then tomorrow's), and a month and day with no year is the one nearest to now.
 */
export function dueOf(text, now) {
  const match = WHEN.exec(String(text ?? ""));
  if (match === null) return null;
  const [, relative, weekday, isoY, isoM, isoD, monthName, monthDay, monthYear, slashM, slashD, slashY, h12, m12, ampm, h24, m24, named, zoneWord] = match;
  const hasDate = isoY !== undefined || monthName !== undefined || slashM !== undefined;
  const hasTime = h12 !== undefined || h24 !== undefined || named !== undefined;
  if (relative === undefined && weekday === undefined && !hasDate && !hasTime) return null;
  const zone = zoneWord === undefined ? DEFAULT_ZONE : ZONES[zoneWord.toLowerCase()];
  const today = partsIn(now, zone);
  let hour = 23;
  let minute = 59;
  if (h12 !== undefined) {
    hour = Number(h12);
    minute = m12 === undefined ? 0 : Number(m12);
    if (hour < 1 || hour > 12 || minute > 59) return null;
    const pm = ampm.toLowerCase().startsWith("p");
    hour = (hour % 12) + (pm ? 12 : 0);
  } else if (h24 !== undefined) {
    hour = Number(h24);
    minute = Number(m24);
    if (hour > 23 || minute > 59) return null;
  } else if (named !== undefined) {
    const word = named.toLowerCase();
    if (word === "noon") [hour, minute] = [12, 0];
    else if (word === "midnight") [hour, minute] = [23, 59];
  }
  let date = null;
  if (isoY !== undefined) date = { year: Number(isoY), month: Number(isoM), day: Number(isoD) };
  else if (monthName !== undefined || slashM !== undefined) {
    const month = monthName !== undefined ? MONTHS.indexOf(monthName.slice(0, 3).toLowerCase()) + 1 : Number(slashM);
    const day = Number(monthName !== undefined ? monthDay : slashD);
    const yearWord = monthName !== undefined ? monthYear : slashY;
    if (yearWord !== undefined) date = { year: Number(yearWord.length === 2 ? `20${yearWord}` : yearWord), month, day };
    else {
      // The year that puts the date nearest to now: "Jan 2" written in late December is next year's.
      const years = [today.year - 1, today.year, today.year + 1];
      const nearest = years.map((year) => ({ year, at: Date.UTC(year, month - 1, day) })).sort((a, b) => Math.abs(a.at - now) - Math.abs(b.at - now))[0];
      date = { year: nearest.year, month, day };
    }
  } else if (weekday !== undefined) {
    const want = WEEKDAYS.indexOf(weekday.slice(0, 3).toLowerCase());
    const todayIndex = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay();
    let offset = (want - todayIndex + 7) % 7;
    if (offset === 6) offset = -1;
    date = addDays(today, offset);
  } else if (relative !== undefined) {
    date = addDays(today, relative.toLowerCase() === "tomorrow" ? 1 : 0);
  } else {
    // A time alone: today's, unless it passed more than two hours ago.
    date = { year: today.year, month: today.month, day: today.day };
    if (zonedTime(date.year, date.month, date.day, hour, minute, zone) < now - 2 * 60 * 60 * 1000) date = addDays(date, 1);
  }
  if (date.month < 1 || date.month > 12 || date.day < 1 || date.day > 31) return null;
  const due = zonedTime(date.year, date.month, date.day, hour, minute, zone);
  return Number.isFinite(due) ? due : null;
}

/** A short, stable hash of a string (FNV-1a, 32 bits, hex): a key, never the words. */
export function shortHash(value) {
  let hash = 0x811c9dc5;
  for (const char of String(value)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** The note's body lines that can carry an ask: front matter, fenced blocks and inline code taken out. */
export function bodyLines(text) {
  const lines = String(text ?? "").slice(0, MAX_SCAN_CHARS).split("\n");
  const out = [];
  let index = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, at) => at > 0 && line.trim() === "---");
    if (end > 0) index = end + 1;
  }
  let fence = null;
  for (; index < lines.length; index += 1) {
    const line = lines[index];
    const opens = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence !== null) {
      if (opens !== null && opens[1][0] === fence[0] && opens[1].length >= fence.length) fence = null;
      continue;
    }
    if (opens !== null) {
      fence = opens[1];
      continue;
    }
    out.push(line.replace(/`[^`]*`/g, " ").replace(/<!--[\s\S]*?-->/g, ""));
  }
  return out;
}

const finishedLine = (line) => /^\s*(?:[-*+]|\d+[.)])\s+\[[xX]\]/.test(line) || /^\s*(?:[-*+]\s+)?~~.*~~\s*$/.test(line);

/** The key an ask is kept by: of a comment (`base` is `<thread>|<author>|<at>`), or of a line of the note. */
export const docAskKey = (bot, base, isComment) => `${isComment ? "c" : "l"}${shortHash(`${bot}\n${base}`)}`;

/**
 * Every ask in a note: `[{key, bot, due, thread}]`. `botOf(tag)` is the bot a tag names (its mail name) or null for a
 * person, Tex or nobody; only bots are asked this way (a person tagged in a comment is told by the comment's own item).
 * `authorBot(author)` is the bot a comment's author line is, or null. `comments` is the note's parsed threads
 * (`parseComments(text).threads`). `now` is when the ask is first seen.
 */
export function docAsks(text, { botOf, authorBot = null, comments = [], now }) {
  const isBot = (author, bot) => (typeof authorBot === "function" ? authorBot(author) === bot : sameName(author, bot));
  const found = new Map();
  const take = (words, base, thread) => {
    if (found.size >= MAX_ASKS_PER_NOTE) return;
    const bots = commentTags(words).map(botOf).filter((bot) => typeof bot === "string" && bot !== "");
    if (bots.length === 0) return;
    const due = dueOf(words, now);
    if (due === null) return;
    for (const bot of new Set(bots)) {
      const key = docAskKey(bot, base, thread !== null);
      if (!found.has(key) && found.size < MAX_ASKS_PER_NOTE) found.set(key, { key, bot, due, thread });
    }
  };
  for (const line of bodyLines(text)) {
    if (line.trim() === "" || finishedLine(line)) continue;
    take(line, line.trim().replace(/\s+/g, " "), null);
  }
  for (const thread of comments) {
    if (thread?.events?.some?.((event) => event.kind === "resolved")) continue;
    const events = Array.isArray(thread?.events) ? thread.events : [];
    events.forEach((event, index) => {
      if (event.kind !== "comment" || typeof event.text !== "string") return;
      const before = found.size;
      take(event.text, `${thread.id}|${event.author}|${event.at}`, thread.id);
      // An ask its bot answered later in the same thread is no longer asked.
      if (found.size === before) return;
      const later = events.slice(index + 1).filter((each) => each.kind === "comment");
      for (const [key, ask] of [...found].slice(before)) {
        if (later.some((each) => isBot(each.author, ask.bot))) found.delete(key);
      }
    });
  }
  return [...found.values()];
}

/** Whether a comment's author line is this bot (`Workhorse`, `@workhorse`, `workhorse`). */
function sameName(author, bot) {
  const name = String(author ?? "").trim().replace(/^@/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return name === bot;
}

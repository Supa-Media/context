/**
 * Made-up mail for Agent Mail's tests and timings (SUPA-292): the rows a busy workspace would hold, at `times` its
 * size. `times: 1` is about a week of the busiest workspace as the brief measured it (840 mail notes, about 240 new
 * threads a day); `times: 10` is the size every read is timed at. Every name and word is invented: this repository
 * is public, and no real mail ever goes into it.
 *
 * The same `seed` gives the same rows, so a test can name a thread by its id.
 */

import { MAIL_ROW_TABLES as T, ensureMailRows, seqOf } from "./schema.js";

const NAMES = ["ada", "bao", "cyd", "dee", "eli", "fay", "gus", "hal", "ivy", "jon", "kit", "lou"];
const TOPICS = ["Budget check", "Launch notes", "Flaky test", "Weekly plan", "Review ask", "Deploy window", "Docs pass", "Bug triage"];
const WORDS = ["please", "look", "at", "the", "draft", "before", "noon", "thanks", "done", "merged", "blocked", "on", "review", "ship", "it"];
const HOUR = 60 * 60 * 1000;
export const SEED_START = Date.UTC(2026, 10, 1);

/** A small repeatable generator (mulberry32). */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const seedNoteId = (n) => `0199b000-0000-7000-8000-${String(n).padStart(12, "0")}`;

/**
 * Fill the rows. `notes` chats (default 84 × `times`), each with `threads` threads (default 20) of 1 to 8 messages.
 * Returns what it made: `{ notes: [{ noteId, chat, path, sides }], threads, messages, end }`, `end` being the newest time.
 */
export function seedMail(sql, { times = 1, notes = 84 * times, threads = 20, seed = 1 } = {}) {
  ensureMailRows(sql);
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const made = { notes: [], threads: 0, messages: 0, end: SEED_START };
  const etag = `seed-${seed}`;
  const taken = new Set();
  for (let n = 0; n < notes; n += 1) {
    const noteId = seedNoteId(n);
    const a = NAMES[n % NAMES.length];
    const b = NAMES[(n + 1 + (Math.floor(n / NAMES.length) % (NAMES.length - 1))) % NAMES.length];
    // The first notes are named for their two sides, as `inbox/mail/direct/` names them; the rest go by their id.
    const chat = n < NAMES.length * (NAMES.length - 1) ? `${a}--${b}` : noteId;
    made.notes.push({ noteId, chat, path: `inbox/mail/direct/${chat}.md`, sides: [a, b] });
    let newest = 0;
    let open = 0;
    for (let t = 0; t < threads; t += 1) {
      const opened = SEED_START + Math.floor(next() * 40 * 24) * HOUR + n * 1000 + t;
      const thread = `${noteId}:t_${t.toString(36).padStart(3, "0")}`;
      const topic = `${pick(TOPICS)} ${t + 1}`;
      const count = 1 + Math.floor(next() * 8);
      let at = opened;
      let from = a;
      let last = "";
      for (let m = 0; m < count; m += 1) {
        from = m % 2 === 0 ? a : b;
        last = Array.from({ length: 4 + Math.floor(next() * 8) }, () => pick(WORDS)).join(" ");
        const id = `${noteId}:${at}`;
        let seq = seqOf(at);
        while (taken.has(seq)) seq += 1;
        taken.add(seq);
        sql.exec(
          `INSERT INTO ${T.messages} (seq, id, thread, note_id, chat, at, sender, recipient, kind, reply_to, text, app, used, mail_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          seq, id, thread, noteId, chat, at, from, from === a ? b : a, m === 0 ? "ask" : "reply", m === 0 ? null : thread, last, "seed", null, m === 0 ? "ask" : null,
        );
        sql.exec(`INSERT INTO ${T.words} (rowid, topic, text) VALUES (?, ?, ?)`, seq, topic, last);
        made.messages += 1;
        if (m < count - 1) at += (1 + Math.floor(next() * 5)) * 60 * 1000;
      }
      const roll = next();
      const state = roll < 0.6 ? "closed" : roll < 0.75 ? "waiting" : roll < 0.9 ? "answered" : "open";
      const waitingOn = state === "waiting" ? (from === a ? b : a) : null;
      sql.exec(
        `INSERT INTO ${T.threads} (id, note_id, chat, topic, opened_by, state, waiting_on, since, closes_at, last_at, last_from, excerpt, count, closed_by, reason, archived)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        thread, noteId, chat, topic, a, state, waitingOn, waitingOn === null ? null : at, state === "closed" ? null : at + 24 * HOUR, at, from,
        last.slice(0, 120), count, state === "closed" ? from : null, state === "closed" ? "closed" : null, null,
      );
      made.threads += 1;
      if (state !== "closed") open += 1;
      if (at > newest) newest = at;
    }
    sql.exec(`INSERT INTO ${T.notes} (note_id, chat, last_at, threads, open, joined, etag) VALUES (?, ?, ?, ?, ?, ?, ?)`, noteId, chat, newest, threads, open, JSON.stringify([a, b]), etag);
    for (const side of [a, b]) sql.exec(`INSERT INTO ${T.sides} (side, last_at, note_id) VALUES (?, ?, ?)`, side, newest, noteId);
    if (newest > made.end) made.end = newest;
  }
  return made;
}

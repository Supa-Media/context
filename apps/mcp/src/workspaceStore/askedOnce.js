/**
 * One answer's repeated lookups, asked once (SUPA-476): a bot's check-in looked up where a note is about 350 times and
 * read the org chart about 40 times, nearly all of them the same question again, and paid for the rows each time.
 *
 * Kept only while `askedOnce(sql, work)` runs, and `work` never waits, so nothing else changes the object meanwhile. It
 * is for work that saves, moves or deletes no note. What is kept is where a note is and who holds which seat, never who
 * may read it: every reader's clearance is judged for each note as before.
 */

/** What each running answer has looked up, by its SQLite handle. */
const running = new WeakMap();

/** Runs `work`, which must not wait, with each `lookedUp` question asked once. One inside another shares what is kept. */
export function askedOnce(sql, work) {
  if (running.has(sql)) return work();
  running.set(sql, new Map());
  try {
    return work();
  } finally {
    running.delete(sql);
  }
}

/** The answer to `question`, from `read` the first time; read every time outside `askedOnce`. Callers must not change it. */
export function lookedUp(sql, question, read) {
  const kept = running.get(sql);
  if (kept === undefined) return read();
  if (!kept.has(question)) kept.set(question, read());
  return kept.get(question);
}

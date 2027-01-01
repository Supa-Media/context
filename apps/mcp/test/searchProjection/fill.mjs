import { projectNote, upsertStatements } from "../../src/search/d1/project.js";

/**
 * A search database filled through the same `projectNote` and `upsertStatements` a workspace's object uses, so what a
 * query reads back is what the object would hold.
 *
 * @param {import("node:sqlite").DatabaseSync} db one context's database,
 *   `createD1Backend().dbFor(databaseId)`.
 * @param {Iterable<{path: string, content: string, visibility: string, version?: string}>} notes
 * @returns {number} the notes written
 */
export function fillSearchDatabase(db, notes) {
  let written = 0;
  // One transaction, each statement prepared once: written one autocommit at a time, a 10,000-note benchmark
  // corpus took three minutes to fill (2026-11-22); the rows are the same either way.
  const prepared = new Map();
  const statementOf = (sql) => {
    if (!prepared.has(sql)) prepared.set(sql, db.prepare(sql));
    return prepared.get(sql);
  };
  db.exec("BEGIN");
  try {
    for (const { path, content, visibility, version = `v-${path}` } of notes) {
      const projected = projectNote(path, { version, visibility, content });
      // A note the database has never held has no rows to delete, and a DELETE by path scans a whole full-text
      // table (its path is not an index there): skipped, a fill of n new notes is linear rather than n².
      const known = statementOf("SELECT 1 FROM notes WHERE path = ?").get(path) !== undefined;
      for (const { sql, params } of upsertStatements(path, projected)) {
        if (!known && /^\s*DELETE\b/i.test(sql)) continue;
        statementOf(sql).run(...params);
      }
      written += 1;
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return written;
}
